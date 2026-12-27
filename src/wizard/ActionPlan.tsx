import { isOverdue, plannedFor } from "../engine/roadmap";
import { OWNER_MAX, type Assessment } from "../format/schema";
import { dayText } from "../format/vocab";
import { useStore } from "./store";
import { Field, inputClass } from "./ui";

/** "Owner: Alex Chen · due 15 January 2027 (overdue)", "Due 15 January 2027", or an empty string when nothing is recorded. */
export function planText({ owner, due }: { owner?: string; due?: string }, asAt: Date): string {
  if (!due) return owner ? `Owner: ${owner}` : "";
  const when = `${dayText(due)}${isOverdue(due, asAt) ? " (overdue)" : ""}`;
  return owner ? `Owner: ${owner} · due ${when}` : `Due ${when}`;
}

/** Owner names already used, other than on `exceptId`, so the same person isn't typed three different ways. */
export const usedOwners = (actions: Assessment["actions"], exceptId?: string): string[] =>
  [...new Set(Object.entries(actions ?? {}).flatMap(([id, a]) => (id !== exceptId && a.owner?.trim() ? [a.owner.trim()] : [])))].sort((a, b) => a.localeCompare(b));

/** Who will close an open control and by when. Planning only: it changes no score. */
export function ActionPlanFields({ questionId }: { questionId: string }) {
  const actions = useStore((s) => s.assessment.actions);
  const setAction = useStore((s) => s.setAction);
  const plan = actions && Object.hasOwn(actions, questionId) ? actions[questionId] : undefined;
  const summary = planText(plannedFor(actions, questionId), new Date());
  const owners = usedOwners(actions, questionId);
  const listId = `${questionId}-owners`;
  return (
    <details className="mt-4 border-t border-rule pt-2 text-sm" data-testid="action-plan">
      <summary className={`py-1 ${summary ? "text-ink" : "text-muted transition-colors [@media(hover:hover)]:hover:text-ink"}`}>
        {summary || "Add an owner and due date (optional)"}
        <span className="sr-only"> for {questionId}</span>
      </summary>
      <div role="group" aria-label={`Owner and due date for ${questionId}`} className="mt-3 grid gap-4 pb-1 sm:grid-cols-2">
        <Field label="Who will fix this" hint="A person or team. Shown in the report's roadmap.">
          <input
            className={inputClass}
            maxLength={OWNER_MAX}
            autoComplete="off"
            list={owners.length ? listId : undefined}
            value={plan?.owner ?? ""}
            onChange={(e) => setAction(questionId, { owner: e.target.value })}
          />
        </Field>
        <Field label="Due date" hint="When it should be in place.">
          <input
            className={`${inputClass} max-w-48`}
            type="date"
            value={plan?.due ?? ""}
            onChange={(e) => setAction(questionId, { due: e.target.value || undefined })}
          />
        </Field>
      </div>
      {owners.length > 0 && (
        <datalist id={listId}>
          {owners.map((o) => (
            <option key={o} value={o} />
          ))}
        </datalist>
      )}
    </details>
  );
}
