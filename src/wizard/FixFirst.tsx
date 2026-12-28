import { lazy, Suspense, useRef, useState } from "react";
import { catalogue } from "../content/catalogue";
import { questionPlatform, riskScore, type JewelRisk } from "../engine/risk";
import { assessmentRoadmap, effortLabels, fixScopes, isOverdue, planText, projectFixes, topActions, type FixScopeId, type RoadmapItem } from "../engine/roadmap";
import { pct } from "../engine/percent";
import { answerText } from "../format/vocab";
import type { Assessment } from "../format/schema";
import { firstSentence } from "../report/text";
import type { PlanChoice } from "./PlanPanel";
import { useStore } from "./store";
import { useToday } from "./useNow";
import { BandBadge, Card, Field, inputClass, SeverityBadge } from "./ui";

const PlanPanel = lazy(() => import("./PlanPanel"));

const scopeLabels: Record<FixScopeId, string> = {
  top: "The actions listed above",
  "30": "The roadmap's first 30 days",
  "60": "The roadmap's first 60 days",
  all: "Every open action",
};

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const protectsText = (item: RoadmapItem) =>
  item.jewels.length === 0 ? "Platform-wide" : `Protects ${plural(item.jewels.length, "crown jewel")}`;

/** The outcome when scores drop but no crown jewel leaves the high and extreme bands. */
function loweredText(lowered: number, stillHigh: number, total: number): string {
  const who = lowered < total ? `${lowered} of ${total} crown jewels` : total === 1 ? "Your crown jewel" : `All ${total} crown jewels`;
  if (stillHigh === 0) return `${who} would score lower.`;
  if (lowered === total && stillHigh === total) return `${who} would score lower but still be rated high or extreme.`;
  return `${who} would score lower, but ${stillHigh === total ? `all ${total}` : stillHigh} would still be rated high or extreme.`;
}

function Rating({ risk }: { risk: JewelRisk }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 sm:flex-nowrap">
      <BandBadge band={risk.band} /> <span className="font-mono text-xs text-muted">{riskScore(risk.score)}</span>
    </span>
  );
}

