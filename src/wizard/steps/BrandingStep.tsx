import { useRef, useState } from "react";
import { formatAbn, isValidAbn } from "../../engine/abn";
import { emptyAssessment } from "../../format/empty";
import type { Mode } from "../../format/vocab";
import { readableOn, textOn, tooLightForText } from "../../theme/color";
import { ColorField } from "../ColorField";
import { modeOf } from "../flow";
import { LogoField } from "../LogoField";
import { useStore } from "../store";
import { Button, Card, Field, inputClass, StepHeader, radioKeys, radioTab } from "../ui";

const coverTitles: Record<Mode, string> = {
  full: "Crown-jewel risk assessment",
  "ai-register": "AI use-case register",
  soc: "SOC maturity assessment",
};

// PSPF markings for government, IDCF Data Security Levels for everyone else, and plain labels.
const markings = ["OFFICIAL", "OFFICIAL: Sensitive", "PROTECTED", "DSL-2", "DSL-3", "DSL-3, Confidential", "DSL-4", "Confidential", "Internal use only"];
export function BrandingStep() {
  const { assessment, setBranding } = useStore();
  const b = assessment.branding;
  const [colorReset, setColorReset] = useState(0);
  const [customMarking, setCustomMarking] = useState(() => !markings.includes(b.marking));
  const [seenAssessment, setSeenAssessment] = useState(assessment.createdAt);
  const primaryInput = useRef<HTMLInputElement>(null);
  const customMarkingInput = useRef<HTMLInputElement>(null);

  if (assessment.createdAt !== seenAssessment) {
    setSeenAssessment(assessment.createdAt);
    setCustomMarking(!markings.includes(b.marking));
    setColorReset((n) => n + 1);
  }

  const custom = customMarking || !markings.includes(b.marking);
  const defaults = emptyAssessment().branding;
  const customColours = b.primary !== defaults.primary || b.accent !== defaults.accent;


  return (
    <>
      <StepHeader title="Brand the report">
        Add your logo and we'll pick colours from it. Adjust them if you like; we'll keep text readable. The logo is
        processed in your browser and stored only with this assessment.
      </StepHeader>
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="max-w-xl space-y-5">
          <LogoField testId="logo-input" />
          {b.logoDataUrl && (
            <fieldset>
              <legend className="text-sm font-medium text-ink">Logo background on the cover</legend>
              <p className="mt-0.5 text-xs text-muted">Use a white panel only if the logo is hard to see on the cover colour.</p>
              <div
                className="mt-2 inline-grid grid-cols-2 overflow-hidden rounded-[var(--radius-control)] border border-field bg-field gap-px"
                role="radiogroup"
                aria-label="Logo background on the cover"
                onKeyDown={radioKeys}
              >
                {(["none", "white"] as const).map((v, i) => {
                  const on = (b.logoBackdrop ?? "none") === v;
                  return (
                    <button
                      key={v}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      tabIndex={radioTab(on, i, true)}
                      onClick={() => setBranding({ logoBackdrop: v })}
                      className={`min-h-9 px-4 text-sm transition-colors duration-150 focus-visible:-outline-offset-2 ${on ? "bg-ink font-medium text-paper" : "bg-surface text-ink-2 [@media(hover:hover)]:hover:bg-sunken"}`}
                    >
                      {v === "none" ? "None" : "White panel"}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <ColorField
              label="Primary colour"
              value={b.primary}
              resetKey={colorReset}
              inputRef={primaryInput}
              onChange={(primary) => setBranding({ primary })}
            />
            <ColorField
              label="Accent colour"
              value={b.accent}
              resetKey={colorReset}
              onChange={(accent) => setBranding({ accent })}
            />
          </div>
          {customColours && (
            <div>
              <Button
                variant="ghost"
                className="min-h-8 px-2.5 py-1 text-xs"
                onClick={() => {
                  setBranding({ primary: defaults.primary, accent: defaults.accent });
                  setColorReset((n) => n + 1);
                  // The reset button disappears once colours return to defaults; keep focus on the first colour field.
                  primaryInput.current?.focus();
                }}
              >
                Reset default colours
              </Button>
            </div>
          )}
          {tooLightForText(b.primary) && (
            <p role="status" className="text-sm text-warn">
              The primary colour is light, so headings will use a darker shade ({readableOn(b.primary).toUpperCase()}) to stay readable.
            </p>
          )}
          <Field
            label="Protective marking"
            hint="Printed in the header and footer of every page. OFFICIAL, OFFICIAL: Sensitive and PROTECTED are Australian Government (PSPF) markings. If your organisation uses the IDCF, you can use a Data Security Level instead (DSL-3 or higher suits a report that describes security gaps); applying a DSL label means you are treated as using the IDCF and its code of conduct."
          >
            <select
              className={inputClass}
              value={custom ? "__custom" : b.marking}
              onChange={(e) => {
                if (e.target.value === "__custom") {
                  setCustomMarking(true);
                  setBranding({ marking: "" });
                  requestAnimationFrame(() => customMarkingInput.current?.focus());
                } else {
                  setCustomMarking(false);
                  setBranding({ marking: e.target.value });
                }
              }}
            >
              {markings.map((m) => <option key={m}>{m}</option>)}
              <option value="__custom">Custom…</option>
            </select>
          </Field>
          {custom && (
            <Field label="Custom protective marking" hint="Up to 80 characters. Printed in full in every page header and footer.">
              <input
                ref={customMarkingInput}
                className={inputClass}
                maxLength={80}
                value={b.marking}
                onChange={(e) => setBranding({ marking: e.target.value })}
                placeholder="Marking text"
              />
            </Field>
          )}
          <Field label="Prepared for">
            <input className={inputClass} maxLength={200} value={b.preparedFor} onChange={(e) => setBranding({ preparedFor: e.target.value })} placeholder="e.g. Executive Leadership Team" />
          </Field>
          <Field label="Prepared by">
            <input className={inputClass} maxLength={200} value={b.preparedBy} onChange={(e) => setBranding({ preparedBy: e.target.value })} placeholder="Name, role" />
          </Field>
        </div>

        <figure className="min-w-0 self-start lg:sticky lg:top-24">
          <figcaption className="mono-label mb-2 text-muted">Cover preview</figcaption>
          <Card className="p-0">
          <div className="overflow-hidden rounded-[var(--radius-card)]">
            <div className="h-2" style={{ background: b.accent }} />
            <div className="flex aspect-[1/1.414] flex-col justify-between p-6" style={{ background: b.primary, color: textOn(b.primary) }}>
              <div className="min-w-0">
                <div className="break-words text-[10px] font-semibold tracking-wider">{b.marking}</div>
                {b.logoDataUrl && (
                  <img
                    src={b.logoDataUrl}
                    alt="Logo preview"
                    className={`mt-5 max-h-14 max-w-[75%] object-contain ${b.logoBackdrop === "white" ? "rounded-[4px] bg-surface p-2" : ""}`}
                  />
                )}
              </div>
              <div className="my-4 min-w-0">
                <div className="text-[10px] uppercase tracking-widest opacity-85">{coverTitles[modeOf(assessment)]}</div>
                <div className="mt-1 break-words font-display text-xl font-semibold leading-tight tracking-[-0.02em]">{assessment.org.name || "Your organisation"}</div>
                {assessment.org.abn && isValidAbn(assessment.org.abn) && (
                  <div className="mt-1 font-mono text-[10px] opacity-85">ABN {formatAbn(assessment.org.abn)}</div>
                )}
                <div className="mt-3 h-0.5 w-10" style={{ background: b.accent }} />
              </div>
              <div className="min-w-0 space-y-0.5 text-[10px] leading-snug opacity-85">
                {b.preparedFor && <div className="truncate">Prepared for: {b.preparedFor}</div>}
                {b.preparedBy && <div className="truncate">Prepared by: {b.preparedBy}</div>}
              </div>
            </div>
          </div>
          </Card>
        </figure>
      </div>
    </>
  );
}
