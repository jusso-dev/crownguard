import { licenceNeed } from "../../engine/licence";
import { useRef, useState } from "react";
import { catalogue } from "../../content/catalogue";
import { useEnsurePlatforms } from "../../content/useCatalogue";
import type { Question } from "../../content/schema";
import { e8Title } from "../../engine/maturity";
import { activeQuestions, effectiveAnswers, isGap, isSatisfied, needsReason } from "../../engine/risk";
import { answerLabels, answerText, type Answer } from "../../format/vocab";
import type { Evidence } from "../../format/schema";
import { scanReason } from "../../engine/scanReason";
import { focusQuestion } from "../a11y";
import { FindQuestion } from "../FindQuestion";
import { showFoundApps } from "../FoundApps";
import { useStore } from "../store";
import { stepIndex } from "../flow";
import { Button, focusHeading, Progress, SeverityBadge, StepHeader } from "../ui";
import { AnswerButtons, AnswerState, NaReason, References, ReportNote, refChip } from "../AnswerFields";
import { ScanImport, stamp, statusStyle } from "../ScanImport";
import { ActionPlanFields } from "../ActionPlan";

type QuestionFilter = "all" | "unanswered" | "gaps" | "needs-reason";

export function ControlsStep() {
  const assessment = useStore((s) => s.assessment);
  const ready = useEnsurePlatforms(assessment.platforms);
  const questions = ready ? activeQuestions(catalogue, assessment) : [];
  const groups = assessment.platforms.flatMap((pid) => {
    const bundle = catalogue.platforms.get(pid);
    if (!bundle) return [];
    return bundle.platform.domains
      .map((d) => ({ key: `${pid}:${d.id}`, platform: bundle.platform.name, domain: d, questions: questions.filter((q) => q.domain === d.id && bundle.questions.includes(q)) }))
      .filter((g) => g.questions.length > 0);
  });
  // The open section is saved with the assessment so you come back to where you left off.
  const active = useStore((s) => s.assessment.progress?.section);
  const setActive = useStore((s) => s.setSection);
  const [filter, setFilter] = useState<QuestionFilter>("all");
  const [editingQuestionId, setEditingQuestionId] = useState<string | null>(null);
  const sectionHeading = useRef<HTMLHeadingElement>(null);
  const group = groups.find((g) => g.key === active) ?? groups[0];
  const answers = effectiveAnswers(assessment);
  const answered = questions.filter((q) => answers[q.id]).length;
  const totalMissingReasons = questions.filter((q) => needsReason(assessment, q.id)).length;

  if (!ready) return <StepHeader title="Controls">Loading control questions…</StepHeader>;
  if (!group) return <StepHeader title="Controls">Add at least one crown jewel to see the relevant controls.</StepHeader>;
  const index = groups.indexOf(group);
  const matchesFilter = (q: Question, f: QuestionFilter) => {
    if (f === "unanswered") return !answers[q.id];
    if (f === "gaps") return isGap(answers[q.id]);
    if (f === "needs-reason") return needsReason(assessment, q.id);
    return true;
  };
  // Keep the actively edited question mounted until focus leaves it so answering or typing an N/A reason never unmounts mid-keystroke.
  const visibleQuestions = group.questions.filter((q) => matchesFilter(q, filter) || q.id === editingQuestionId);
  const otherMatchingGroup =
    filter !== "all" && visibleQuestions.length === 0
      ? groups.find((g) => g.key !== group.key && g.questions.some((q) => matchesFilter(q, filter)))
      : undefined;
  const sectionUnanswered = group.questions.filter((q) => !answers[q.id]).length;
  const sectionGaps = group.questions.filter((q) => isGap(answers[q.id])).length;
  const sectionNeedsReason = group.questions.filter((q) => needsReason(assessment, q.id)).length;
  const filterOptions: { id: QuestionFilter; label: string; count: number }[] = [
    { id: "all", label: "All", count: group.questions.length },
    { id: "unanswered", label: "Unanswered", count: sectionUnanswered },
    { id: "gaps", label: "Open gaps", count: sectionGaps },
    ...(totalMissingReasons > 0 || filter === "needs-reason" ? [{ id: "needs-reason" as const, label: "Needs N/A reason", count: sectionNeedsReason }] : []),
  ];

  return (
    <>
      <StepHeader title="How well are they protected?">
        These questions come from Microsoft, Google and AWS security guidance, mapped to CIS Benchmarks, the ASD Essential
        Eight, NIST CSF 2.0 and the IDCF. Only questions relevant to your crown jewels are shown. If you're not sure, answer
        <strong> Unknown</strong>: it counts as a gap, and the report flags it so someone can check.
      </StepHeader>
      <Progress value={questions.length ? answered / questions.length : 0} label={`${answered} of ${questions.length} answered`} />
      <ScanImport />
      <FindQuestion
        questions={questions}
        sectionOf={(q) => groups.find((g) => g.questions.includes(q))?.domain.name ?? ""}
        statusOf={(q) => (needsReason(assessment, q.id) ? "N/A, reason needed" : answerText(assessment.answers[q.id]))}
        onPick={(q) => {
          const target = groups.find((g) => g.questions.includes(q));
          if (!target) return;
          // A filter could be hiding it.
          setEditingQuestionId(null);
          setFilter("all");
          setActive(target.key);
          focusQuestion(q.id);
        }}
      />

      <nav className="mt-8 flex flex-wrap gap-x-1 border-b border-rule" aria-label="Control sections">
        {groups.map((g) => {
          const done = g.questions.filter((q) => answers[q.id]).length;
          const selected = g.key === group.key;
          const complete = done === g.questions.length;
          return (
            <button
              key={g.key}
              type="button"
              aria-current={selected ? "true" : undefined}
              onClick={() => {
                setEditingQuestionId(null);
                setActive(g.key);
              }}
              className={`-mb-px inline-flex items-center gap-2 whitespace-nowrap border-b-2 px-2.5 py-2.5 text-sm transition-colors duration-150 ${
                selected ? "border-accent font-medium text-ink" : "border-transparent text-muted [@media(hover:hover)]:hover:border-rule-2 [@media(hover:hover)]:hover:text-ink"
              }`}
            >
              {g.domain.name}
              <span className={`font-mono text-[0.6875rem] tabular-nums ${complete ? "text-ok" : selected ? "text-accent" : "text-muted"}`}>
                {done}/{g.questions.length}
              </span>
            </button>
          );
        })}
      </nav>

      <section className="mt-8">
        <p className="mono-label text-muted">{group.platform}</p>
        <h2 ref={sectionHeading} tabIndex={-1} className="mt-1.5 text-[1.375rem] font-semibold leading-tight outline-none">
          {group.domain.name}
        </h2>
        <p className="mt-1.5 max-w-[68ch] text-sm text-ink-2">{group.domain.description}</p>
        <div className="mt-4 flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter questions in this section" data-testid="controls-filter">
          {filterOptions.map((opt) => {
            const on = filter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  setEditingQuestionId(null);
                  setFilter(opt.id);
                }}
                className={`min-h-8 rounded-[var(--radius-control)] border px-2.5 py-1 text-xs transition-colors duration-150 ${
                  on
                    ? "border-ink bg-ink font-medium text-paper"
                    : "border-field bg-surface text-ink-2 [@media(hover:hover)]:hover:border-ink/45 [@media(hover:hover)]:hover:text-ink"
                }`}
              >
                {opt.label} <span className={`ml-1 font-mono tabular-nums ${on ? "text-paper/80" : "text-muted"}`}>({opt.count})</span>
              </button>
            );
          })}
        </div>
        {group.domain.appGrants && (
          <p className="mt-3 max-w-[68ch] rounded-[var(--radius-control)] border border-rule bg-surface px-4 py-2.5 text-sm text-ink-2" data-testid="found-apps-link">
            Looking for AI tools people have already connected? The AI register step has a &ldquo;Found apps&rdquo; panel that reads an app consent
            export and lists the AI assistants, note-takers and agents in it.{" "}
            <button
              type="button"
              className="font-medium text-accent underline decoration-accent/30 underline-offset-2"
              onClick={() => {
                showFoundApps();
                useStore.getState().setStep(stepIndex("full", "ai-register"));
              }}
            >
              Find the apps people have connected →
            </button>
          </p>
        )}
        <div className="mt-6 space-y-3">
          {visibleQuestions.length > 0 ? (
            visibleQuestions.map((q) => (
              <QuestionCard
                key={q.id}
                q={q}
                onEditStart={() => setEditingQuestionId(q.id)}
                onEditEnd={() => setEditingQuestionId((cur) => (cur === q.id ? null : cur))}
              />
            ))
          ) : (
            <div className="rounded-[var(--radius-card)] border border-rule bg-surface p-5 text-sm text-ink-2" role="status">
              <p>
                No questions in {group.domain.name} match the &ldquo;{filterOptions.find((o) => o.id === filter)?.label}&rdquo; filter.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {otherMatchingGroup && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setEditingQuestionId(null);
                      setActive(otherMatchingGroup.key);
                      focusHeading(sectionHeading);
                    }}
                  >
                    Go to {otherMatchingGroup.domain.name} →
                  </Button>
                )}
                <Button
                  variant="ghost"
                  onClick={() => {
                    setEditingQuestionId(null);
                    setFilter("all");
                    focusHeading(sectionHeading);
                  }}
                >
                  Show all questions
                </Button>
              </div>
            </div>
          )}
        </div>
        {index < groups.length - 1 && (
          <Button
            variant="secondary"
            className="mt-6"
            onClick={() => {
              setEditingQuestionId(null);
              setActive(groups[index + 1].key);
              window.scrollTo({ top: 0 });
              focusHeading(sectionHeading);
            }}
          >
            Next section: {groups[index + 1].domain.name} →
          </Button>
        )}
      </section>
    </>
  );
}

