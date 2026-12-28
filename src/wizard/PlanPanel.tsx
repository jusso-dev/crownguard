import { useRef, useState, type KeyboardEvent } from "react";
import { catalogue } from "../content/catalogue";
import type { Question } from "../content/schema";
import { isOverdue, phaseDue, phases, type Phase, type RoadmapItem } from "../engine/roadmap";
import { OWNER_MAX } from "../format/schema";
import { dayText } from "../format/vocab";
import { platform } from "../platform";
import { planCalendar } from "../report/planCalendar";
import { firstSentence } from "../report/text";
import { usedOwners } from "./ActionPlan";
import { fileNames } from "./files";
import { useStore } from "./store";
import { useToday } from "./useNow";
import { Button, inputClass, SeverityBadge } from "./ui";

const OWNERS_LIST = "plan-owners";
const columns = "sm:grid sm:grid-cols-[minmax(0,1fr)_12rem_10rem] sm:gap-x-4";

/** Which actions to list: all of them, or the ones a returning user is looking for. */
export type PlanView = "all" | "overdue" | "planned" | "unowned" | `owner:${string}`;

/** One choice of view. A new object each time, so choosing the same view again still counts as choosing. */
export type PlanChoice = { view: PlanView };

const inView = (view: PlanView, i: RoadmapItem, today: Date): boolean =>
  view === "all" ||
  (view === "overdue"
    ? isOverdue(i.due, today)
    : view === "planned"
      ? Boolean(i.owner || i.due)
      : view === "unowned"
        ? !i.owner
        : i.owner === view.slice("owner:".length));

