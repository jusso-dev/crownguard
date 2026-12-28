import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { allQuestionIds, catalogue, ensurePlatforms } from "../content/catalogue";
import { closedAsNa, diffAssessments, formatDiffMarkdown, formatDiffText, openPlanText, planSummary, type AssessmentDiff, type ControlDiff } from "../engine/diff";
import { pct, pctChange } from "../engine/percent";
import { riskScore } from "../engine/risk";
import { decryptJson, isEncryptedEnvelope, type EncryptedEnvelope } from "../format/crypto";
import { parseAssessment } from "../format/parse";
import type { Assessment } from "../format/schema";
import { answerText, stampText } from "../format/vocab";
import { assertAssessmentBytes, stripBom } from "../imports/limits";
import { platform } from "../platform";
import { fileNames } from "./files";
import { modeOf } from "./flow";
import { useStore } from "./store";
import { BandBadge, Button, Card, inputClass } from "./ui";

const signedNum = (n: number, decimals = 0) => (n > 0 ? `+${n.toFixed(decimals)}` : n.toFixed(decimals));

/**
 * Lazy-loaded comparison workspace. Supports both plain and passphrase-encrypted `.crownguard.json` baselines,
 * decrypted strictly in memory without changing the active assessment or session passphrase.
 */
export default function ComparePanel({
  current,
  onJumpToControl,
}: {
  current: Assessment;
  onJumpToControl?: (platform: string, domain: string, questionId: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const passInput = useRef<HTMLInputElement>(null);
  const passId = useId();
  const passHintId = useId();
  const passErrId = useId();
  const generation = useRef(0);
  useEffect(() => () => { generation.current++; }, []);

  const baseline = useStore((s) => s.comparedWith);
  const setBaseline = useStore((s) => s.setComparedWith);
  const [pendingEncrypted, setPendingEncrypted] = useState<{ fileName: string; envelope: EncryptedEnvelope }>();
  const [passphrase, setPassphrase] = useState("");
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState<"txt" | "md" | null>(null);
  const [exportStatus, setExportStatus] = useState<string>();

  useEffect(() => {
    if (pendingEncrypted) passInput.current?.focus();
  }, [pendingEncrypted]);

  async function acceptBaselineJson(raw: unknown, fileName: string, request: number) {
    const parsed = parseAssessment(raw, { questionIds: allQuestionIds });
    if (parsed.kind === "error") throw new Error(parsed.message);
    const loaded = parsed.assessment;
    if (!loaded) throw new Error("that file was saved by a newer version of crownguard and couldn't be read");
    await ensurePlatforms(loaded.platforms);
    if (request !== generation.current) return;
    setPendingEncrypted(undefined);
    setPassphrase("");
    setUnlockError(undefined);
    setExportStatus(undefined);
    setBaseline({ fileName, assessment: loaded });
  }

  async function onFile(file: File) {
    const request = ++generation.current;
    setError(undefined);
    setUnlockError(undefined);
    setUnlocking(false);
    setPendingEncrypted(undefined);
    setPassphrase("");
    setExportStatus(undefined);
    setBusy(true);
    try {
      assertAssessmentBytes(file.size);
      const rawText = await file.text();
      if (request !== generation.current) return;
      let raw: unknown;
      try {
        raw = JSON.parse(stripBom(rawText));
      } catch {
        throw new Error("that file isn't valid JSON");
      }
      if (isEncryptedEnvelope(raw)) {
        setBaseline(undefined);
        setPassphrase("");
        setPendingEncrypted({ fileName: file.name, envelope: raw });
        return;
      }
      await acceptBaselineJson(raw, file.name, request);
    } catch (e) {
      if (request !== generation.current) return;
      setBaseline(undefined);
      setPendingEncrypted(undefined);
      setError(`Couldn't compare with that file: ${e instanceof Error ? e.message : String(e)}.`);
    } finally {
      if (request === generation.current) setBusy(false);
    }
  }

  async function unlockBaseline() {
    if (!pendingEncrypted || unlocking || busy) return;
    const trimmed = passphrase;
    if (!trimmed) {
      setUnlockError("Enter the passphrase for this baseline file.");
      passInput.current?.focus();
      return;
    }
    const request = ++generation.current;
    const { fileName, envelope } = pendingEncrypted;
    setUnlocking(true);
    setUnlockError(undefined);
    try {
      const raw = await decryptJson(envelope, trimmed);
      if (request !== generation.current) return;
      await acceptBaselineJson(raw, fileName, request);
    } catch (e) {
      if (request !== generation.current) return;
      setUnlockError(e instanceof Error ? e.message : String(e));
      passInput.current?.focus();
    } finally {
      if (request === generation.current) setUnlocking(false);
    }
  }

  function clearComparison() {
    generation.current++;
    setBusy(false);
    setUnlocking(false);
    setBaseline(undefined);
    setPendingEncrypted(undefined);
    setPassphrase("");
    setUnlockError(undefined);
    setError(undefined);
    setExportStatus(undefined);
    requestAnimationFrame(() => trigger.current?.focus());
  }

  async function downloadSummary(diffToExport: AssessmentDiff, ext: "txt" | "md") {
    if (exporting) return;
    setExporting(ext);
    setExportStatus(undefined);
    setError(undefined);
    try {
      const filename = fileNames.comparison(current.org.name || baseline?.assessment.org.name || "assessment", new Date(), ext);
      const body = ext === "md" ? formatDiffMarkdown(diffToExport) : formatDiffText(diffToExport);
      const mime = ext === "md" ? "text/markdown;charset=utf-8" : "text/plain;charset=utf-8";
      const result = await platform.saveAs(filename, `${body}\n`, mime);
      if (result === "saved" || result === "downloaded") {
        setExportStatus(`Comparison summary saved as ${filename}.`);
      }
    } catch (e) {
      setError(`Couldn't export comparison summary: ${e instanceof Error ? e.message : String(e)}.`);
    } finally {
      setExporting(null);
    }
  }

  const mode = modeOf(current);
  const diff: AssessmentDiff | undefined = baseline ? diffAssessments(catalogue, baseline.assessment, current) : undefined;
  const changedJewels = diff ? diff.jewels.filter((j) => j.status !== "unchanged") : [];
  const changedE8 = diff ? diff.e8.filter((r) => r.before !== r.after) : [];

  return (
    <div className="mt-3 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-[68ch] text-xs leading-relaxed text-muted">
          Choose a previous <span className="font-mono">.crownguard.json</span> file (plain or passphrase-protected) to track{" "}
          {mode === "soc"
            ? "overall and per-domain SOC maturity movement"
            : mode === "ai-register"
              ? "AI use-case additions, removals and readiness gap changes"
              : "posture movement, closed gaps, regressions and crown-jewel risk changes"}
          . Read locally in your browser only; your current assessment is not modified.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button ref={trigger} variant="secondary" loading={busy} onClick={() => input.current?.click()}>
            {baseline ? "Choose another baseline" : "Choose baseline file"}
          </Button>
          {(baseline || pendingEncrypted) && (
            <Button variant="ghost" onClick={clearComparison}>
              Clear comparison
            </Button>
          )}
        </div>
        <input
          ref={input}
          type="file"
          accept=".json,application/json"
          className="hidden"
          data-testid="compare-baseline-input"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void onFile(f);
            e.target.value = "";
          }}
        />
      </div>

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}

      {pendingEncrypted && (
        <form
          className="space-y-3 rounded-[var(--radius-control)] border border-rule bg-paper p-4"
          data-testid="compare-baseline-unlock"
          onSubmit={(e) => {
            e.preventDefault();
            void unlockBaseline();
          }}
        >
          <p className="text-sm font-medium text-ink">
            Unlock <span className="font-mono text-xs">{pendingEncrypted.fileName}</span> to compare
          </p>
          <p id={passHintId} className="text-xs text-muted">
            Decrypted in memory only for this comparison. Your current assessment, local storage and session passphrase are not changed.
          </p>
          <div className="flex flex-wrap items-end gap-2.5">
            <div className="min-w-56 flex-1">
              <label htmlFor={passId} className="mb-1 block text-xs font-medium text-ink-2">
                Baseline passphrase
              </label>
              <input
                ref={passInput}
                id={passId}
                type="password"
                autoComplete="off"
                value={passphrase}
                aria-invalid={Boolean(unlockError)}
                aria-describedby={unlockError ? `${passErrId} ${passHintId}` : passHintId}
                onChange={(e) => {
                  setPassphrase(e.target.value);
                  if (unlockError) setUnlockError(undefined);
                }}
                className={inputClass}
              />
            </div>
            <Button type="submit" loading={unlocking}>
              Unlock and compare
            </Button>
            <Button type="button" variant="ghost" onClick={clearComparison}>
              Cancel
            </Button>
          </div>
          {unlockError && (
            <p id={passErrId} role="alert" className="text-sm text-danger">
              {unlockError}
            </p>
          )}
        </form>
      )}

      {baseline && diff && (
        <div className="space-y-4 border-t border-rule pt-4" data-testid="compare-results">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status" className="text-xs text-muted">
              Comparing <strong className="font-medium text-ink">{baseline.fileName}</strong>
              {baseline.assessment.updatedAt ? ` (${stampText(new Date(baseline.assessment.updatedAt))})` : ""} against
              this assessment.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" loading={exporting === "txt"} disabled={exporting !== null} onClick={() => void downloadSummary(diff, "txt")}>
                Download summary (.txt)
              </Button>
              <Button variant="secondary" loading={exporting === "md"} disabled={exporting !== null} onClick={() => void downloadSummary(diff, "md")}>
                Download Markdown (.md)
              </Button>
            </div>
          </div>
          {exportStatus && (
            <p role="status" className="text-xs text-ok">
              {exportStatus}
            </p>
          )}

          {mode === "soc" ? (
            diff.soc ? (
              <div className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <DeltaTile
                    label="Overall SOC maturity"
                    value={`${diff.soc.overallBefore === null ? "Not assessed" : diff.soc.overallBefore.toFixed(2)} → ${diff.soc.overallAfter === null ? "Not assessed" : diff.soc.overallAfter.toFixed(2)}`}
                    delta={diff.soc.delta === null ? "n/a" : signedNum(diff.soc.delta, 2)}
                    tone={diff.soc.delta === null || diff.soc.delta === 0 ? "neutral" : diff.soc.delta > 0 ? "good" : "bad"}
                  />
                  <DeltaTile
                    label="Domains compared"
                    value={String(diff.soc.domains.length)}
                    delta={`${diff.soc.domains.filter((d) => (d.delta ?? 0) > 0).length} improved`}
                    tone={diff.soc.domains.some((d) => (d.delta ?? 0) > 0) ? "good" : "neutral"}
                  />
                </div>
                <Card className="overflow-x-auto bg-paper p-4">
                  <h3 className="mb-2 text-sm font-semibold text-ink">Domain maturity movement</h3>
                  <table className="w-full text-xs">
                    <thead className="mono-label text-left text-muted [&_th]:pb-2 [&_th]:pr-3 [&_th]:font-medium">
                      <tr><th>Domain</th><th>Baseline</th><th>Current</th><th>Change</th></tr>
                    </thead>
                    <tbody className="divide-y divide-rule tabular-nums [&_td]:py-2 [&_td]:pr-3">
                      {diff.soc.domains.map((d) => (
                        <tr key={d.id}>
                          <td className="font-medium text-ink">{d.name}</td>
                          <td>{d.before === null ? "Not assessed" : d.before.toFixed(2)}</td>
                          <td>{d.after === null ? "Not assessed" : d.after.toFixed(2)}</td>
                          <td className={d.delta === null || d.delta === 0 ? "text-muted" : d.delta > 0 ? "font-medium text-ok" : "font-medium text-danger"}>
                            {d.delta === null ? "n/a" : signedNum(d.delta, 2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Card>
              </div>
            ) : (
              <p className="text-xs text-muted">Neither assessment contains SOC maturity scores to compare.</p>
            )
          ) : mode === "ai-register" ? (
            diff.aiRegister ? (
              <div className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-3">
                  <DeltaTile
                    label="Use cases"
                    value={`${diff.aiRegister.entriesBefore} → ${diff.aiRegister.entriesAfter}`}
                    delta={signedNum(diff.aiRegister.entriesAfter - diff.aiRegister.entriesBefore)}
                    tone="neutral"
                  />
                  <DeltaTile
                    label="Open readiness gaps"
                    value={`${diff.aiRegister.openGapsBefore} → ${diff.aiRegister.openGapsAfter}`}
                    delta={signedNum(diff.aiRegister.openGapsDelta)}
                    tone={diff.aiRegister.openGapsDelta === 0 ? "neutral" : diff.aiRegister.openGapsDelta < 0 ? "good" : "bad"}
                  />
                  <DeltaTile
                    label="Register changes"
                    value={`+${diff.aiRegister.added.length} / -${diff.aiRegister.removed.length}`}
                    delta="Added / removed"
                    tone="neutral"
                  />
                </div>
                {(diff.aiRegister.added.length > 0 || diff.aiRegister.removed.length > 0) && (
                  <div className="space-y-1 rounded-[var(--radius-control)] border border-rule bg-paper p-3.5 text-xs text-ink-2">
                    {diff.aiRegister.added.length > 0 && <p><span className="font-medium text-ink">Added: </span>{diff.aiRegister.added.join(", ")}</p>}
                    {diff.aiRegister.removed.length > 0 && <p><span className="font-medium text-ink">Removed: </span>{diff.aiRegister.removed.join(", ")}</p>}
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-muted">Neither assessment contains AI register entries to compare.</p>
            )
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-4">
                <DeltaTile
                  label="Control posture"
                  value={`${pct(diff.posture.before, "n/a")} → ${pct(diff.posture.after, "n/a")}`}
                  delta={pctChange(diff.posture.before, diff.posture.after)}
                  tone={diff.posture.delta === null || diff.posture.delta === 0 ? "neutral" : diff.posture.delta > 0 ? "good" : "bad"}
                />
                <DeltaTile
                  label="High or extreme risks"
                  value={`${diff.highOrExtreme.before} → ${diff.highOrExtreme.after}`}
                  delta={signedNum(diff.highOrExtreme.delta)}
                  tone={diff.highOrExtreme.delta === 0 ? "neutral" : diff.highOrExtreme.delta < 0 ? "good" : "bad"}
                />
                <DeltaTile
                  label="Gaps closed"
                  value={String(diff.controls.closed.length)}
                  delta={[
                    closedAsNa(diff) > 0 && `${closedAsNa(diff)} marked N/A`,
                    diff.controls.improved.length > 0 ? `+${diff.controls.improved.length} improved` : closedAsNa(diff) === 0 && "No partial moves",
                  ]
                    .filter(Boolean)
                    .join(", ")}
                  tone={diff.controls.closed.length > 0 ? "good" : "neutral"}
                />
                <DeltaTile
                  label="Regressions"
                  value={String(diff.controls.regressed.length)}
                  delta={diff.controls.regressed.length === 0 ? "None" : "Check controls"}
                  tone={diff.controls.regressed.length > 0 ? "bad" : "good"}
                />
              </div>

              {changedJewels.length > 0 && (
                <Card className="overflow-x-auto bg-paper p-4">
                  <h3 className="mb-2 text-sm font-semibold text-ink">Crown-jewel risk movement</h3>
                  <table className="w-full text-xs">
                    <thead className="mono-label text-left text-muted [&_th]:pb-2 [&_th]:pr-3 [&_th]:font-medium">
                      <tr><th>Crown jewel</th><th>Baseline</th><th>Current</th><th>Change</th></tr>
                    </thead>
                    <tbody className="divide-y divide-rule tabular-nums [&_td]:py-2 [&_td]:pr-3">
                      {changedJewels.map((j) => (
                        <tr key={`${j.platform}:${j.id}:${j.status}`}>
                          <td className="font-medium text-ink">{j.name}</td>
                          <td>
                            {j.before ? (
                              <>
                                <BandBadge band={j.before.band} /> <span className="ml-1 font-mono text-muted">{riskScore(j.before.score)}</span>
                              </>
                            ) : (
                              <span className="text-muted">Not present</span>
                            )}
                          </td>
                          <td>
                            {j.after ? (
                              <>
                                <BandBadge band={j.after.band} /> <span className="ml-1 font-mono text-muted">{riskScore(j.after.score)}</span>
                              </>
                            ) : (
                              <span className="text-muted">Removed</span>
                            )}
                          </td>
                          <td className={j.status === "regressed" ? "font-medium text-danger" : j.status === "improved" ? "font-medium text-ok" : "text-muted"}>
                            {j.status === "added"
                              ? "Added"
                              : j.status === "removed"
                                ? "Removed"
                                : `${signedNum(j.scoreDelta ?? 0)} (${j.status})`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Card>
              )}

              {changedE8.length > 0 && (
                <div className="rounded-[var(--radius-control)] border border-rule bg-paper p-3.5 text-xs">
                  <h3 className="font-semibold text-ink">Essential Eight level changes (indicative)</h3>
                  <ul className="mt-2 flex flex-wrap gap-2">
                    {changedE8.map((r) => (
                      <li key={r.strategy} className="rounded-[var(--radius-control)] border border-rule bg-surface px-2.5 py-1 text-ink-2">
                        <span className="font-medium text-ink">{r.title}:</span> {r.before === null ? "n/a" : `ML${r.before}`} → {r.after === null ? "n/a" : `ML${r.after}`}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {diff.plan && (
                <div className="rounded-[var(--radius-control)] border border-rule bg-paper p-3.5 text-xs" data-testid="compare-plan">
                  <h3 className="font-semibold text-ink">Planned actions</h3>
                  <p className="mt-1 text-ink-2">{planSummary(diff.plan)}</p>
                  {diff.plan.open.length > 0 && (
                    <LongList items={diff.plan.open} shown={8} className="mt-2 space-y-2 text-ink">
                      {(a) => (
                        <li key={a.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <span className="font-mono text-[0.6875rem] text-muted">{a.id}</span>
                          <span>{a.question}</span>
                          <span className={`font-medium ${a.overdue ? "text-danger" : "text-ink-2"}`}>{openPlanText(a)}</span>
                          {onJumpToControl && a.platform && <JumpButton id={a.id} onClick={() => onJumpToControl(a.platform, a.domain, a.id)} />}
                        </li>
                      )}
                    </LongList>
                  )}
                </div>
              )}

              {diff.soc && (
                <div className="rounded-[var(--radius-control)] border border-rule bg-paper p-3.5 text-xs text-ink-2">
                  <span className="font-semibold text-ink">SOC maturity: </span>
                  {diff.soc.overallBefore === null ? "Not assessed" : diff.soc.overallBefore.toFixed(2)} →{" "}
                  {diff.soc.overallAfter === null ? "Not assessed" : diff.soc.overallAfter.toFixed(2)}
                  {diff.soc.delta !== null && (
                    <span className={`ml-1.5 font-mono ${diff.soc.delta > 0 ? "text-ok" : diff.soc.delta < 0 ? "text-danger" : "text-muted"}`}>
                      ({signedNum(diff.soc.delta, 2)})
                    </span>
                  )}
                </div>
              )}

              {diff.controls.regressed.length > 0 && (
                <div className="rounded-[var(--radius-control)] border border-danger/25 bg-danger-soft p-3.5 text-xs" data-testid="compare-regressed">
                  <h3 className="font-semibold text-danger">Regressed controls ({diff.controls.regressed.length})</h3>
                  <ControlChanges items={diff.controls.regressed} onJumpToControl={onJumpToControl} />
                </div>
              )}

              {diff.controls.improved.length > 0 && (
                <details className="rounded-[var(--radius-control)] border border-rule bg-paper px-3.5 py-2.5 text-xs" data-testid="compare-improved">
                  <summary className="cursor-pointer font-medium text-ok">Improved, still open ({diff.controls.improved.length})</summary>
                  <ControlChanges items={diff.controls.improved} onJumpToControl={onJumpToControl} />
                </details>
              )}

              {diff.controls.closed.length > 0 && (
                <details className="rounded-[var(--radius-control)] border border-rule bg-paper px-3.5 py-2.5 text-xs">
                  <summary className="cursor-pointer font-medium text-ok">Closed gaps ({diff.controls.closed.length})</summary>
                  <ControlChanges items={diff.controls.closed} />
                </details>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** A list that shows its first few items and says how many it's holding back. */
function LongList<T>({ items, shown, className, children }: { items: T[]; shown: number; className: string; children: (item: T) => ReactNode }) {
  const [all, setAll] = useState(false);
  return (
    <>
      <ul className={className}>{(all ? items : items.slice(0, shown)).map(children)}</ul>
      {items.length > shown && (
        <button type="button" className="mt-2 font-medium text-accent underline decoration-accent/30 underline-offset-2" onClick={() => setAll(!all)}>
          {all ? `Show the first ${shown}` : `Show all ${items.length}`}
        </button>
      )}
    </>
  );
}

function JumpButton({ id, onClick }: { id: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={`Edit in Controls: ${id}`} className="font-medium text-accent underline decoration-accent/30 underline-offset-2" onClick={onClick}>
      Edit in Controls
    </button>
  );
}

function ControlChanges({ items, onJumpToControl }: { items: ControlDiff[]; onJumpToControl?: (platform: string, domain: string, questionId: string) => void }) {
  return (
    <LongList items={items} shown={8} className="mt-2 space-y-2 text-ink">
      {(c) => (
        <li key={c.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="font-mono text-[0.6875rem] text-muted">{c.id}</span>
          <span>
            {c.question} <span className="text-muted">({answerText(c.before)} → {answerText(c.after)})</span>
          </span>
          {onJumpToControl && c.platform && <JumpButton id={c.id} onClick={() => onJumpToControl(c.platform, c.domain, c.id)} />}
        </li>
      )}
    </LongList>
  );
}

function DeltaTile({
  label,
  value,
  delta,
  tone,
}: {
  label: string;
  value: string;
  delta: string;
  tone: "good" | "bad" | "neutral";
}) {
  const toneClass = tone === "good" ? "text-ok" : tone === "bad" ? "text-danger" : "text-muted";
  return (
    <div className="rounded-[var(--radius-control)] border border-rule bg-paper p-3">
      <p className="mono-label text-muted">{label}</p>
      <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-ink">{value}</p>
      <p className={`mt-0.5 font-mono text-[0.6875rem] tabular-nums ${toneClass}`}>{delta}</p>
    </div>
  );
}
