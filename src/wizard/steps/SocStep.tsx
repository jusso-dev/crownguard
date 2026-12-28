import { useEffect, useRef, useState } from "react";
import { catalogue } from "../../content/catalogue";
import type { SocQuestion } from "../../content/schema";
import { isRating, levelFor, socMaturity } from "../../engine/soc";
import { socProviders, socScaleTop, type SocAnswer, type SocProvider } from "../../format/vocab";
import { NOTE_MAX, type Assessment } from "../../format/schema";
import { confirmAction } from "../confirmAction";
import { useStore } from "../store";
import { modeOf } from "../flow";
import { Button, Card, FieldGroup, Progress, StepHeader, focusHeading, inputClass, radioKeys, radioTab } from "../ui";

const fmt = (n: number | null, precise = false) => (n === null ? "–" : n.toFixed(precise ? 2 : 1));
const halves = (from: number, to: number) => Array.from({ length: (to - from) * 2 + 1 }, (_, i) => from + i / 2);

/** What importing a workbook would replace: SOC answers, notes and scope entered by hand, not from another workbook. */
function enteredByHand({ soc }: Assessment): string | undefined {
  if (!soc || soc.workbook) return undefined;
  const count = (n: number, one: string) => (n ? [`${n} ${one}${n === 1 ? "" : "s"}`] : []);
  const parts = [
    ...count(Object.keys(soc.answers).length, "answer"),
    ...count(Object.values(soc.notes ?? {}).filter((n) => n.trim()).length, "note"),
    ...count(soc.outOfScope.length, "out of scope choice"),
  ];
  return parts.length ? parts.join(", ").replace(/, ([^,]*)$/, " and $1") : undefined;
}

/** Import an official SOC-CMM Excel workbook (.xlsx) straight into the SOC maturity step. */
function SocWorkbookImportCard({ compact = false }: { compact?: boolean }) {
  const importSocWorkbook = useStore((s) => s.importSocWorkbook);
  const input = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  useEffect(() => () => { generation.current++; }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [status, setStatus] = useState<string>();

  async function onFile(file: File) {
    const request = ++generation.current;
    const started = useStore.getState().assessment;
    setBusy(true);
    setError(undefined);
    setStatus(undefined);
    try {
      const { assertXlsxBytes, importSocCmmWorkbook } = await import("../../imports/socCmm");
      assertXlsxBytes(file.size);
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (request !== generation.current) return;
      const res = await importSocCmmWorkbook(bytes, file.name, catalogue.soc);
      if (request !== generation.current) return;
      if (started !== useStore.getState().assessment) {
        setError("Couldn't import SOC-CMM workbook: the assessment changed while reading. Choose the workbook again.");
        return;
      }
      const replaced = enteredByHand(started);
      if (replaced && !(await confirmAction(`Import ${file.name}? It will replace the ${replaced} you entered for SOC maturity. Choose Cancel to keep them.`))) return;
      if (request !== generation.current) return;
      importSocWorkbook(res);
      setStatus(
        `Imported ${res.inScopeCount} in-scope aspects from ${file.name}${res.workbook.version ? ` (SOC-CMM v${res.workbook.version})` : ""}${
          res.allZero ? ". Note: all scores read as 0. If this workbook was edited outside Excel, open and save it in Excel first so calculated values are stored." : "."
        }`,
      );
    } catch (e) {
      if (request !== generation.current) return;
      setError(`Couldn't import SOC-CMM workbook: ${e instanceof Error ? e.message : String(e)}.`);
    } finally {
      if (request === generation.current) setBusy(false);
    }
  }

  return (
    <section className={compact ? "mb-6 rounded-[var(--radius-card)] border border-rule bg-surface" : "mt-4 rounded-[var(--radius-card)] border border-rule bg-surface"} aria-label="Import official SOC-CMM workbook">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4 sm:px-5">
        <div className="w-full min-w-0 sm:w-auto sm:flex-1">
          <p className="text-sm font-medium text-ink">Already completed the official SOC-CMM Excel workbook?</p>
          <p className="mt-0.5 text-xs text-muted">
            Import your <span className="font-mono">.xlsx</span> file (SOC-CMM v2.3 or v2.4, Basic or Advanced, up to 25 MB)
            to keep its exact maturity, capability, target, NIST CSF and comment values for an executive PDF, Word (.docx),
            CSV or XLSX report. Everything stays in your browser.
          </p>
        </div>
        <Button variant="secondary" loading={busy} onClick={() => input.current?.click()}>
          Import SOC-CMM (.xlsx)
        </Button>
        <input
          ref={input}
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="hidden"
          data-testid="soc-xlsx-input"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void onFile(f);
            e.target.value = "";
          }}
        />
      </div>
      {error && (
        <p role="alert" className="border-t border-rule px-4 py-2.5 text-sm text-danger sm:px-5">
          {error}
        </p>
      )}
      {status && (
        <p role="status" className="border-t border-rule bg-ok-soft px-4 py-2.5 text-sm text-ok sm:px-5">
          {status}
        </p>
      )}
    </section>
  );
}