function QuestionCard({
  q,
  onEditStart,
  onEditEnd,
}: {
  q: Question;
  onEditStart: () => void;
  onEditEnd: () => void;
}) {
  const { assessment, setAnswer, setNote } = useStore();
  const answer = assessment.answers[q.id];
  const missingReason = needsReason(assessment, q.id);
  const evidence = assessment.evidence?.[q.id];
  // Offered once a control is answered and still open. A plan already recorded stays editable while the control counts
  // as a gap for any other reason, such as an N/A with no reason yet.
  const planned = Object.hasOwn(assessment.actions ?? {}, q.id);
  const showPlan = (answer !== undefined && !isSatisfied(answer)) || (planned && (answer === undefined || missingReason));
  const platform = [...catalogue.platforms.values()].find((b) => b.questions.includes(q))!.platform;
  const { names: missing, tierKnown } = licenceNeed(platform, assessment.licence[platform.id], q);

  return (
    <article
      className="rounded-[var(--radius-card)] border border-rule bg-surface p-5 sm:p-6"
      data-question={q.id}
      onFocus={onEditStart}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onEditEnd();
      }}
    >
      <div className="flex items-center gap-2.5">
        <SeverityBadge severity={q.severity} />
        <span className="font-mono text-[0.6875rem] text-muted">{q.id}</span>
        <AnswerState answer={answer} missingReason={missingReason} />
      </div>
      <h3 tabIndex={-1} className="mt-3 font-sans text-base font-medium leading-snug tracking-normal">{q.question}</h3>
      <AnswerButtons label={q.question} answer={answer} onAnswer={(a) => setAnswer(q.id, a)} />
      {evidence && <EvidencePanel questionId={q.id} evidence={evidence} answer={answer} />}
      {answer === "na" && (
        <NaReason
          id={`${q.id}-na-reason`}
          value={assessment.notes[q.id] ?? ""}
          onChange={(note) => setNote(q.id, note)}
          missing={missingReason}
          placeholder="e.g. No on-premises Active Directory; we are cloud-only."
          shownIn="Shown in the report's list of controls marked not applicable."
        />
      )}
      {showPlan && <ActionPlanFields questionId={q.id} />}
      <details className="group mt-4 border-t border-rule pt-3 text-sm">
        <summary className="text-muted transition-colors [@media(hover:hover)]:hover:text-ink">Why this matters and what good looks like</summary>
        <div className="mt-4 max-w-[72ch] space-y-3 leading-relaxed text-ink-2">
          <p>{q.why}</p>
          <p><span className="font-medium text-ink">Yes looks like: </span>{q.yesLooksLike}</p>
          <p><span className="font-medium text-ink">How to fix: </span>{q.remediation}</p>
          {missing.length > 0 && (
            <p className="rounded-[var(--radius-control)] border border-warn/20 bg-warn-soft px-3 py-2 text-warn">Needs {missing.join(", ")}{tierKnown ? ", which your selected licence tier doesn't include." : ". Choose your licence tier on the Environment step to see whether you have it."}</p>
          )}
          <References
            refs={q.refs}
            sources={q.sources}
            extra={q.e8.map((t) => (
              <span key={t.strategy} className={refChip}>
                E8 {e8Title(catalogue, t.strategy)} ML{t.level}
              </span>
            ))}
          />
          {answer !== "na" && <ReportNote questionId={q.id} value={assessment.notes[q.id] ?? ""} onChange={(note) => setNote(q.id, note)} />}
        </div>
      </details>
    </article>
  );
}

