import { useState, type FormEvent } from "react";
import { catalogue } from "../content/catalogue";
import type { Question } from "../content/schema";
import { findQuestions } from "../engine/findQuestions";
import { Field, inputClass } from "./ui";

/** Results listed at once. Past this, another word narrows it faster than scrolling. */
const SHOWN = 8;

const frameworkName = (id: string) => catalogue.frameworks.get(id)?.shortName ?? id;

/** Search every question on the Controls step, whichever section it is in, and go straight to it. */
export function FindQuestion({
  questions,
  sectionOf,
  statusOf,
  onPick,
}: {
  questions: Question[];
  sectionOf: (q: Question) => string;
  /** The answer as the question's own card shows it. */
  statusOf: (q: Question) => string;
  onPick: (q: Question) => void;
}) {
  const [query, setQuery] = useState("");
  const found = findQuestions(questions, query, frameworkName);
  const searched = /[\p{L}\p{N}]/u.test(query);
  const pick = (q: Question) => {
    setQuery("");
    onPick(q);
  };

  return (
    <form
      role="search"
      className="mt-6"
      data-testid="find-question"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (found[0]) pick(found[0]);
      }}
    >
      <div className="max-w-md">
        <Field label="Find a question" hint={`Search all ${questions.length} by words, control ID or framework reference, such as ISM-1508.`}>
          <input className={inputClass} type="search" autoComplete="off" maxLength={100} value={query} onChange={(e) => setQuery(e.target.value)} />
        </Field>
      </div>
      <p role="status" className={searched ? "mt-2 text-xs text-muted" : "sr-only"}>
        {!searched
          ? ""
          : found.length === 0
            ? "No questions match. Try fewer words."
            : `${found.length} question${found.length === 1 ? " matches" : "s match"}${found.length > SHOWN ? `. Showing the first ${SHOWN}: add a word to narrow it down` : ""}.`}
      </p>
      {found.length > 0 && (
        <ul className="mt-2 divide-y divide-rule rounded-[var(--radius-card)] border border-rule bg-surface">
          {found.slice(0, SHOWN).map((q) => (
            <li key={q.id}>
              <button
                type="button"
                className="block w-full px-4 py-2.5 text-left text-sm text-ink transition-colors duration-150 focus-visible:-outline-offset-2 [@media(hover:hover)]:hover:bg-sunken"
                onClick={() => pick(q)}
              >
                {q.question}
                <span className="mt-0.5 block text-xs text-muted">
                  <span className="font-mono text-[0.6875rem]">{q.id}</span> · {sectionOf(q)} · {statusOf(q)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}
