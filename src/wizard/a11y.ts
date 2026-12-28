function focusStepHeading() {
  document.getElementById("step-heading")?.focus();
}

/** Announce a step change for screen readers (polite live region). */
function announceStep(step: number, total: number, name: string) {
  const el = document.getElementById("step-announce");
  if (!el) return;
  // Clear first so the same text is re-announced when revisiting a step.
  el.textContent = "";
  requestAnimationFrame(() => {
    el.textContent = `Step ${step} of ${total}, ${name}`;
  });
}

/** After `go`, focus the new heading and announce the step. Shared so Soc/AI internal focus stays separate. */
export function afterStepChange(step: number, total: number, name: string) {
  requestAnimationFrame(() => {
    focusStepHeading();
    announceStep(step + 1, total, name);
  });
}

/** After jumping to the Crown jewels step, bring one crown jewel into view and put focus on its Edit button. */
export function focusJewel(jewelId: string) {
  requestAnimationFrame(() => {
    const edit = document.querySelector<HTMLElement>(`[data-edit-jewel="${CSS.escape(jewelId)}"]`);
    edit?.scrollIntoView({ block: "center" });
    edit?.focus({ preventScroll: true });
  });
}

/** After jumping to the Controls step, bring one control to the top of the page and put focus on its question. */
export function focusQuestion(questionId: string) {
  requestAnimationFrame(() => {
    const card = document.querySelector(`[data-question="${CSS.escape(questionId)}"]`);
    card?.scrollIntoView({ block: "start" });
    card?.querySelector<HTMLElement>("h3")?.focus({ preventScroll: true });
  });
}