/** Every answered, open action by roadmap phase, with its owner and due date side by side to fill in quickly. */
export default function PlanPanel({
  choice,
  onChoose,
  roadmap,
  platformOf,
  onJumpToControl,
}: {
  choice: PlanChoice;
  onChoose: (choice: PlanChoice) => void;
  roadmap: RoadmapItem[];
  platformOf: (q: Question) => string | undefined;
  onJumpToControl: (platform: string, domain: string, questionId: string) => void;
}) {
  const { view } = choice;
  const assessment = useStore((s) => s.assessment);
  const { actions } = assessment;
  const setAction = useStore((s) => s.setAction);
  const setActions = useStore((s) => s.setActions);
  /** The row being edited, and the choice it was made under: choosing a view, here or on the card, lets go of it. */
  const [active, setActive] = useState<{ id: string; choice: PlanChoice }>();
  const activeId = active?.choice === choice ? active.id : undefined;
  /** Each phase's bulk-filled dates, by question id, with what was there before, so Undo restores exactly that. */
  const [filled, setFilled] = useState<Partial<Record<Phase, Record<string, string | undefined>>>>({});
  const [status, setStatus] = useState("");
  const [calendar, setCalendar] = useState<{ text: string; failed?: boolean }>();
  const panel = useRef<HTMLDivElement>(null);
  const today = useToday();

  // Unanswered controls are left for the Controls step, unless one already has a plan: that must stay editable, as it
  // can be the overdue action the card names. The row being edited stays put even if clearing it empties its plan.
  const plannable = roadmap.filter((i) => i.answer !== undefined || i.owner || i.due || i.question.id === activeId);
  const unanswered = roadmap.length - plannable.length;
  // The row being edited also stays when the change takes it out of the view, such as giving an overdue action a new date.
  const listed = plannable.filter((i) => inView(view, i, today) || i.question.id === activeId);
  const inThe = (v: PlanView) => plannable.filter((i) => inView(v, i, today)).length;
  const owners = usedOwners(actions, activeId);
  // Only people with an open action, and always the one being shown, so the choice never vanishes while in use.
  const everyOwner = [...new Set([...roadmap.flatMap((i) => (i.owner ? [i.owner] : [])), ...(view.startsWith("owner:") ? [view.slice("owner:".length)] : [])])].sort((a, b) => a.localeCompare(b));

  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  const headingId = (phase: Phase) => `plan-phase-${phases.indexOf(phase)}`;
  // The fill and undo buttons come and go, so focus moves to the phase they belong to.
  const focusPhase = (phase: Phase) => document.getElementById(headingId(phase))?.focus();

  const fill = (phase: Phase, ids: string[]) => {
    // Worked out on the click, not the last render, in case the day has just changed.
    const due = phaseDue(phase, new Date());
    const before = Object.fromEntries(ids.map((id) => [id, actions?.[id]?.due]));
    focusPhase(phase);
    setActions(Object.fromEntries(ids.map((id) => [id, { due }])));
    setFilled((f) => ({ ...f, [phase]: { ...f[phase], ...before } }));
    setStatus(`Set ${plural(ids.length, "due date")} to ${dayText(due)}.`);
  };
  const undo = (phase: Phase, before: Record<string, string | undefined>) => {
    focusPhase(phase);
    setActions(Object.fromEntries(Object.entries(before).map(([id, due]) => [id, { due }])));
    setFilled((f) => ({ ...f, [phase]: undefined }));
    setStatus(`Undid ${plural(Object.keys(before).length, "filled due date")}.`);
  };
  /** A date set by hand is the user's own from then on, so Undo no longer covers it. */
  const setDue = (id: string, phase: Phase, due: string | undefined) => {
    setAction(id, { due });
    setFilled((f) => {
      const { [id]: _own, ...rest } = f[phase] ?? {};
      void _own;
      return { ...f, [phase]: Object.keys(rest).length ? rest : undefined };
    });
  };

  const dated = roadmap.filter((i) => i.due).length;
  const downloadCalendar = async () => {
    setCalendar(undefined);
    try {
      const now = new Date();
      const { ics, events } = planCalendar(catalogue, assessment, now);
      const filename = fileNames.dueDates(assessment.org.name, now);
      const result = await platform.saveAs(filename, ics, "text/calendar;charset=utf-8");
      if (result === "saved" || result === "downloaded") setCalendar({ text: `Saved ${plural(events, "due date")} as ${filename}. Import the file into your calendar.` });
    } catch (e) {
      setCalendar({ text: `Couldn't save the calendar file: ${e instanceof Error ? e.message : String(e)}`, failed: true });
    }
  };

  /** Enter moves down the owner column and Shift+Enter back up, as in a spreadsheet. */
  const moveBetweenOwners = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    const all = [...(panel.current?.querySelectorAll<HTMLInputElement>("input[data-plan-owner]") ?? [])];
    const next = all[all.indexOf(e.currentTarget) + (e.shiftKey ? -1 : 1)];
    // Wait a moment so a name picked from the suggestions with Enter is accepted first.
    setTimeout(() => next?.focus());
  };

  return (
    <div ref={panel} className="mt-2">
      <p className="max-w-[68ch] text-xs leading-relaxed text-muted">
        Owners and due dates appear in the report and the XLSX workbook, and never change a score. Choose Save file to add
        them to your file. Press Enter in an owner field to move to the next one, or Shift+Enter to go back.
        {unanswered > 0 && ` ${unanswered} unanswered control${unanswered === 1 ? " isn't" : "s aren't"} listed: answer ${unanswered === 1 ? "it" : "them"} first.`}
      </p>
      <p className="sr-only" role="status">{status}</p>
      <div className="mt-3 flex max-w-sm flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <label htmlFor="plan-view" className="font-medium text-ink">
          Show
        </label>
        <select
          id="plan-view"
          className={`${inputClass} min-w-52 flex-1`}
          value={view}
          onChange={(e) => onChoose({ view: e.target.value as PlanView })}
        >
          <option value="all">All actions ({plannable.length})</option>
          <option value="overdue">Overdue ({inThe("overdue")})</option>
          <option value="planned">With an owner or due date ({inThe("planned")})</option>
          <option value="unowned">Without an owner ({inThe("unowned")})</option>
          {everyOwner.length > 0 && (
            <optgroup label="One owner's actions">
              {everyOwner.map((o) => (
                <option key={o} value={`owner:${o}`}>
                  {o} ({inThe(`owner:${o}`)})
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </div>
      {listed.length === 0 && <p className="mt-4 text-sm text-ink-2">{view === "overdue" ? "Nothing is overdue." : "No actions match."}</p>}
      {dated > 0 && (
        <div className="mt-3">
          <Button variant="secondary" className="text-left whitespace-normal!" onClick={() => void downloadCalendar()}>
            Download {plural(dated, "due date")} for your calendar (.ics)
          </Button>
          <p className="mt-1.5 max-w-[68ch] text-xs leading-relaxed text-muted">
            Each entry describes a gap that is still open, so check who can see the calendar first. Titles show only the
            control ID. It&apos;s a copy, so download it again after changing dates.
          </p>
          {calendar && (
            <p role={calendar.failed ? "alert" : "status"} className={`mt-1.5 text-xs ${calendar.failed ? "text-danger" : "text-ok"}`}>
              {calendar.text}
            </p>
          )}
        </div>
      )}
      {phases.map((phase) => {
        const items = listed.filter((i) => i.phase === phase);
        if (!items.length) return null;
        const undated = items.filter((i) => !i.due).length;
        const fillable = items.filter((i) => !i.due && i.answer !== undefined).map((i) => i.question.id);
        const unowned = items.filter((i) => !i.owner).length;
        const todo = [
          unowned > 0 && `${unowned} ${unowned === 1 ? "needs" : "need"} an owner`,
          undated > 0 && `${undated} ${undated === 1 ? "needs" : "need"} a due date`,
        ].filter(Boolean);
        const before = filled[phase];
        return (
          <section key={phase} className="mt-5" aria-label={`Actions for ${phase}`}>
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <h3 id={headingId(phase)} tabIndex={-1} className="font-sans text-sm font-semibold tracking-normal text-ink">
                {phase}{" "}
                <span className="ml-1 text-xs font-normal tabular-nums text-muted">
                  {plural(items.length, "action")}: {todo.length ? todo.join(", ") : "all planned"}
                </span>
              </h3>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                {fillable.length > 0 && (
                  <Button
                    variant="secondary"
                    className="text-left whitespace-normal!"
                    onClick={() => fill(phase, fillable)}
                  >
                    Set {plural(fillable.length, "missing due date")} to {dayText(phaseDue(phase, today))}
                  </Button>
                )}
                {before && (
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-2">
                    {plural(Object.keys(before).length, "due date")} filled in
                    <Button variant="secondary" aria-label={`Undo filled due dates for ${phase}`} onClick={() => undo(phase, before)}>Undo</Button>
                  </span>
                )}
              </div>
            </div>
            <div aria-hidden className={`mono-label mt-3 hidden border-b border-rule pb-2 text-muted ${columns}`}>
              <span>Action</span>
              <span>Owner</span>
              <span>Due date</span>
            </div>
            <ul role="list" className="divide-y divide-rule">
              {items.map((item) => {
                const id = item.question.id;
                const pid = platformOf(item.question);
                const plan = actions && Object.hasOwn(actions, id) ? actions[id] : undefined;
                const overdue = isOverdue(item.due, today);
                return (
                  <li key={id} className={`py-3 ${columns}`} onFocus={() => setActive({ id, choice })}>
                    <div className="min-w-0">
                      <p id={`${id}-action`} className="text-sm text-ink">{firstSentence(item.question.remediation)}</p>
                      <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                        <SeverityBadge severity={item.question.severity} />
                        <span className="font-mono text-[0.6875rem]">{id}</span>
                        {item.answer === undefined && <span>Unanswered</span>}
                        {pid && (
                          <button
                            type="button"
                            aria-label={`Edit in Controls: ${id}`}
                            className="min-h-6 font-medium text-accent underline decoration-accent/30 underline-offset-2"
                            onClick={() => onJumpToControl(pid, item.question.domain, id)}
                          >
                            Edit in Controls
                          </button>
                        )}
                      </p>
                    </div>
                    <label className="mt-2 block sm:mt-0">
                      <span className="text-xs text-muted sm:sr-only">Owner</span>
                      <span className="sr-only"> for {id}</span>
                      <input
                        className={inputClass}
                        maxLength={OWNER_MAX}
                        autoComplete="off"
                        list={OWNERS_LIST}
                        data-plan-owner
                        aria-describedby={`${id}-action`}
                        onKeyDown={moveBetweenOwners}
                        value={plan?.owner ?? ""}
                        onChange={(e) => setAction(id, { owner: e.target.value })}
                      />
                    </label>
                    <div className="mt-2 sm:mt-0">
                      <label className="block">
                        <span className="text-xs text-muted sm:sr-only">Due date</span>
                        <span className="sr-only"> for {id}</span>
                        <input
                          className={inputClass}
                          type="date"
                          aria-describedby={overdue ? `${id}-overdue` : undefined}
                          value={plan?.due ?? ""}
                          onChange={(e) => setDue(id, phase, e.target.value || undefined)}
                        />
                      </label>
                      {overdue && <p id={`${id}-overdue`} className="mt-1 text-xs font-medium text-danger">Overdue</p>}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      <datalist id={OWNERS_LIST}>
        {owners.map((o) => (
          <option key={o} value={o} />
        ))}
      </datalist>
    </div>
  );
}
