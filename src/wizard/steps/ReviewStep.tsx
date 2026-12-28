import { useRef, useState } from "react";
import { catalogue } from "../../content/catalogue";
import { severities } from "../../content/schema";
import { useEnsurePlatforms, useEnsureReportContent } from "../../content/useCatalogue";
import {
  activeQuestions,
  answerCredit,
  assessAll,
  bandFloors,
  bandOf,
  bands,
  domainPosture,
  effectiveAnswers,
  explainJewelRisk,
  isHighRisk,
  likelihoodRule,
  needsReason,
  overallPosture,
  questionPlatform,
  RISK_SCALE,
  riskScore,
  riskSteps,
  type JewelRisk,
} from "../../engine/risk";
import { e8Title, essentialEight } from "../../engine/maturity";
import { pct } from "../../engine/percent";
import { FIND_OUT_FIRST, levelFor, socMaturity, type SocResult } from "../../engine/soc";
import { answerText, exposures } from "../../format/vocab";
import { useStore } from "../store";
import { modeOf, stepIndex } from "../flow";
import { focusJewel, focusQuestion } from "../a11y";
import { BandBadge, bandClasses, Card, ExampleBadge, StepHeader, Tile } from "../ui";
import { IsmBaselineCard, useIsmSummary } from "../IsmBaseline";
import { EssentialsCard } from "../EssentialsOption";
import { CompareCard } from "../CompareCard";
import { FixFirstCard } from "../FixFirst";
import { aiFieldLabels, aiRegisterSummary } from "../../engine/aiRegister";