function EvidencePanel({ questionId, evidence, answer }: { questionId: string; evidence: Evidence; answer: Answer | undefined }) {
  const reason = scanReason(catalogue.imports.values(), questionId, evidence);
  const tally = Object.entries(
    evidence.checks.reduce<Record<string, number>>((acc, c) => ({ ...acc, [c.status]: (acc[c.status] ?? 0) + 1 }), {}),
  )
    .map(([k, n]) => `${n} ${k}`)
    .join(", ");
  return (
    <details className="mt-3 rounded-[var(--radius-control)] border border-rule bg-paper px-3 py-2 text-sm" data-testid="evidence">
      <summary className="text-ink-2">
        <span className="mono-label mr-2 text-muted">Scan evidence</span>
        {evidence.suggested
          ? answer && answer !== evidence.suggested
            ? `You changed this from the scan's ${answerLabels[evidence.suggested]}`
            : `${evidence.source} suggests ${answerLabels[evidence.suggested]}`
          : `${evidence.source} couldn't decide; check this one yourself`}
        <span className="text-muted">
          {" "}
          · {tally}
          {reason.partOnly && ", covering part of the question"}
        </span>
      </summary>
      <p className="mt-2 text-xs text-muted">
        {evidence.tenant}, scanned {stamp(evidence.scannedAt)}
      </p>
      {reason.lines.map((line) => (
        <p key={line} className="mt-1.5 max-w-prose text-xs text-ink-2">
          {line}
        </p>
      ))}
      <ul className="mt-2 space-y-2">
        {evidence.checks.map((c, i) => (
          <li key={`${c.id}-${i}`} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5">
            <span className={`mono-label self-start rounded-[4px] px-1.5 py-0.5 ${statusStyle[c.status]}`}>{c.status}</span>
            <span className="text-ink">
              {c.setting || c.id} <span className="font-mono text-[0.6875rem] text-muted">{c.id}</span>
            </span>
            {(c.current || c.expected) && (
              <span className="col-start-2 text-xs text-muted">
                {c.current && <>Found: {c.current}</>}
                {c.current && c.expected && " · "}
                {c.expected && <>Expected: {c.expected}</>}
              </span>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}
