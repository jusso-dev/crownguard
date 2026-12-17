import type { Catalogue } from "../../src/content/schema";
import { checkDrift, checkFamily, mappedChecks } from "../lib/scanner-checks";
import { mappingFile } from "../lib/upstreams";
import type { Finding } from "./types";

/** Upstream check list for one import mapping, injected by the watch run or a test. */
export interface UpstreamChecks {
  /** Import mapping id, e.g. `m365-secure`. */
  mappingId: string;
  /** Check ids currently published upstream. */
  ids: Iterable<string>;
}

/** Check ids from an M365-Secure `docs/CHECKS.md` table. */
export function parseM365ChecksMd(text: string): string[] {
  const ids: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\|\s*([A-Z][A-Z0-9-]+)\s*\|/);
    if (m && m[1].toLowerCase() !== "check id") ids.push(m[1]);
  }
  return ids;
}

const byCodePoint = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Compare crownguard's import mappings with upstream check lists. Missing mapped ids are actionable; new checks in a
 * family that already has mappings are suggestions. When `before` is provided (keyed by mapping id), only checks not
 * seen on the previous run are suggested.
 */
export function checkMappingDrift(
  catalogue: Catalogue,
  upstream: UpstreamChecks[],
  before?: Record<string, string[]>,
): Finding[] {
  const findings: Finding[] = [];
  for (const u of upstream) {
    const mapping = catalogue.imports.get(u.mappingId);
    if (!mapping) {
      findings.push({ kind: "mapping", title: u.mappingId, url: "", actionable: false, detail: `No import mapping named ${u.mappingId} in content/imports.`, citedBy: [] });
      continue;
    }
    const file = mappingFile(mapping.id);
    const seen = before?.[u.mappingId];
    const { removed, added } = checkDrift(mappedChecks(mapping.mappings), u.ids, seen ? new Set(seen) : undefined);
    for (const { id, questions } of removed)
      findings.push({
        kind: "mapping",
        title: `${mapping.name}: ${id} removed upstream`,
        url: mapping.url,
        actionable: true,
        detail: `Mapped check ${id} is gone from upstream; used by ${questions.join(", ")} in ${file}.`,
        citedBy: questions,
      });
    for (const id of added)
      findings.push({
        kind: "mapping",
        title: `${mapping.name}: new ${id}`,
        url: mapping.url,
        actionable: true,
        detail: `New upstream check ${id} in mapped family ${checkFamily(id)}; consider adding it to ${file}.`,
        citedBy: [],
      });
  }
  return findings;
}

/**
 * Stateful wrapper for watch runs: records each mapping's seen upstream check ids in `watch/state.json` so unmapped
 * checks in mapped families are only reported when newly added since the last acknowledged run. Removed mapped checks
 * are always reported, even on first sight.
 */
export function trackMappingDrift(
  catalogue: Catalogue,
  upstream: UpstreamChecks[],
  baseline: Record<string, string[]> = {},
): { findings: Finding[]; mappings: Record<string, string[]> } {
  const findings: Finding[] = [];
  const mappings: Record<string, string[]> = {};
  const started: string[] = [];
  const stopped: string[] = [];

  for (const [id, ids] of Object.entries(baseline)) {
    if (catalogue.imports.has(id)) mappings[id] = ids;
    else stopped.push(id);
  }

  for (const u of upstream) {
    const mapping = catalogue.imports.get(u.mappingId);
    if (!mapping) {
      findings.push({ kind: "mapping", title: u.mappingId, url: "", actionable: false, detail: `No import mapping named ${u.mappingId} in content/imports.`, citedBy: [] });
      continue;
    }
    const ids = [...new Set(u.ids)].sort(byCodePoint);
    const prev = baseline[u.mappingId];
    const file = mappingFile(mapping.id);
    if (!prev) {
      // First sight: establish the baseline without dumping every pre-existing unmapped check, while still flagging
      // any mapped check that is missing upstream.
      mappings[u.mappingId] = ids;
      started.push(mapping.name);
      const { removed } = checkDrift(mappedChecks(mapping.mappings), ids);
      for (const { id, questions } of removed)
        findings.push({
          kind: "mapping",
          title: `${mapping.name}: ${id} removed upstream`,
          url: mapping.url,
          actionable: true,
          detail: `Mapped check ${id} is gone from upstream; used by ${questions.join(", ")} in ${file}.`,
          citedBy: questions,
        });
      continue;
    }

    const { removed, added } = checkDrift(mappedChecks(mapping.mappings), ids, new Set(prev));
    for (const { id, questions } of removed)
      findings.push({
        kind: "mapping",
        title: `${mapping.name}: ${id} removed upstream`,
        url: mapping.url,
        actionable: true,
        detail: `Mapped check ${id} is gone from upstream; used by ${questions.join(", ")} in ${file}.`,
        citedBy: questions,
      });
    for (const id of added)
      findings.push({
        kind: "mapping",
        title: `${mapping.name}: new ${id}`,
        url: mapping.url,
        actionable: true,
        detail: `New upstream check ${id} in mapped family ${checkFamily(id)}; consider adding it to ${file}.`,
        citedBy: [],
      });
    // Advance the baseline only when something actionable changed, so upstream additions in unmapped families don't
    // churn watch/state.json and open an empty housekeeping PR.
    mappings[u.mappingId] = removed.length > 0 || added.length > 0 ? ids : prev;
  }

  if (started.length)
    findings.push({
      kind: "baseline",
      title: "Scanner checks",
      url: "",
      actionable: true,
      detail: `Started tracking upstream scanner checks for ${started.join(", ")}.`,
      citedBy: [],
    });
  if (stopped.length)
    findings.push({
      kind: "baseline",
      title: "Scanner checks",
      url: "",
      actionable: true,
      detail: `Stopped tracking upstream scanner checks for removed mapping${stopped.length === 1 ? "" : "s"} ${stopped.join(", ")}.`,
      citedBy: [],
    });

  return { findings, mappings };
}