export function SocStep() {
  const assessment = useStore((s) => s.assessment);
  const setSocIncluded = useStore((s) => s.setSocIncluded);
  const active = useStore((s) => s.assessment.progress?.socSection);
  const setActive = useStore((s) => s.setSocSection);
  const heading = useRef<HTMLHeadingElement>(null);
  const [filter, setFilter] = useState<"all" | "unanswered">("all");
  const [editingId, setEditingId] = useState<string | null>(null);
  const module = catalogue.soc;
  const standalone = modeOf(assessment) === "soc";

  if (!module) return <StepHeader title="How mature are your security operations?">This build of crownguard doesn't include the SOC maturity questions.</StepHeader>;
  const { model, questions } = module;
  const aspects = model.domains.reduce((n, d) => n + d.aspects.length, 0);

  const intro = (
    <StepHeader title="How mature are your security operations?" {...(standalone ? {} : { step: "Optional" })}>
      {standalone ? (
        <>
          Rate how mature your security operations centre (SOC) is, whether in house or through a managed provider, across the
          five domains of the SOC-CMM® v2.4 model: business, people, process, technology and services. This is a short,
          indicative self-assessment aligned to that model, not a formal SOC-CMM assessment.
        </>
      ) : (
        <>
          If you have a security operations centre (SOC), in house or through a managed provider, rate how mature it is across
          the five domains of the SOC-CMM® v2.4 model: business, people, process, technology and services. This is a short,
          indicative self-assessment aligned to that model, not a SOC-CMM assessment. The results get their own section in the
          report and don&apos;t change your crown-jewel risk ratings.
        </>
      )}
    </StepHeader>
  );

  if (!assessment.soc)
    return (
      <>
        {intro}
        <Card>
          <p className="max-w-[68ch] text-sm leading-relaxed text-ink-2">
            {questions.length} questions on {aspects} aspects in {model.domains.length} domains, about 30 to 45 minutes. Each
            question describes what each level looks like, so you choose the description that best matches today.
            {standalone ? "" : " Skip this step if you don't have a SOC or a managed detection and response service."}
          </p>
          <Button
            className="mt-4"
            onClick={() => {
              setSocIncluded(true);
              // The button goes away: move focus to the first question of the step.
              requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-soc-provider] [role="radio"][tabindex="0"]')?.focus());
            }}
          >
            {standalone ? "Start SOC maturity assessment" : "Include SOC maturity in this report"}
          </Button>
        </Card>
        <SocWorkbookImportCard />
        <Attribution />
      </>
    );

  const soc = assessment.soc;
  const result = socMaturity(model, questions, soc);

  // When an official SOC-CMM workbook was imported, present its exact imported scores cleanly instead of the 37 manual questions.
  if (soc.workbook) {
    const wb = soc.workbook;
    const commentTotal = wb.domains.reduce((n, d) => n + d.aspects.reduce((m, a) => m + (a.comments?.length ?? 0), 0), 0);
    return (
      <>
        {intro}
        <SocWorkbookImportCard compact />
        <Card data-testid="soc-workbook-summary">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <p className="mono-label text-accent">Imported SOC-CMM workbook</p>
              <h2 className="mt-1 text-lg font-semibold text-ink">{wb.fileName}</h2>
              <p className="mt-1 text-sm text-ink-2">
                {wb.version ? `SOC-CMM® v${wb.version} · ` : ""}
                Overall maturity <strong className="font-medium text-ink">{fmt(result.overall, true)} / 5</strong> (target{" "}
                {fmt(result.overallTarget, true)}) · {result.domains.length} domains
                {wb.nistCsf ? ` · ${wb.nistCsf.version} alignment included` : ""}
                {commentTotal > 0 ? ` · ${commentTotal} assessor comment${commentTotal === 1 ? "" : "s"}` : ""}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="ghost"
                onClick={async () => {
                  if (await confirmAction("Switch from the imported workbook to crownguard's 37-question self-assessment? Rounded scores will stay pre-filled so you can edit them.")) {
                    useStore.getState().clearSocWorkbook();
                  }
                }}
              >
                Switch to manual editing
              </Button>
              {!standalone && (
                <Button
                  variant="ghost"
                  onClick={async () => {
                    if (await confirmAction("Remove SOC maturity from this assessment? The imported workbook, its scores and notes, and any targets you set will be lost.")) setSocIncluded(false);
                  }}
                >
                  Remove SOC maturity
                </Button>
              )}
            </div>
          </div>

          <div className="mt-6 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="mono-label text-left text-muted [&_th]:whitespace-nowrap [&_th]:pb-2.5 [&_th]:pr-4 [&_th]:font-medium">
                <tr>
                  <th>Domain</th>
                  <th>Maturity</th>
                  <th>Target</th>
                  <th>Capability</th>
                  <th>In scope</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-rule tabular-nums [&_td]:py-2.5 [&_td]:pr-4">
                {result.domains.map((d) => (
                  <tr key={d.id}>
                    <td className="font-medium text-ink">{d.name}</td>
                    <td>{d.maturity === null ? "Not assessed" : `${fmt(d.maturity, true)} / 5`}</td>
                    <td>{fmt(d.target.maturity, true)}</td>
                    <td>
                      {d.target.capability === undefined
                        ? "–"
                        : d.capability === null
                          ? "Not assessed"
                          : `${fmt(d.capability, true)} / 3 (target ${fmt(d.target.capability, true)})`}
                    </td>
                    <td>
                      {d.aspects.filter((a) => a.inScope).length} of {d.aspects.length}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <details className="mt-5 border-t border-rule pt-4 text-sm" data-testid="soc-workbook-details">
            <summary className="cursor-pointer font-medium text-ink-2 transition-colors [@media(hover:hover)]:hover:text-ink">
              Inspect imported aspect scores{commentTotal > 0 ? ` and ${commentTotal} assessor comment${commentTotal === 1 ? "" : "s"}` : ""}
            </summary>
            <div className="mt-4 space-y-5">
              {wb.domains.map((d) => (
                <div key={d.id}>
                  <h3 className="text-sm font-semibold text-ink">{d.name}</h3>
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="mono-label text-left text-muted [&_th]:whitespace-nowrap [&_th]:pb-2 [&_th]:pr-3 [&_th]:font-medium">
                        <tr>
                          <th>Aspect</th>
                          <th>Scope</th>
                          <th>Maturity</th>
                          <th>Capability</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-rule tabular-nums [&_td]:py-1.5 [&_td]:pr-3">
                        {d.aspects.map((a) => (
                          <tr key={a.id}>
                            <td className="font-medium text-ink">{a.name}</td>
                            <td className="text-muted">{a.inScope ? "In scope" : "Out of scope"}</td>
                            <td>{!a.inScope ? "–" : a.maturity === null ? "Not assessed" : `${fmt(a.maturity, true)} / 5`}</td>
                            <td>{!a.inScope || a.capability === null ? "–" : `${fmt(a.capability, true)} / 3`}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {d.aspects.some((a) => (a.comments?.length ?? 0) > 0) && (
                    <ul className="mt-2.5 space-y-1.5 text-xs text-ink-2">
                      {d.aspects.flatMap((a) =>
                        (a.comments ?? []).map((c, idx) => (
                          <li key={`${a.id}-${c.ref}-${idx}`} className="rounded-[var(--radius-control)] border border-rule bg-paper px-3 py-2">
                            <span className="font-medium text-ink">{a.name}</span>
                            {c.ref ? <span className="ml-1.5 font-mono text-[0.6875rem] text-muted">({c.ref})</span> : null}: {c.text}
                          </li>
                        )),
                      )}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          </details>
        </Card>
        <div className="mt-4">
          <Provider value={soc.provider} />
        </div>
        <Attribution />
      </>
    );
  }

  const domain = model.domains.find((d) => d.id === active) ?? model.domains[0];
  const index = model.domains.indexOf(domain);
  const domainResult = result.domains[index];

  return (
    <>
      {intro}
      <SocWorkbookImportCard compact />
      <Provider value={soc.provider} />
      <Targets />

      <div className="mt-8">
        <Progress value={result.total ? result.answered / result.total : 0} label={`${result.answered} of ${result.total} answered`} />
      </div>

      <nav className="mt-8 flex flex-wrap gap-x-1 border-b border-rule" aria-label="SOC maturity domains">
        {result.domains.map((d) => {
          const total = d.aspects.reduce((n, a) => n + (a.inScope ? a.total : 0), 0);
          const done = d.aspects.reduce((n, a) => n + (a.inScope ? a.answered : 0), 0);
          const selected = d.id === domain.id;
          return (
            <button
              key={d.id}
              type="button"
              aria-current={selected ? "true" : undefined}
              onClick={() => {
                setEditingId(null);
                setActive(d.id);
              }}
              className={`-mb-px inline-flex items-center gap-2 whitespace-nowrap border-b-2 px-2.5 py-2.5 text-sm transition-colors duration-150 ${
                selected ? "border-accent font-medium text-ink" : "border-transparent text-muted [@media(hover:hover)]:hover:border-rule-2 [@media(hover:hover)]:hover:text-ink"
              }`}
            >
              {d.name}
              <span className={`font-mono text-[0.6875rem] tabular-nums ${done === total ? "text-ok" : selected ? "text-accent" : "text-muted"}`}>
                {done}/{total}
              </span>
            </button>
          );
        })}
      </nav>

      <section className="mt-8">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <h2 ref={heading} tabIndex={-1} className="text-[1.375rem] font-semibold leading-tight outline-none">
            {domain.name}
          </h2>
          <p className="font-mono text-xs tabular-nums text-muted">
            Maturity {fmt(domainResult.maturity)} of 5 · target {domainResult.target.maturity.toFixed(1)}
            {domain.capability && ` · capability ${fmt(domainResult.capability)} of 3 · target ${domainResult.target.capability!.toFixed(1)}`}
          </p>
        </div>
        <p className="mt-1.5 max-w-[68ch] text-sm text-ink-2">{domain.description}</p>
        {domain.scopable && (
          <p className="mt-1.5 max-w-[68ch] text-sm text-muted">
            Leave an aspect out of scoring only when your organisation genuinely doesn&apos;t need it. If you need it but don&apos;t have it, rate it 0.
          </p>
        )}
        {(() => {
          const isAnswered = (q: SocQuestion) => soc.answers[q.id] === "unknown" || isRating(q, soc.answers[q.id]);
          const domainQs = domainResult.aspects.flatMap((a) => (a.inScope ? questions.filter((q) => q.aspect === a.id) : []));
          const domainUnanswered = domainQs.filter((q) => !isAnswered(q)).length;
          const visibleCount =
            filter === "all"
              ? domainQs.length
              : domainQs.filter((q) => !isAnswered(q) || q.id === editingId).length;
          const otherUnanswered =
            filter === "unanswered" && visibleCount === 0
              ? result.domains.find(
                  (d) =>
                    d.id !== domain.id &&
                    d.aspects.some((a) => a.inScope && questions.some((q) => q.aspect === a.id && !isAnswered(q))),
                )
              : undefined;
          return (
            <>
              <div className="mt-4 flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter SOC questions in this domain" data-testid="soc-filter">
                {(
                  [
                    { id: "all", label: "All", count: domainQs.length },
                    { id: "unanswered", label: "Unanswered", count: domainUnanswered },
                  ] as const
                ).map((opt) => {
                  const on = filter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => {
                        setEditingId(null);
                        setFilter(opt.id);
                      }}
                      className={`min-h-8 rounded-[var(--radius-control)] border px-2.5 py-1 text-xs transition-colors duration-150 ${
                        on
                          ? "border-ink bg-ink font-medium text-paper"
                          : "border-field bg-surface text-ink-2 [@media(hover:hover)]:hover:border-ink/45 [@media(hover:hover)]:hover:text-ink"
                      }`}
                    >
                      {opt.label}{" "}
                      <span className={`ml-1 font-mono tabular-nums ${on ? "text-paper/80" : "text-muted"}`}>({opt.count})</span>
                    </button>
                  );
                })}
              </div>
              {filter === "unanswered" && visibleCount === 0 ? (
                <div className="mt-6 rounded-[var(--radius-card)] border border-rule bg-surface p-5 text-sm text-ink-2" role="status">
                  <p>Every in-scope question in {domain.name} has been answered.</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {otherUnanswered && (
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setEditingId(null);
                          setActive(otherUnanswered.id);
                          window.scrollTo({ top: 0 });
                          focusHeading(heading);
                        }}
                      >
                        Go to {otherUnanswered.name} →
                      </Button>
                    )}
                    <Button variant="ghost" onClick={() => setFilter("all")}>
                      Show all questions
                    </Button>
                  </div>
                </div>
              ) : (
                domainResult.aspects.map((aspect) => {
                  const aspectQs = questions
                    .filter((q) => q.aspect === aspect.id)
                    .filter((q) => filter === "all" || !isAnswered(q) || q.id === editingId);
                  if (filter === "unanswered" && (!aspect.inScope || aspectQs.length === 0)) return null;
                  return (
                    <div key={aspect.id} className="mt-8" data-aspect={aspect.id}>
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h3 className="font-sans text-base font-semibold tracking-normal">{aspect.name}</h3>
                        {domain.scopable && (
                          <label className="inline-flex items-center gap-2 text-sm text-ink-2">
                            <input
                              type="checkbox"
                              className="h-4 w-4 accent-[var(--color-accent)]"
                              aria-label={`${aspect.name}: not needed here (leave out of scoring)`}
                              checked={!aspect.inScope}
                              onChange={(e) => useStore.getState().setSocScope(aspect.id, !e.target.checked)}
                            />
                            Not needed here (leave out of scoring)
                          </label>
                        )}
                      </div>
                      {aspect.inScope ? (
                        <div className="mt-3 space-y-3">
                          {aspectQs.map((q) => (
                            <SocQuestionCard
                              key={q.id}
                              q={q}
                              onEditStart={() => setEditingId(q.id)}
                              onEditEnd={() => setEditingId((cur) => (cur === q.id ? null : cur))}
                            />
                          ))}
                        </div>
                      ) : (
                        <p className="mt-2 text-sm text-muted">Left out of scoring and out of the {domain.name.toLowerCase()} score.</p>
                      )}
                    </div>
                  );
                })
              )}
            </>
          );
        })()}
        <div className="mt-8 flex flex-wrap items-center gap-3">
          {index < model.domains.length - 1 && (
            <Button
              variant="secondary"
              onClick={() => {
                setEditingId(null);
                setActive(model.domains[index + 1].id);
                window.scrollTo({ top: 0 });
                // Start the next domain at its heading, for keyboard and screen-reader users too.
                focusHeading(heading);
              }}
            >
              Next domain: {model.domains[index + 1].name} →
            </Button>
          )}
          {!standalone && (
            <Button
              variant="ghost"
              onClick={async () => {
                if (await confirmAction("Remove SOC maturity from this assessment? Its answers, notes and targets will be lost.")) setSocIncluded(false);
              }}
            >
              Remove SOC maturity
            </Button>
          )}
        </div>
      </section>
      <Attribution />
    </>
  );
}

function Provider({ value }: { value: SocProvider | undefined }) {
  const standalone = useStore((s) => modeOf(s.assessment) === "soc");
  const setSocProvider = useStore((s) => s.setSocProvider);
  return (
    <Card>
      <FieldGroup label="Who runs your security operations?" hint="Answer for the service you actually receive. With a provider, its contract, service description and reports are your evidence.">
        <div role="radiogroup" aria-label="Who runs your security operations?" className="flex flex-wrap gap-2" data-soc-provider onKeyDown={radioKeys}>
          {(Object.keys(socProviders) as SocProvider[]).map((p, i) => (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={value === p}
              tabIndex={radioTab(value === p, i, value !== undefined)}
              onClick={() => setSocProvider(p)}
              className={`min-h-9 rounded-[var(--radius-control)] border px-3 py-1.5 text-sm transition-colors duration-150 ${
                value === p ? "border-ink bg-ink font-medium text-paper" : "border-rule-2 bg-surface text-ink-2 [@media(hover:hover)]:hover:border-ink/45 [@media(hover:hover)]:hover:text-ink"
              }`}
            >
              {socProviders[p]}
            </button>
          ))}
        </div>
      </FieldGroup>
      {value === "none" && (
        <p className="mt-3 max-w-[68ch] text-sm text-ink-2">
          Without a SOC most aspects will rate low. That is still a useful baseline for a business case{standalone ? "." : ", or you can remove this section below."}
        </p>
      )}
    </Card>
  );
}

/** Target levels per domain: SOC-CMM's defaults (maturity 3, capability 2) unless the organisation sets its own. */
function Targets() {
  const model = catalogue.soc!.model;
  const targets = useStore((s) => s.assessment.soc?.targets);
  const setSocTarget = useStore((s) => s.setSocTarget);
  const changed = model.domains.some((d) => targets?.[d.id]?.maturity !== undefined || targets?.[d.id]?.capability !== undefined);
  // Open at first when the targets were changed; after that the user decides (resetting the last one doesn't close it).
  const [open, setOpen] = useState(changed);
  const select = (domain: string, kind: "maturity" | "capability", max: number, label: string) => {
    const fallback = model.targets[kind];
    return (
      <select
        aria-label={label}
        className={`${inputClass} w-24`}
        value={targets?.[domain]?.[kind] ?? fallback}
        onChange={(e) => {
          const v = Number(e.target.value);
          setSocTarget(domain, kind, v === fallback ? undefined : v);
        }}
      >
        {halves(1, max).map((v) => (
          <option key={v} value={v}>
            {v.toFixed(1)}
          </option>
        ))}
      </select>
    );
  };
  return (
    <details className="mt-4 rounded-[var(--radius-card)] border border-rule bg-surface px-5 py-3 text-sm" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="text-ink-2 transition-colors [@media(hover:hover)]:hover:text-ink">
        {changed
          ? `Targets: changed from maturity ${model.targets.maturity} in every domain and capability ${model.targets.capability} for technology and services`
          : `Targets: maturity ${model.targets.maturity} in every domain and capability ${model.targets.capability} for technology and services`}
      </summary>
      <p className="mt-3 max-w-[68ch] text-ink-2">
        These are SOC-CMM&apos;s default targets, a common baseline for a SOC that runs consistently. Set your own where the business
        needs more or less.
      </p>
      <div className="mt-3 overflow-x-auto">
        <table className="text-sm">
          <thead className="mono-label text-left text-muted [&_th]:pb-2 [&_th]:pr-4 [&_th]:font-medium">
            <tr>
              <th>Domain</th>
              <th>Maturity (1–{socScaleTop.maturity})</th>
              <th>Capability (1–{socScaleTop.capability})</th>
            </tr>
          </thead>
          <tbody className="[&_td]:py-1 [&_td]:pr-4">
            {model.domains.map((d) => (
              <tr key={d.id}>
                <td className="text-ink">{d.name}</td>
                <td>{select(d.id, "maturity", socScaleTop.maturity, `${d.name} maturity target`)}</td>
                <td>{d.capability ? select(d.id, "capability", socScaleTop.capability, `${d.name} capability target`) : <span className="text-muted">–</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function SocQuestionCard({
  q,
  onEditStart,
  onEditEnd,
}: {
  q: SocQuestion;
  onEditStart: () => void;
  onEditEnd: () => void;
}) {
  const soc = useStore((s) => s.assessment.soc);
  const setSocAnswer = useStore((s) => s.setSocAnswer);
  const setSocNote = useStore((s) => s.setSocNote);
  const scale = catalogue.soc!.model.scales[q.kind];
  const answer = soc?.answers[q.id];
  const valid = answer === "unknown" || isRating(q, answer);
  const option = (value: SocAnswer, index: number, label: string, description?: string) => (
    <button
      key={value}
      type="button"
      role="radio"
      aria-checked={answer === value}
      tabIndex={radioTab(answer === value, index, valid)}
      aria-label={label}
      aria-describedby={description ? `${q.id}-${value}` : undefined}
      onClick={() => setSocAnswer(q.id, value)}
      className={`grid min-h-9 grid-cols-[minmax(0,9.5rem)_minmax(0,1fr)] gap-x-3 px-3 py-2 text-left text-sm transition-colors duration-150 focus-visible:-outline-offset-2 max-sm:grid-cols-1 ${
        answer === value ? "bg-ink text-paper" : "bg-surface text-ink-2 [@media(hover:hover)]:hover:bg-sunken [@media(hover:hover)]:hover:text-ink"
      }`}
    >
      <span className={`font-medium ${answer === value ? "text-paper" : "text-ink"}`}>{label}</span>
      {description && <span id={`${q.id}-${value}`}>{description}</span>}
    </button>
  );

  return (
    <article
      className="rounded-[var(--radius-card)] border border-rule bg-surface p-5 sm:p-6"
      data-soc-question={q.id}
      onFocus={onEditStart}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onEditEnd();
      }}
    >
      <div className="flex items-center gap-2.5">
        <span className="mono-label rounded-[4px] bg-sunken px-1.5 py-0.5 text-muted">{q.kind === "maturity" ? "Maturity" : "Capability"} 0–{socScaleTop[q.kind]}</span>
        <span className="font-mono text-[0.6875rem] text-muted">{q.id}</span>
        {valid && (
          <span className="ml-auto font-mono text-[0.6875rem] text-ok" aria-hidden>
            ✓ {answer === "unknown" ? "unknown" : `${answer} ${levelFor(scale, answer).name}`}
          </span>
        )}
      </div>
      <h4 className="mt-3 font-sans text-base font-medium leading-snug tracking-normal">{q.question}</h4>
      <p className="mt-1.5 max-w-[72ch] text-sm leading-relaxed text-ink-2">{q.why}</p>
      <div
        className="mt-4 grid max-w-3xl gap-px overflow-hidden rounded-[var(--radius-control)] border border-field bg-field"
        role="radiogroup"
        aria-label={q.question}
        onKeyDown={radioKeys}
      >
        {q.levels.map((text, i) => option(i as SocAnswer, i, `${i} ${scale[i].name}`, text))}
        {option("unknown", q.levels.length, "Unknown", "Not sure yet. Scores 0 until you find out.")}
      </div>
      <details className="group mt-4 border-t border-rule pt-3 text-sm">
        <summary className="text-muted transition-colors [@media(hover:hover)]:hover:text-ink">Notes and references</summary>
        <div className="mt-3 max-w-[72ch] space-y-3 leading-relaxed text-ink-2">
          {q.refs.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {q.refs.map((r) => (
                <span key={`${r.framework}:${r.ref}`} className="rounded-[4px] border border-rule bg-sunken px-1.5 py-0.5 font-mono text-[0.6875rem] text-ink-2">
                  {catalogue.frameworks.get(r.framework)?.shortName ?? r.framework} {r.ref}
                </span>
              ))}
            </div>
          )}
          <textarea
            className={inputClass}
            rows={2}
            maxLength={NOTE_MAX}
            aria-label={`Notes for the report on ${q.id}`}
            placeholder="Notes for the report (optional): evidence, or what would move this up a level"
            value={soc?.notes?.[q.id] ?? ""}
            onChange={(e) => setSocNote(q.id, e.target.value)}
          />
        </div>
      </details>
    </article>
  );
}

function Attribution() {
  const model = catalogue.soc!.model;
  const source = catalogue.sources.get(model.source);
  const licence = catalogue.sources.get(model.licenceSource);
  const link = "text-accent underline decoration-accent/30 underline-offset-2";
  return (
    <p className="mt-10 max-w-[72ch] border-t border-rule pt-4 text-xs leading-relaxed text-muted">
      {model.attribution}{" "}
      {source && (
        <a className={link} href={source.url} target="_blank" rel="noreferrer noopener">
          SOC-CMM
        </a>
      )}
      {source && licence && " · "}
      {licence && (
        <a className={link} href={licence.url} target="_blank" rel="noreferrer noopener">
          {model.licence} licence
        </a>
      )}
    </p>
  );
}
