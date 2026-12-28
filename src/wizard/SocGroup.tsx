import { useEffect, useId, useMemo, useRef, useState } from "react";
import { catalogue } from "../content/catalogue";
import { socGroupLimits, type SocGroupView } from "../format/socGroup";
import { isBelow } from "../engine/socGroup";
import { platform } from "../platform";
import { andList } from "../format/vocab";
import { socSetFile } from "../imports/socEntry";
import { buildSocGroupReport, profileOf } from "../report/socGroupReport";
import { confirmAction } from "./confirmAction";
import { fileNames } from "./files";
import { readLogo } from "./LogoField";
import { readSocSource, unlockSocSource, type SocSource } from "./socGroupFiles";
import { socGroupUnsaved, toInput, useSocGroup, type SocGroupDraft } from "./socGroupStore";
import { Button, Card, Field, inputClass, radioKeys, radioTab } from "./ui";
import { HERE } from "./where";

/** A protected file waiting for its passphrase. Two can share a name, so each has its own id. */
type Locked = Extract<SocSource, { kind: "locked" }> & { id: string };
type Output = "pdf" | "docx" | "html" | "set";

const views: { id: SocGroupView; name: string; hint: string }[] = [
  { id: "teams", name: "Different teams", hint: "Compare several SOCs or business units: where they differ, and the gaps they share." },
  { id: "time", name: "One SOC over time", hint: "Put its assessments in date order, and show what improved, slipped or stayed open." },
];