export function ReviewStep() {
  const assessment = useStore((s) => s.assessment);
  const setStep = useStore((s) => s.setStep);
  const setSection = useStore((s) => s.setSection);
  const ism = useIsmSummary();
  const ready = useEnsurePlatforms(assessment.platforms);
  useEnsureReportContent();
  const [selectedJewelId, setSelectedJewelId] = useState<string | null>(null);
  const [selectionAnnouncement, setSelectionAnnouncement] = useState("");
  const breakdownHeading = useRef<HTMLHeadingElement>(null);
  // Standalone flows have no crown jewels to review: each gets its own summary instead.
  const mode = modeOf(assessment);
  if (mode === "ai-register") return <AiRegisterReview />;
  if (mode === "soc") return <SocReview />;
  if (!ready) return <StepHeader title="Review your risk">Loading assessment data…</StepHeader>;
  const risks = assessAll(catalogue, assessment);
  const posture = overallPosture(catalogue, assessment);
  const domains = domainPosture(catalogue, assessment);
  const questions = activeQuestions(catalogue, assessment);
  const answers = effectiveAnswers(assessment);
  const platformOf = questionPlatform(catalogue, assessment.platforms);
  const e8 = essentialEight(questions, answers).filter((r) => r.level !== null);
  const unansweredList = questions.filter((q) => !answers[q.id]);
  const unanswered = unansweredList.length;
  const naWithoutReason = questions.filter((q) => needsReason(assessment, q.id)).length;
  const selectedRisk = risks.find((r) => r.jewel.id === selectedJewelId) ?? risks[0];
  const selectedBreakdown = selectedRisk
    ? explainJewelRisk(
        selectedRisk.jewel,
        questions.filter((q) => platformOf(q) === selectedRisk.jewel.platform),
        answers,
      )
    : undefined;

  const selectJewel = (id: string) => {
    setSelectedJewelId(id);
    // On a phone the list can fill the screen, so choosing a crown jewel would seem to do nothing.
    requestAnimationFrame(() => {
      const heading = breakdownHeading.current;
      if (heading && heading.getBoundingClientRect().top > window.innerHeight * 0.8) heading.scrollIntoView({ block: "start" });
    });
    const picked = risks.find((r) => r.jewel.id === id);
    if (picked) {
      setSelectionAnnouncement(
        `Showing score breakdown for ${picked.jewel.name}: ${picked.band} risk (${riskScore(picked.score)}), ${picked.gaps.length} open ${picked.gaps.length === 1 ? "gap" : "gaps"}.`,
      );
    }
  };

  const jumpToControls = (pid: string | undefined, domain: string, questionId: string) => {
    if (pid) setSection(`${pid}:${domain}`);
    setStep(stepIndex("full", "controls"));
    focusQuestion(questionId);
  };
  const jumpToQuestionDomain = (q: (typeof questions)[number]) => jumpToControls(platformOf(q), q.domain, q.id);

  return (
    <>
      <StepHeader title="Review your risk">
        Risk for each crown jewel is impact × likelihood on a {RISK_SCALE}×{RISK_SCALE} scale. Likelihood rises with unmet controls
        (weighted by severity), with each exposure you ticked, and is at least “possible” while any critical control is
        missing. Change answers in the previous step and this page updates.
      </StepHeader>

      {risks.length === 0 && (
        <div role="status" className="mb-6 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[var(--radius-control)] border border-warn/20 bg-warn-soft px-4 py-2.5 text-sm text-warn" data-testid="no-in-scope-jewels">
          <span>
            No crown jewels are recorded for your selected platform{assessment.platforms.length === 1 ? "" : "s"}. Add at least one crown jewel to score risk.
          </span>
          <button
            type="button"
            className="font-medium underline underline-offset-2"
            onClick={() => setStep(stepIndex("full", "jewels"))}
          >
            Go to Crown jewels
          </button>
        </div>
      )}

      {unanswered > 0 && (
        <div className="mb-6 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[var(--radius-control)] border border-warn/20 bg-warn-soft px-4 py-2.5 text-sm text-warn">
          <span>
            {unanswered} question{unanswered === 1 ? " is" : "s are"} unanswered and counted as gaps
            {naWithoutReason > 0 && ` (including ${naWithoutReason} N/A without a reason)`}.
          </span>
          <button
            type="button"
            className="font-medium underline underline-offset-2"
            onClick={() => {
              const first = unansweredList[0];
              if (first) jumpToQuestionDomain(first);
              else setStep(stepIndex("full", "controls"));
            }}
          >
            Go back to answer them
          </button>
        </div>
      )}

      {/* The page's one dark beat: the headline numbers. */}
      <div className="grid overflow-hidden rounded-[var(--radius-card)] bg-graphite text-on-graphite sm:grid-cols-3">
        <Stat label="Control posture" value={pct(posture.score)} hint="Severity-weighted controls in place" />
        <Stat label="Answer confidence" value={pct(posture.confidence)} hint="Definite answers, weighted by severity" />
        <Stat label="High or extreme risks" value={String(risks.filter((r) => isHighRisk(r.band)).length)} hint={`of ${risks.length} crown jewels`} />
      </div>

      <ScoringMethod />

      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {selectionAnnouncement}
      </p>
      <div className="mt-4 grid gap-4 lg:grid-cols-[auto_minmax(0,1fr)]">
        <Card>
          <h2 className="mb-4 text-base font-semibold">Risk heatmap</h2>
          <Heatmap
            risks={risks}
            selectedJewelId={selectedRisk?.jewel.id}
            onSelectJewel={selectJewel}
          />
        </Card>
        <Card className="overflow-x-auto" role="region" aria-label="Crown jewels by risk" tabIndex={0}>
          <h2 className="mb-1 text-base font-semibold">Crown jewels by risk</h2>
          {risks.length === 0 ? (
            <p className="mt-2 text-sm text-muted">
              No crown jewels match your selected platform{assessment.platforms.length === 1 ? "" : "s"} yet.
            </p>
          ) : (
            <>
              <p className="mb-3 text-xs text-muted">Select a crown jewel to inspect its score breakdown and open gaps below.</p>
              <table className="w-full text-sm">
                <thead className="mono-label text-left text-muted [&_th]:whitespace-nowrap [&_th]:pb-2.5 [&_th]:pr-3 [&_th]:font-medium">
                  <tr><th>Crown jewel</th><th className="max-sm:hidden">Impact</th><th className="max-sm:hidden">Likelihood</th><th>Risk</th><th>Open gaps</th></tr>
                </thead>
                <tbody className="divide-y divide-rule tabular-nums [&_td]:py-2 [&_td]:pr-3">
                  {risks.map((r) => {
                    const active = r.jewel.id === selectedRisk?.jewel.id;
                    return (
                      <tr key={r.jewel.id} className={active ? "bg-sunken" : undefined}>
                        <td className="font-medium text-ink">
                          <button
                            type="button"
                            aria-pressed={active}
                            onClick={() => selectJewel(r.jewel.id)}
                            className="inline-flex min-h-6 items-center text-left font-medium text-ink underline decoration-rule-2 underline-offset-2 transition-colors [@media(hover:hover)]:hover:decoration-accent"
                          >
                            {r.jewel.name}
                          </button>
                        </td>
                        {/* The breakdown below gives both, and on a phone they push the risk score off the edge. */}
                        <td className="max-sm:hidden">{r.impact}</td>
                        <td className="max-sm:hidden">{r.likelihood}</td>
                        <td className="whitespace-nowrap"><BandBadge band={r.band} /> <span className="ml-1 font-mono text-xs text-muted">{riskScore(r.score)}</span></td>
                        <td>{r.gaps.length}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </>
          )}
        </Card>
      </div>

      {selectedRisk && selectedBreakdown && (
        <Card className="mt-4" data-testid="jewel-breakdown">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 ref={breakdownHeading} className="scroll-mt-[var(--header-height)] text-base font-semibold">Score breakdown and gaps for “{selectedRisk.jewel.name}”</h2>
            <div className="flex items-center gap-2">
              <BandBadge band={selectedRisk.band} />
              <span className="font-mono text-xs tabular-nums text-muted">
                {riskScore(selectedRisk.score)} · Confidence {pct(selectedRisk.confidence)}
              </span>
            </div>
          </div>
          <dl className="mt-3 grid gap-3 rounded-[var(--radius-control)] border border-rule bg-paper p-3.5 text-xs leading-relaxed text-ink-2 sm:grid-cols-2">
            <div>
              <dt className="mono-label text-muted">Impact ({selectedBreakdown.impact.impact} / {RISK_SCALE})</dt>
              <dd className="mt-1">
                Base {selectedBreakdown.impact.base} from max(C {selectedRisk.jewel.confidentiality}, I {selectedRisk.jewel.integrity}, A {selectedRisk.jewel.availability})
                {selectedBreakdown.impact.uplift > 0
                  ? `, plus 1 for ${
                      selectedBreakdown.impact.hasObligations && selectedBreakdown.impact.isHighlyConfidential
                        ? "obligations and highly confidential data"
                        : selectedBreakdown.impact.hasObligations
                          ? "regulatory or contractual obligations"
                          : "highly confidential classification"
                    }${selectedBreakdown.impact.capped ? ` (capped at ${RISK_SCALE})` : ""}`
                  : ", no sensitivity or obligation uplift"}
                .
              </dd>
            </div>
            <div>
              <dt className="mono-label text-muted">Likelihood ({selectedBreakdown.likelihood} / {RISK_SCALE})</dt>
              <dd className="mt-1">
                Base 1 + {selectedBreakdown.gapContribution.toFixed(2)} from control gaps ({Math.round(selectedBreakdown.weightedGapRatio * 100)}% weighted shortfall across {selectedBreakdown.applicableQuestions} controls)
                {selectedBreakdown.exposureCount > 0
                  ? ` + ${selectedBreakdown.exposureContribution.toFixed(2)} from ${selectedBreakdown.exposureCount} exposure${selectedBreakdown.exposureCount === 1 ? "" : "s"} (${selectedRisk.jewel.exposures.map((x) => exposures[x]).join("; ")})`
                  : ""}
                {selectedBreakdown.criticalFloorApplied
                  ? `, floored to ${likelihoodRule.criticalFloor} because ${selectedBreakdown.criticalGapCount} critical control${selectedBreakdown.criticalGapCount === 1 ? " is" : "s are"} open`
                  : ""}
                {(() => {
                  const floored = selectedBreakdown.criticalFloorApplied
                    ? Math.max(likelihoodRule.criticalFloor, selectedBreakdown.rawLikelihood)
                    : selectedBreakdown.rawLikelihood;
                  const rounded = Math.round(floored);
                  return rounded > RISK_SCALE
                    ? `, rounded to ${rounded} and capped at ${RISK_SCALE}.`
                    : `, rounded to ${selectedBreakdown.likelihood}.`;
                })()}
              </dd>
            </div>
          </dl>
          <button
            type="button"
            className="mt-2 min-h-6 text-xs font-medium text-accent underline decoration-accent/30 underline-offset-2"
            onClick={() => {
              setStep(stepIndex("full", "jewels"));
              focusJewel(selectedRisk.jewel.id);
            }}
          >
            Change its impact ratings or exposures
          </button>
          {selectedRisk.gaps.length === 0 ? (
            <p className="mt-4 text-sm text-ok">All controls applicable to this crown jewel are fully in place or justified N/A.</p>
          ) : (
            <ul className="mt-4 space-y-3 text-sm">
              {selectedRisk.gaps.slice(0, 6).map((g) => (
                <li key={g.question.id} className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-3">
                  <span className="pt-0.5 font-mono text-[0.6875rem] text-muted">{g.question.id}</span>
                  <span className="text-ink">
                    {g.question.question} <span className="text-muted">({answerText(g.answer)})</span>
                    {ism?.findings.some((f) => f.question.id === g.question.id) && (
                      <span className="mono-label ml-2 rounded-[4px] bg-sunken px-1.5 py-0.5 text-muted">ISM {ism.label}</span>
                    )}{" "}
                    <button
                      type="button"
                      className="text-xs font-medium text-accent underline decoration-accent/30 underline-offset-2"
                      onClick={() => jumpToQuestionDomain(g.question)}
                    >
                      Edit in Controls
                    </button>
                  </span>
                </li>
              ))}
              {selectedRisk.gaps.length > 6 && (
                <li className="text-xs text-muted">
                  + {selectedRisk.gaps.length - 6} further open gap{selectedRisk.gaps.length - 6 === 1 ? "" : "s"} shown in the PDF report and XLSX workbook.
                </li>
              )}
            </ul>
          )}
        </Card>
      )}

      <FixFirstCard assessment={assessment} onJumpToControl={jumpToControls} />

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <h2 className="mb-4 text-base font-semibold">Posture by domain</h2>
          <ul className="space-y-2.5">
            {domains.map((d) => (
              <li key={`${d.platform}:${d.domain}`} className="text-sm">
                <div className="flex justify-between gap-3"><span className="text-ink">{d.name}</span><span className="font-mono text-xs tabular-nums text-muted">{pct(d.score)}</span></div>
                <div className="mt-1.5 h-1 rounded-full bg-rule"><div className="h-full rounded-full bg-ink-2" style={{ width: pct(d.score ?? 0) }} /></div>
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <h2 className="mb-1 text-base font-semibold">Essential Eight (indicative)</h2>
          <p className="mb-4 text-xs text-muted">Based only on the cloud-platform controls asked here, not a full ASD assessment.</p>
          <table className="w-full text-sm">
            <tbody className="divide-y divide-rule">
              {e8.map((r) => (
                <tr key={r.strategy}>
                  <td className="py-2 pr-3 text-ink">{e8Title(catalogue, r.strategy)}</td>
                  <td className="text-right font-mono text-sm font-medium text-ink">ML{r.level}</td>
                  <td className="w-28 pl-3 text-right font-mono text-[0.6875rem] text-muted">of ML{r.ceiling} asked</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>

      <IsmBaselineCard />
      <EssentialsCard />
      <SocCard />
      <AiRegisterCard />

      <CompareCard
        current={assessment}
        onJumpToControl={jumpToControls}
      />
    </>
  );
}

/** The optional SOC maturity result, reported separately from crown-jewel risk. */
function SocCard() {
  const soc = useStore((s) => s.assessment.soc);
  const setStep = useStore((s) => s.setStep);
  const module = catalogue.soc;
  if (!soc || !module) return null;
  const wb = soc.workbook;
  const digits = wb ? 2 : 1;
  const r = socMaturity(module.model, module.questions, soc);
  const outOfScope = r.domains.reduce((n, d) => n + d.aspects.filter((a) => !a.inScope).length, 0);
  return (
    <Card className="mt-4" data-testid="soc-card">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold">{wb ? "SOC maturity assessment" : "SOC maturity (indicative)"}</h2>
        <button type="button" className="text-sm font-medium text-accent underline underline-offset-2" onClick={() => setStep(stepIndex("full", "soc"))}>
          {wb ? "View SOC workbook" : "Edit SOC answers"}
        </button>
      </div>
      <p className="mt-1 text-xs text-muted">
        {wb
          ? `Imported from ${wb.fileName}${wb.version ? ` (SOC-CMM v${wb.version})` : ""}${outOfScope ? `, ${outOfScope} aspect${outOfScope === 1 ? "" : "s"} left out of scoring` : ""}. Reported separately; it doesn't change the risk ratings.`
          : `${r.answered} of ${r.total} answered${r.unknown ? `, ${r.unknown} unknown (scored 0)` : ""}${outOfScope ? `, ${outOfScope} aspect${outOfScope === 1 ? "" : "s"} left out of scoring` : ""}. Reported separately; it doesn't change the risk ratings.`}
      </p>
      <ul className="mt-4 grid gap-x-6 gap-y-2.5 sm:grid-cols-2 lg:grid-cols-5">
        {r.domains.map((d) => (
          <li key={d.id} className="text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="text-ink">{d.name}</span>
              <span className="whitespace-nowrap font-mono text-xs tabular-nums text-muted">{d.maturity === null ? "not assessed" : `${d.maturity.toFixed(digits)} of 5`}</span>
            </div>
            <div
              className="relative mt-1.5 h-1 rounded-full bg-rule"
              role="img"
              aria-label={d.maturity === null ? `${d.name}: not assessed` : `${d.name}: maturity ${d.maturity.toFixed(digits)} of 5, target ${d.target.maturity.toFixed(digits)}`}
            >
              <div className="h-full rounded-full bg-ink-2" style={{ width: `${((d.maturity ?? 0) / 5) * 100}%` }} />
              <div className="absolute -top-0.5 h-2 w-px bg-accent" style={{ left: `${(d.target.maturity / 5) * 100}%` }} />
            </div>
            <div className="mt-1 text-xs text-muted">
              {d.maturity !== null && `${levelFor(module.model.scales.maturity, d.maturity).name} · `}target {d.target.maturity.toFixed(digits)}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** The optional AI use-case register: readiness per use case, reported apart from crown-jewel risk. */
function AiRegisterCard() {
  const assessment = useStore((s) => s.assessment);
  const setStep = useStore((s) => s.setStep);
  if (!assessment.aiRegister || !catalogue.aiRegister) return null;
  const summary = aiRegisterSummary(catalogue, assessment, assessAll(catalogue, assessment));
  return (
    <Card className="mt-4" data-testid="ai-card">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold">AI use-case register</h2>
        <button type="button" className="text-sm font-medium text-accent underline underline-offset-2" onClick={() => setStep(stepIndex("full", "ai-register"))}>
          Edit AI register
        </button>
      </div>
      <p className="mt-1 text-xs text-muted">
        {summary.entries.length} use case{summary.entries.length === 1 ? "" : "s"}, {summary.inScope} in scope of the policy, {summary.openGaps} open readiness gap
        {summary.openGaps === 1 ? "" : "s"} ({summary.criticalGaps} critical), {summary.missingFields} register field{summary.missingFields === 1 ? "" : "s"} missing.
        Readiness doesn&apos;t change the risk ratings; exposures you tick on linked crown jewels do.
      </p>
      {summary.entries.length > 0 && (
        <ul className="mt-4 space-y-3">
          {summary.entries.map((r) => (
            <li key={r.entry.id} className="text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="flex items-center gap-2 text-ink">
                  {r.entry.example && <ExampleBadge />}
                  {r.entry.name || "Unnamed use case"}
                </span>
                <span className="whitespace-nowrap font-mono text-xs tabular-nums text-muted">
                  {pct(r.score)} ready · {r.gaps.length} gap{r.gaps.length === 1 ? "" : "s"}
                </span>
              </div>
              <div className="mt-1.5 h-1 rounded-full bg-rule" role="img" aria-label={`${r.entry.name}: readiness ${pct(r.score)}`}>
                <div className="h-full rounded-full bg-ink-2" style={{ width: pct(r.score ?? 0) }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** The standalone SOC maturity flow's review step: scores, domains against targets, NIST CSF alignment and top priorities. */
function SocReview() {
  const assessment = useStore((s) => s.assessment);
  const setStep = useStore((s) => s.setStep);
  const module = catalogue.soc;
  if (!module) return <StepHeader title="Review your SOC maturity">This build doesn&apos;t include the SOC maturity content.</StepHeader>;
  const soc = assessment.soc ?? { answers: {}, outOfScope: [] };
  const wb = soc.workbook;
  const digits = wb ? 2 : 1;
  const fmt = (n: number | null) => (n === null ? "–" : n.toFixed(digits));
  const r = socMaturity(module.model, module.questions, soc);
  const assessed = r.domains.filter((d) => d.maturity !== null);
  const onTarget = assessed.filter((d) => d.maturity! >= d.target.maturity).length;
  const outOfScope = r.domains.reduce((n, d) => n + d.aspects.filter((a) => !a.inScope).length, 0);
  const capDomains = r.domains.filter((d) => d.capability !== null);
  const overallCap = capDomains.length
    ? Math.round((capDomains.reduce((a, d) => a + d.capability!, 0) / capDomains.length) * 100) / 100
    : null;

  return (
    <>
      <StepHeader title="Review your SOC maturity">
        {wb ? (
          <>
            Imported from <span className="font-mono text-xs">{wb.fileName}</span>
            {wb.version ? ` (SOC-CMM® v${wb.version})` : ""}. Review the executive summary below, then add your logo
            and branding on the next step to generate executive PDF and Word (.docx) reports.
          </>
        ) : (
          <>
            Indicative maturity across the five domains of the SOC-CMM® v2.4 model against your targets. Change any
            answer on the SOC maturity step and this page updates.
          </>
        )}
      </StepHeader>

      <div className="grid overflow-hidden rounded-[var(--radius-card)] bg-graphite text-on-graphite sm:grid-cols-3" data-testid="soc-review-summary">
        <Stat label={wb ? "Overall maturity" : "Indicative overall"} value={r.overall === null ? "–" : `${fmt(r.overall)} / 5`} hint={`Mean of assessed domains · target ${fmt(r.overallTarget)}`} />
        <Stat label="Domains at target" value={`${onTarget} of ${assessed.length}`} hint={outOfScope ? `${outOfScope} aspect${outOfScope === 1 ? "" : "s"} left out of scoring` : "against each domain's maturity target"} />
        {wb ? (
          <Stat label="Overall capability" value={overallCap === null ? "–" : `${fmt(overallCap)} / 3`} hint={`${r.priorities.length} maturity gap${r.priorities.length === 1 ? "" : "s"} · ${r.capabilityGaps.length} capability gap${r.capabilityGaps.length === 1 ? "" : "s"}`} />
        ) : (
          <Stat label="Questions answered" value={`${r.answered} of ${r.total}`} hint={r.unknown ? `${r.unknown} unknown (scored 0)` : "none marked unknown"} />
        )}
      </div>

      <Card className="mt-4" data-testid="soc-review-domains">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold">Maturity by domain</h2>
          <button type="button" className="text-sm font-medium text-accent underline underline-offset-2" onClick={() => setStep(stepIndex("soc", "soc"))}>
            {wb ? "Manage imported workbook" : "Edit SOC answers"}
          </button>
        </div>
        <ul className="mt-4 grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-5">
          {r.domains.map((d) => (
            <li key={d.id} className="text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="text-ink">{d.name}</span>
                <span className="whitespace-nowrap font-mono text-xs tabular-nums text-muted">
                  {d.maturity === null ? "not assessed" : `${fmt(d.maturity)} of 5`}
                </span>
              </div>
              <div
                className="relative mt-1.5 h-1 rounded-full bg-rule"
                role="img"
                aria-label={d.maturity === null ? `${d.name}: not assessed` : `${d.name}: maturity ${fmt(d.maturity)} of 5, target ${fmt(d.target.maturity)}`}
              >
                <div className="h-full rounded-full bg-ink-2" style={{ width: `${((d.maturity ?? 0) / 5) * 100}%` }} />
                <div className="absolute -top-0.5 h-2 w-px bg-accent" style={{ left: `${(d.target.maturity / 5) * 100}%` }} />
              </div>
              <div className="mt-1 text-xs text-muted">
                {d.maturity !== null && `${levelFor(module.model.scales.maturity, d.maturity).name} · `}target {fmt(d.target.maturity)}
              </div>
            </li>
          ))}
        </ul>
      </Card>

      {wb?.nistCsf && wb.nistCsf.functions.length > 0 && (
        <Card className="mt-4" data-testid="soc-review-csf">
          <h2 className="mb-3 text-base font-semibold">{wb.nistCsf.version} alignment</h2>
          <ul className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-6">
            {wb.nistCsf.functions.map((fn) => (
              <li key={fn.name} className="text-sm">
                <div className="font-medium text-ink">{fn.name}</div>
                <div className="mt-0.5 font-mono text-xs tabular-nums text-muted">
                  Mat {fn.maturity === null ? "N/A" : `${fmt(fn.maturity)}/5`} · Cap {fn.capability === null ? "N/A" : `${fmt(fn.capability)}/3`}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <SocGaps testId="soc-review-priorities" title="Top priorities to reach target" gaps={r.priorities} fmt={fmt} />
      <SocGaps testId="soc-review-capability" title="Capability below target" gaps={r.capabilityGaps} fmt={fmt} />

      <CompareCard current={assessment} />
    </>
  );
}

const GAPS_SHOWN = 6;

/** Aspects below target, largest gap first, each with what reaching the target looks like. */
function SocGaps({ testId, title, gaps, fmt }: { testId: string; title: string; gaps: SocResult["priorities"]; fmt: (n: number | null) => string }) {
  if (gaps.length === 0) return null;
  const more = gaps.length - GAPS_SHOWN;
  return (
    <Card className="mt-4" data-testid={testId}>
      <h2 className="mb-3 text-base font-semibold">{title}</h2>
      <ul className="space-y-3 text-sm">
        {gaps.slice(0, GAPS_SHOWN).map((p) => (
          <li key={p.aspect.id} className="grid grid-cols-[minmax(0,12rem)_minmax(0,1fr)] gap-3 max-sm:grid-cols-1">
            <div>
              <div className="font-medium text-ink">{p.aspect.name}</div>
              <div className="font-mono text-[0.6875rem] text-muted">
                {p.domain} · {p.rating === "unknown" ? "Unknown" : fmt(p.score)}, target {fmt(p.target)}
              </div>
            </div>
            <div className="text-ink-2">
              {p.rating === "unknown" && <span className="font-medium text-ink">{FIND_OUT_FIRST} </span>}
              {p.aim ? (
                <>
                  <span className="font-medium text-ink">Aim for {p.aim.level} {p.aim.name}: </span>
                  {p.aim.description}
                </>
              ) : (
                "Below target"
              )}
            </div>
          </li>
        ))}
      </ul>
      {more > 0 && <p className="mt-3 text-xs text-muted">+ {more} more in the reports.</p>}
    </Card>
  );
}

/** The standalone AI register's review step: the register's summary tiles and its open gaps, nothing about crown jewels. */
function AiRegisterReview() {
  const assessment = useStore((s) => s.assessment);
  const setStep = useStore((s) => s.setStep);
  const module = catalogue.aiRegister;
  const summary = module ? aiRegisterSummary(catalogue, assessment) : undefined;
  return (
    <>
      <StepHeader title="Review your register">
        Everything you&apos;ve recorded so far, and what&apos;s left to fill in. Readiness is an indicative self-check
        against the policy, not a DTA assessment. Change anything on the AI register step and this page updates.
      </StepHeader>

      {summary && (
        <>
          <div className="grid overflow-hidden rounded-[var(--radius-card)] border border-rule bg-surface sm:grid-cols-4" data-testid="ai-review-summary">
            <Tile label="Use cases" value={String(summary.entries.length)} hint={summary.undetermined ? `${summary.undetermined} not yet checked for scope` : "all checked for scope"} />
            <Tile label="In scope of the policy" value={String(summary.inScope)} hint={`${summary.highRisk} with a high inherent risk`} />
            <Tile label="Open readiness gaps" value={String(summary.openGaps)} hint={`${summary.criticalGaps} critical`} />
            <Tile label="Register fields missing" value={String(summary.missingFields)} hint="across all use cases" />
          </div>

          <Card className="mt-4" data-testid="ai-review-gaps">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-base font-semibold">Open gaps</h2>
              <button type="button" className="text-sm font-medium text-accent underline underline-offset-2" onClick={() => setStep(stepIndex("ai-register", "ai-register"))}>
                Edit the register
              </button>
            </div>
            {summary.entries.length === 0 && <p className="mt-3 text-sm text-muted">No use cases recorded yet.</p>}
            <ul className="mt-4 space-y-5">
              {summary.entries.map((r) =>
                r.gaps.length === 0 && r.missing.length === 0 ? null : (
                  <li key={r.entry.id} className="text-sm">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      {r.entry.example && <ExampleBadge />}
                      <span className="font-medium text-ink">{r.entry.name || "Unnamed use case"}</span>
                      <span className="font-mono text-xs tabular-nums text-muted">
                        {r.gaps.length} open {r.gaps.length === 1 ? "gap" : "gaps"}
                        {r.missing.length ? ` · ${r.missing.length} register field${r.missing.length === 1 ? "" : "s"} missing` : ""}
                      </span>
                    </div>
                    {r.gaps.length > 0 && (
                      <ul className="mt-2 space-y-1.5">
                        {r.gaps.map((g) => (
                          <li key={g.question.id} className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-3">
                            <span className="pt-0.5 font-mono text-[0.6875rem] text-muted">{g.question.id}</span>
                            <span className="text-ink">
                              {g.question.question} <span className="text-muted">({answerText(g.answer)})</span>
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {r.missing.length > 0 && (
                      <p className="mt-2 text-ink-2">Register fields still to fill in: {r.missing.map((f) => aiFieldLabels[f]).join(" · ")}.</p>
                    )}
                  </li>
                ),
              )}
              {summary.entries.every((r) => r.gaps.length === 0 && r.missing.length === 0) && summary.entries.length > 0 && (
                <li className="text-sm text-ink-2">Nothing open: every readiness question is answered and every register field is filled in.</li>
              )}
            </ul>
          </Card>
        </>
      )}

      <CompareCard current={assessment} />
    </>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="border-graphite-2 p-5 not-first:border-t sm:not-first:border-t-0 sm:not-first:border-l">
      <div className="mono-label text-on-graphite-2">{label}</div>
      <div className="mt-2 font-display text-[2.25rem] font-semibold leading-none tracking-[-0.03em] tabular-nums text-on-graphite">{value}</div>
      {hint && <div className="mt-2 text-xs text-on-graphite-2">{hint}</div>}
    </div>
  );
}

function ScoringMethod() {
  const weights = Object.entries(severities)
    .map(([s, w]) => `${s} ${w}`)
    .join(", ");
  const ranges = bands
    .map((b, i) => `${bandFloors[b]}–${i + 1 < bands.length ? bandFloors[bands[i + 1]] - 1 : RISK_SCALE * RISK_SCALE} ${b}`)
    .join(", ");
  return (
    <details className="mt-4 rounded-[var(--radius-card)] border border-rule bg-surface px-5 py-3 text-sm" data-testid="scoring-method">
      <summary className="text-ink-2 transition-colors [@media(hover:hover)]:hover:text-ink">How risk scores are calculated</summary>
      <dl className="mt-3 max-w-[72ch] space-y-2 text-xs leading-relaxed text-ink-2">
        <div>
          <dt className="font-medium text-ink">Control answers and weights</dt>
          <dd>{answerCredit()}. Severity weights: {weights}. Unjustified N/A answers count as unanswered gaps.</dd>
        </div>
        <div>
          <dt className="font-medium text-ink">Impact (1 to {RISK_SCALE})</dt>
          <dd>Highest of confidentiality, integrity and availability, plus 1 when regulatory/contractual obligations apply or classification is Highly confidential (capped at {RISK_SCALE}).</dd>
        </div>
        <div>
          <dt className="font-medium text-ink">Likelihood (1 to {RISK_SCALE})</dt>
          <dd>
            1 + {likelihoodRule.gapWeight} × the severity-weighted gap ratio for controls on that crown jewel&apos;s own platform, plus {likelihoodRule.perExposure} for each recorded exposure. Any open critical control floors likelihood at {likelihoodRule.criticalFloor}; the result is rounded to the nearest whole number and capped at {RISK_SCALE}.
          </dd>
        </div>
        <div>
          <dt className="font-medium text-ink">Risk score and bands (Impact × Likelihood)</dt>
          <dd>{ranges}.</dd>
        </div>
      </dl>
    </details>
  );
}

function Heatmap({
  risks,
  selectedJewelId,
  onSelectJewel,
}: {
  risks: JewelRisk[];
  selectedJewelId?: string;
  onSelectJewel: (id: string) => void;
}) {
  return (
    <div role="group" aria-label={`Risk heatmap (${RISK_SCALE} by ${RISK_SCALE}, impact by likelihood)`}>
      <div className="inline-grid gap-1 font-mono text-[0.6875rem]" style={{ gridTemplateColumns: `auto repeat(${RISK_SCALE}, 2.5rem)` }}>
        {[...riskSteps].reverse().map((impact) => (
          <div key={impact} className="contents">
            <div className="pr-1.5 text-right leading-[2.5rem] text-muted" aria-hidden>{impact}</div>
            {riskSteps.map((likelihood) => {
              const here = risks.filter((r) => r.impact === impact && r.likelihood === likelihood);
              const band = bandOf(impact * likelihood);
              const cellStyle = `grid h-10 place-items-center rounded-[4px] text-sm font-medium ${bandClasses[band]}`;
              if (!here.length) {
                return <div key={likelihood} aria-hidden className={cellStyle} />;
              }
              const containsSelected = here.some((r) => r.jewel.id === selectedJewelId);
              const names = here.map((r) => r.jewel.name).join(", ");
              return (
                <button
                  key={likelihood}
                  type="button"
                  aria-pressed={containsSelected}
                  aria-label={`Impact ${impact}, likelihood ${likelihood}, ${band} risk: ${here.length} crown ${here.length === 1 ? "jewel" : "jewels"} (${names}). Select to inspect.`}
                  onClick={() => {
                    const idx = here.findIndex((r) => r.jewel.id === selectedJewelId);
                    onSelectJewel(here[(idx + 1) % here.length].jewel.id);
                  }}
                  className={`${cellStyle} cursor-pointer transition-colors ${containsSelected ? "ring-2 ring-ink ring-offset-1 ring-offset-surface" : ""}`}
                >
                  {here.length}
                </button>
              );
            })}
          </div>
        ))}
        <div />
        {riskSteps.map((l) => <div key={l} className="pt-1 text-center text-muted" aria-hidden>{l}</div>)}
        <div />
        <div className="pt-1 text-center text-muted" style={{ gridColumn: `span ${RISK_SCALE}` }}>Likelihood → · rows: impact</div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2 text-[0.6875rem] lg:max-w-[15rem]" aria-label="Risk band legend">
        {bands.map((band, i) => (
          <span key={band} className={`mono-label rounded-[4px] px-1.5 py-0.5 ${bandClasses[band]}`}>
            {band} {bandFloors[band]}–{i + 1 < bands.length ? bandFloors[bands[i + 1]] - 1 : RISK_SCALE * RISK_SCALE}
          </span>
        ))}
      </div>
    </div>
  );
}