/** The first actions on the roadmap, and what the scores would be once a chosen part of it is done. */
export function FixFirstCard({
  assessment,
  onJumpToControl,
}: {
  assessment: Assessment;
  onJumpToControl: (platform: string, domain: string, questionId: string) => void;
}) {
  const [scopeId, setScopeId] = useState<FixScopeId>("top");
  const [planning, setPlanning] = useState(false);
  const [planChoice, setPlanChoice] = useState<PlanChoice>({ view: "all" });
  const planner = useRef<HTMLDetailsElement>(null);
  const session = useStore((s) => s.session);
  const now = useToday();
  const roadmap = assessmentRoadmap(catalogue, assessment);
  const options = fixScopes(roadmap);
  const scope = options.find((s) => s.id === scopeId) ?? options[0];
  if (!scope) return null;
  const projection = projectFixes(catalogue, assessment, scope.items.map((i) => i.question.id));
  if (projection.jewels.length === 0) return null;

  const platformOf = questionPlatform(catalogue, assessment.platforms);
  const top = topActions(roadmap);
  const unanswered = roadmap.filter((i) => i.answer === undefined).length;
  const more = roadmap.length - top.length;
  const { posture, highRisks, jewels } = projection;
  const lowered = jewels.filter((j) => j.after.score < j.before.score);
  const planned = roadmap.filter((i) => i.owner && i.due).length;
  const overdue = roadmap.filter((i) => isOverdue(i.due, now)).map((i) => i.question.id);

  return (
    <Card className="mt-4" data-testid="fix-first">
      <h2 className="text-base font-semibold">What to fix first</h2>
      <p className="mt-1 max-w-[68ch] text-xs leading-relaxed text-muted">
        Critical gaps come first, then the rest by how much risk they remove for the effort involved, in the same order
        as the report&apos;s roadmap.{" "}
        {planned > 0
          ? `${planned} of ${plural(roadmap.length, "open action")} ${planned === 1 ? "has" : "have"} an owner and a due date.`
          : "Give each action an owner and a due date below."}
        {overdue.length > 0 && (
          <span className="font-medium text-danger">
            {" "}
            {plural(overdue.length, "action")} {overdue.length === 1 ? "is" : "are"} overdue: {overdue.slice(0, 3).join(", ")}
            {overdue.length > 3 && ` and ${overdue.length - 3} more`}.
          </span>
        )}
      </p>
      {overdue.length > 0 && (
        <button
          type="button"
          className="mt-1 min-h-6 text-xs font-medium text-accent underline decoration-accent/30 underline-offset-2"
          onClick={() => {
            setPlanChoice({ view: "overdue" });
            setPlanning(true);
            planner.current!.open = true;
            planner.current!.querySelector("summary")!.focus();
            planner.current!.scrollIntoView({ block: "start" });
          }}
        >
          Show overdue actions
        </button>
      )}
      {unanswered > 0 && (
        <p className="mt-2 max-w-[68ch] text-xs leading-relaxed text-muted" data-testid="fix-first-unanswered">
          {plural(unanswered, "unanswered question")} {unanswered === 1 ? "counts as a gap, but isn't" : "count as gaps, but aren't"} listed here until you answer {unanswered === 1 ? "it" : "them"}.
        </p>
      )}
      {/* Safari with VoiceOver drops list semantics once markers are removed, so the role is stated. */}
      <ol role="list" className="mt-4 divide-y divide-rule text-sm">
        {top.map((item, i) => {
          const pid = platformOf(item.question);
          return (
            <li key={item.question.id} className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-2 py-4 first:pt-0">
              <span className="font-mono text-xs leading-5 text-muted">{i + 1}</span>
              <div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-2">
                  <span className="inline-flex items-center gap-1.5">
                    <SeverityBadge severity={item.question.severity} /> severity
                  </span>
                  <span>{effortLabels[item.question.effort]} effort</span>
                  <span>{protectsText(item)}</span>
                  {(item.owner || item.due) && (
                    <span className={`min-w-0 break-words ${isOverdue(item.due, now) ? "font-medium text-danger" : "font-medium text-ink"}`}>{planText(item, now)}</span>
                  )}
                </div>
                <p className="mt-1.5 font-medium text-ink">{firstSentence(item.question.remediation)}</p>
                <p className="mt-1 text-xs leading-relaxed text-muted">
                  <span className="font-mono text-[0.6875rem]">{item.question.id}</span> {item.question.question} ({answerText(item.answer)}){" "}
                  {pid && (
                    <button
                      type="button"
                      aria-label={`Edit in Controls: ${item.question.id}`}
                      className="min-h-6 font-medium text-accent underline decoration-accent/30 underline-offset-2"
                      onClick={() => onJumpToControl(pid, item.question.domain, item.question.id)}
                    >
                      Edit in Controls
                    </button>
                  )}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
      {more > 0 && (
        <p className="border-t border-rule pt-3 text-xs text-muted">
          {top.length > 0 ? `+ ${plural(more, "further action")}` : plural(more, "open action")} in the report&apos;s roadmap and the XLSX workbook.
        </p>
      )}

      <details
        ref={planner}
        className="mt-3 scroll-mt-[var(--header-height)] border-t border-rule pt-2 text-sm"
        data-testid="plan-roadmap"
        onToggle={(e) => {
          if (e.currentTarget.open) setPlanning(true);
        }}
      >
        <summary className="py-1 font-medium text-ink">Assign owners and due dates</summary>
        {planning && (
          <Suspense fallback={<p className="mt-3 text-xs text-muted">Loading the plan…</p>}>
            {/* Keyed so nothing held about one assessment, such as what Undo restores, reaches the next one opened. */}
            <PlanPanel key={session} choice={planChoice} onChoose={setPlanChoice} roadmap={roadmap} onJumpToControl={onJumpToControl} platformOf={platformOf} />
          </Suspense>
        )}
      </details>

      <div className="mt-4 rounded-[var(--radius-control)] border border-rule bg-paper p-4">
        <div className="max-w-md">
          <Field label="Projected risk if you complete" hint="The report's roadmap spreads your open actions over 90 days.">
            <select className={inputClass} value={scope.id} onChange={(e) => setScopeId(e.target.value as FixScopeId)}>
              {options.map((s) => (
                <option key={s.id} value={s.id}>
                  {scopeLabels[s.id]} ({plural(s.items.length, "action")})
                </option>
              ))}
            </select>
          </Field>
        </div>
        <p className="mt-3 text-sm text-ink-2" role="status" data-testid="fix-projection">
          Control posture would go from {pct(posture.before)} to <strong className="font-semibold text-ink">{pct(posture.after)}</strong>.{" "}
          {highRisks.after < highRisks.before ? (
            <>
              Crown jewels rated high or extreme would go from {highRisks.before} to{" "}
              <strong className="font-semibold text-ink">{highRisks.after}</strong> of {jewels.length}.
            </>
          ) : lowered.length > 0 ? (
            loweredText(lowered.length, highRisks.after, jewels.length)
          ) : (
            "No crown jewel would score lower yet."
          )}
        </p>
        {lowered.length > 0 ? (
          <div className="mt-3 overflow-x-auto" role="region" aria-label="Projected crown jewel risk" tabIndex={0}>
            <table className="w-full text-sm">
              <thead className="mono-label text-left text-muted [&_th]:whitespace-nowrap [&_th]:pb-2 [&_th]:pr-3 [&_th]:font-medium">
                <tr><th scope="col">Crown jewel</th><th scope="col">Now</th><th scope="col">Projected</th></tr>
              </thead>
              <tbody className="divide-y divide-rule tabular-nums [&_td]:py-2 [&_td]:pr-3">
                {lowered.map(({ before, after }, i) => (
                  <tr key={`${before.jewel.id}-${i}`}>
                    <th scope="row" className="py-2 pr-3 text-left font-medium text-ink">{before.jewel.name}</th>
                    <td><Rating risk={before} /></td>
                    <td><Rating risk={after} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-2 text-xs leading-relaxed text-muted">
            Likelihood is rounded to a whole number, stays at “possible” or above while a critical control is open and
            includes the exposures you recorded, so a few fixes don&apos;t always move it.
          </p>
        )}
        {lowered.length > 0 && lowered.length < jewels.length && (
          <p className="mt-2 text-xs text-muted">
            {plural(jewels.length - lowered.length, "other crown jewel")} would keep {jewels.length - lowered.length === 1 ? "its" : "their"} current score.
          </p>
        )}
        <p className="mt-3 text-xs leading-relaxed text-muted">
          A projection, not a promise: it assumes each control is fully in place and that nothing else changes, including
          the exposures you recorded.
        </p>
      </div>
    </Card>
  );
}