/** Put two or more SOC-CMM assessments into one executive report. */
export default function SocGroup({ onBack }: { onBack: () => void }) {
  const { draft, set, add, open, clear, markSaved, problem, setProblem } = useSocGroup();
  const heading = useRef<HTMLHeadingElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const logoInput = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [locked, setLocked] = useState<Locked[]>([]);
  const [working, setWorking] = useState<Output>();
  const [done, setDone] = useState<string>();
  const [error, setError] = useState<string>();
  const [logoError, setLogoError] = useState<string>();
  const { entries, branding } = draft;
  const enough = entries.length >= 2;
  // Without every date, "over time" would be a guess, and could turn an improvement into a decline.
  const undated = draft.view === "time" ? entries.filter((e) => !e.date) : [];
  const ready = enough && undated.length === 0;
  const todo = !enough
    ? "Add at least two assessments to build the report."
    : undated.length
      ? `To show change over time, add the date assessed for ${andList(undated.map((e) => e.label.trim() || "the unnamed assessment"))}.`
      : undefined;
  const report = useMemo(() => (ready ? buildSocGroupReport(catalogue, toInput(draft)) : undefined), [ready, draft]);

  // The screen loads on demand, so it takes focus itself once it's there.
  useEffect(() => heading.current?.focus(), []);

  /** Put what was read into the set. */
  async function take(source: Exclude<SocSource, { kind: "locked" }>) {
    const { draft: now } = useSocGroup.getState();
    if (source.kind === "set") {
      if (now.entries.length > 0 && !(await confirmAction("Open this saved report set? It replaces the assessments and text on this screen."))) return;
      open(source.input);
      return;
    }
    const problem = add(source.entry, source.from);
    if (problem) throw new Error(problem);
  }

  async function onFiles(files: File[]) {
    setReading(true);
    setDone(undefined);
    setProblem(undefined);
    const failed: string[] = [];
    const toCheck: string[] = [];
    for (const file of files) {
      try {
        const source = await readSocSource(file);
        if (source.kind === "locked") setLocked((l) => [...l, { ...source, id: crypto.randomUUID() }]);
        else {
          await take(source);
          if (source.kind === "entry" && source.warning) toCheck.push(source.warning);
        }
      } catch (e) {
        failed.push(`Couldn't add ${file.name}: ${(e as Error).message.replace(/\.$/, "")}.`);
      }
    }
    setProblems(failed);
    setWarnings(toCheck);
    setReading(false);
  }

  async function make(kind: Output) {
    setWorking(kind);
    setDone(undefined);
    setError(undefined);
    const data = toInput(useSocGroup.getState().draft);
    const now = new Date();
    try {
      let result;
      if (kind === "set") result = await platform.saveAs(fileNames.socGroup(data.org, "json", now), socSetFile(data, now), "application/json");
      else if (kind === "pdf") {
        const { renderSocGroupPdf } = await import("../report/pdfClient");
        result = await platform.saveAs(fileNames.socGroup(data.org, "pdf", now), await renderSocGroupPdf(data, now), "application/pdf");
      } else if (kind === "html") {
        const { buildSocGroupHtml } = await import("../report/html");
        result = await platform.saveAs(fileNames.socGroup(data.org, "html", now), buildSocGroupHtml(catalogue, data, now), "text/html;charset=utf-8");
      } else {
        const { buildSocGroupDocx } = await import("../report/socGroupDocx");
        const type = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
        result = await platform.saveAs(fileNames.socGroup(data.org, "docx", now), new Blob([buildSocGroupDocx(catalogue, data, now)], { type }), type);
      }
      if (result === "cancelled" || result === "failed") return;
      if (kind === "set") markSaved(data);
      setDone(`${{ pdf: "PDF report", docx: "Word report", html: "Accessible report", set: "Report set" }[kind]} ${result === "saved" ? "saved" : "downloaded. Check your downloads folder"}.`);
    } catch (e) {
      console.error(e);
      setError(`Couldn't build the ${{ pdf: "PDF", docx: "Word report", html: "accessible report", set: "file" }[kind]}: ${(e as Error).message}`);
    } finally {
      setWorking(undefined);
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <Button variant="ghost" className="-ml-3" onClick={onBack}>
          ← Back
        </Button>
        <h1 ref={heading} id="step-heading" tabIndex={-1} className="mt-3 text-[1.75rem] font-semibold leading-tight outline-none">
          Combine SOC-CMM assessments
        </h1>
        <p className="mt-2 max-w-[68ch] text-sm leading-relaxed text-ink-2">
          Bring two or more assessments into one executive report, as a PDF or an editable Word file. Add official SOC-CMM workbooks, saved crownguard files, or both. Only
          their SOC scores and notes are used, and everything is read {HERE}.
        </p>
      </div>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold">Assessments ({entries.length})</h2>
          <Button variant={entries.length ? "secondary" : "primary"} loading={reading} onClick={() => input.current?.click()}>
            Add files
          </Button>
          <input
            ref={input}
            type="file"
            multiple
            accept=".xlsx,.json,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="hidden"
            data-testid="soc-group-input"
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = "";
              if (files.length) void onFiles(files);
            }}
          />
        </div>
        {entries.length === 0 && (
          <p className="mt-3 text-sm text-ink-2">
            Choose several files at once if you like: <span className="font-mono text-xs">.xlsx</span> SOC-CMM workbooks and <span className="font-mono text-xs">.crownguard.json</span> files. To carry
            on with a report set you saved earlier, add that file.
          </p>
        )}
        {(problem || problems.length > 0) && (
          <div role="alert" className="mt-3 space-y-1 text-sm text-danger">
            {problem && <p>{problem}</p>}
            {problems.map((p) => (
              <p key={p}>{p}</p>
            ))}
          </div>
        )}
        {warnings.length > 0 && (
          <div role="status" className="mt-3 space-y-1 text-sm text-warn">
            {warnings.map((w) => (
              <p key={w}>{w}</p>
            ))}
          </div>
        )}
        {locked.length > 0 && (
          <Unlock
            key={locked[0].id}
            file={locked[0]}
            onRead={async (source) => {
              if (source.kind !== "locked") await take(source);
              setLocked((l) => l.filter((f) => f.id !== locked[0].id));
            }}
            onSkip={() => setLocked((l) => l.filter((f) => f.id !== locked[0].id))}
          />
        )}
        <ol className="mt-4 space-y-4">
          {entries.map((e, i) => (
            <Entry key={e.id} entry={e} index={i} count={entries.length} ordered={draft.view === "teams"} />
          ))}
        </ol>
        {entries.length === 1 && <p className="mt-4 text-sm text-ink-2">Add at least one more to compare it with.</p>}
      </Card>

      {entries.length > 0 && (
        <>
          <Card>
            <h2 className="text-base font-semibold">What the report shows</h2>
            <div role="radiogroup" aria-label="How these assessments relate" className="mt-3 grid gap-3 sm:grid-cols-2" onKeyDown={radioKeys}>
              {views.map((v, i) => (
                <button
                  key={v.id}
                  type="button"
                  role="radio"
                  aria-checked={draft.view === v.id}
                  tabIndex={radioTab(draft.view === v.id, i, true)}
                  onClick={() => set({ view: v.id })}
                  className={`rounded-[var(--radius-control)] border p-3.5 text-left ${draft.view === v.id ? "border-accent bg-accent-soft" : "border-rule bg-surface"}`}
                >
                  <span className="block text-sm font-medium text-ink">{v.name}</span>
                  <span className="mt-1 block text-xs leading-relaxed text-ink-2">{v.hint}</span>
                </button>
              ))}
            </div>
            <div className="mt-5 space-y-4">
              <Field label="Introduction for the reader (optional)" hint="Why these assessments were done, and what you'd like the reader to decide. It opens the executive summary.">
                <textarea className={`${inputClass} min-h-24`} maxLength={socGroupLimits.about} value={draft.about} onChange={(e) => set({ about: e.target.value })} />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Organisation" hint="Printed on the cover.">
                  <input className={inputClass} maxLength={200} value={draft.org} onChange={(e) => set({ org: e.target.value })} />
                </Field>
                <Field label="Protective marking" hint="Printed on every page. Leave it empty for none.">
                  <input className={inputClass} maxLength={80} value={branding.marking} onChange={(e) => set({ branding: { ...branding, marking: e.target.value } })} />
                </Field>
                <Field label="Prepared for">
                  <input className={inputClass} maxLength={200} value={branding.preparedFor} onChange={(e) => set({ branding: { ...branding, preparedFor: e.target.value } })} />
                </Field>
                <Field label="Prepared by">
                  <input className={inputClass} maxLength={200} value={branding.preparedBy} onChange={(e) => set({ branding: { ...branding, preparedBy: e.target.value } })} />
                </Field>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-sm">
                {branding.logoDataUrl && <img src={branding.logoDataUrl} alt="Report logo" className="max-h-10 max-w-40 rounded-[4px] border border-rule bg-surface object-contain p-1" />}
                <Button variant="secondary" onClick={() => logoInput.current?.click()}>
                  {branding.logoDataUrl ? "Change logo" : "Add a logo"}
                </Button>
                {branding.logoDataUrl && (
                  <Button variant="ghost" onClick={() => set({ branding: { ...branding, logoDataUrl: undefined } })}>
                    Remove logo
                  </Button>
                )}
                <span className="text-xs text-muted">The cover takes its colours from the logo.</span>
                <input
                  ref={logoInput}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  data-testid="soc-group-logo"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (!file) return;
                    setLogoError(undefined);
                    readLogo(file).then(
                      (look) => set({ branding: { ...useSocGroup.getState().draft.branding, ...look } }),
                      (problem: Error) => setLogoError(problem.message),
                    );
                  }}
                />
              </div>
              {logoError && <p role="alert" className="text-sm text-danger">{logoError}</p>}
            </div>
          </Card>

          {enough && !report && (
            <Card>
              <h2 className="text-base font-semibold">Main findings</h2>
              <p className="mt-2 text-sm text-ink-2">{todo}</p>
            </Card>
          )}
          {report && (
            <Card data-testid="soc-group-preview">
              <h2 className="text-base font-semibold">Main findings</h2>
              <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-ink">
                {report.group.findings.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
              <div className="relative mt-5 overflow-x-auto" role="region" aria-label="Results at a glance" tabIndex={0}>
                <table className="w-full min-w-[34rem] text-sm">
                  <thead className="mono-label text-left text-muted [&_th]:pb-2 [&_th]:pr-4 [&_th]:font-medium">
                    <tr>
                      <th scope="col">Assessment</th>
                      <th scope="col">Overall</th>
                      {report.group.domains.map((d) => (
                        <th scope="col" key={d.id}>{d.name}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-rule tabular-nums [&_td]:py-2 [&_td]:pr-4 [&_th]:py-2 [&_th]:pr-4">
                    {report.glance.map((g, i) => (
                      <tr key={i}>
                        <th scope="row" className="text-left font-medium text-ink">
                          {g.label}
                          <span className="block text-xs font-normal text-muted">{g.date} · {g.basis}</span>
                        </th>
                        <td className="font-medium text-ink">{g.maturity}</td>
                        {report.group.domains.map((d) => {
                          const { maturity, target } = d.scores[i];
                          const below = maturity !== null && target !== null && isBelow(maturity, target, report.digits);
                          return (
                            <td key={d.id} className={below ? "text-warn" : "text-ink"}>
                              {maturity === null ? "–" : maturity.toFixed(report.digits)}
                              {below && <span className="sr-only"> (below target)</span>}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {report.group.cautions.length > 0 && (
                <>
                  <h3 className="mt-5 text-sm font-semibold">Read with care</h3>
                  <p className="mt-1 text-xs text-muted">These print in the executive summary, so nobody draws the wrong conclusion from uneven scores.</p>
                  <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-ink-2">
                    {report.group.cautions.map((c) => (
                      <li key={c}>{c}</li>
                    ))}
                  </ul>
                </>
              )}
            </Card>
          )}

          <Card>
            <h2 className="text-base font-semibold">Share it</h2>
            {todo && <p className="mt-2 text-sm text-ink-2">{todo}</p>}
            <div className="mt-3 flex flex-wrap gap-3">
              <Button disabled={!ready || !!working} loading={working === "pdf"} onClick={() => void make("pdf")}>
                Download PDF
              </Button>
              <Button variant="secondary" disabled={!ready || !!working} loading={working === "docx"} onClick={() => void make("docx")}>
                Download Word (.docx)
              </Button>
              <Button variant="secondary" className="whitespace-normal!" disabled={!ready || !!working} loading={working === "html"} onClick={() => void make("html")}>
                Download accessible report (web page)
              </Button>
              <Button variant="secondary" disabled={!!working} loading={working === "set"} onClick={() => void make("set")}>
                Save this set
              </Button>
              <Button
                variant="ghost"
                disabled={!!working}
                onClick={async () => {
                  if (!socGroupUnsaved() || (await confirmAction("Clear this report? The assessments and text on this screen will be removed. Your original files aren't changed."))) clear();
                }}
              >
                Clear
              </Button>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-muted">
              This screen isn&apos;t saved automatically. Save this set to keep your labels, context and scores in one file, and add it here next time to update the report. The set isn&apos;t encrypted, even if a file it came from is, so
              anyone who has it can read the scores and notes in it.
            </p>
            {done && <p role="status" className="mt-3 text-sm text-ok">{done}</p>}
            {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
          </Card>
        </>
      )}
    </div>
  );
}

function Entry({ entry: e, index, count, ordered }: { entry: SocGroupDraft; index: number; count: number; ordered: boolean }) {
  const { edit, move, remove } = useSocGroup();
  const name = e.label.trim() || `Assessment ${index + 1}`;
  const included = profileOf(e.soc);
  const notes = e.soc.workbook?.profile?.notes;
  return (
    <li className="rounded-[var(--radius-control)] border border-rule bg-paper p-4">
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_11rem]">
        <Field label="Name in the report">
          <input className={inputClass} maxLength={socGroupLimits.label} value={e.label} onChange={(x) => edit(e.id, { label: x.target.value })} />
        </Field>
        <Field label="Date assessed">
          <input type="date" className={inputClass} value={e.date ?? ""} onChange={(x) => edit(e.id, { date: x.target.value || undefined })} />
        </Field>
      </div>
      <div className="mt-3">
        <Field label="Context (optional)" hint="What a reader needs to know to judge these results fairly, such as size, hours, a recent change or who did the scoring.">
          <textarea className={`${inputClass} min-h-20`} maxLength={socGroupLimits.context} value={e.context} onChange={(x) => edit(e.id, { context: x.target.value })} />
        </Field>
      </div>
      {notes && (
        <div className="mt-3 rounded-[var(--radius-control)] border border-rule bg-surface p-3">
          <p className="text-xs font-medium text-ink">Notes in the workbook</p>
          <p className="mt-1 max-h-32 overflow-y-auto whitespace-pre-line text-xs leading-relaxed text-ink-2">{notes}</p>
          <label className="mt-2 flex items-center gap-2 text-sm text-ink">
            <input type="checkbox" checked={e.includeNotes ?? false} onChange={(x) => edit(e.id, { includeNotes: x.target.checked || undefined })} />
            Print these notes in the report
          </label>
        </div>
      )}
      {included.length > 0 && (
        <details className="mt-3 text-xs">
          <summary className="cursor-pointer font-medium text-ink-2">Also printed from this file ({included.length})</summary>
          <dl className="mt-2 space-y-1 text-ink-2">
            {included.map(([label, value]) => (
              <div key={label}>
                <dt className="inline font-medium text-ink">{label}: </dt>
                <dd className="inline">{value}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 flex-1 basis-60 text-xs text-muted">{e.soc.workbook ? `From ${e.soc.workbook.fileName}.` : "Rated with crownguard's own questions."}</p>
        <div className="flex flex-wrap gap-1">
          {ordered && count > 1 && (
            <>
              <Button variant="ghost" disabled={index === 0} aria-label={`Move ${name} up`} onClick={() => move(e.id, -1)}>
                ↑
              </Button>
              <Button variant="ghost" disabled={index === count - 1} aria-label={`Move ${name} down`} onClick={() => move(e.id, 1)}>
                ↓
              </Button>
            </>
          )}
          <Button variant="ghost" aria-label={`Remove ${name}`} onClick={async () => {
              if (!e.context.trim() || (await confirmAction(`Remove ${name}? The context you wrote for it will be removed too.`))) remove(e.id);
            }}>
            Remove
          </Button>
        </div>
      </div>
    </li>
  );
}

function Unlock({ file, onRead, onSkip }: { file: Locked; onRead: (source: SocSource) => Promise<void>; onSkip: () => void }) {
  const id = useId();
  const [passphrase, setPassphrase] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  return (
    <form
      className="mt-4 space-y-3 rounded-[var(--radius-control)] border border-rule bg-paper p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setProblem(undefined);
        try {
          await onRead(await unlockSocSource(file, passphrase));
        } catch (x) {
          setProblem((x as Error).message);
          setBusy(false);
        }
      }}
    >
      <label htmlFor={id} className="block text-sm font-medium text-ink">
        Passphrase for {file.name}
      </label>
      <div className="flex flex-wrap gap-2">
        <input id={id} type="password" autoComplete="off" autoFocus className={`${inputClass} min-w-56 flex-1`} value={passphrase} aria-describedby={problem ? `${id}-problem` : undefined} onChange={(e) => setPassphrase(e.target.value)} />
        <Button type="submit" loading={busy} disabled={!passphrase}>
          Unlock and add
        </Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={onSkip}>
          Skip this file
        </Button>
      </div>
      {problem && <p id={`${id}-problem`} role="alert" className="text-sm text-danger">{problem}</p>}
    </form>
  );
}
