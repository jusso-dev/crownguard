import { useState } from "react";
import { abnDigits, formatAbn, isValidAbn } from "../../engine/abn";
import { regulations, type Regulation } from "../../format/vocab";
import { LogoField } from "../LogoField";
import { requestOpenFile } from "../files";
import { modeOf } from "../flow";
import { useStore } from "../store";
import { Button, CheckboxPill, Field, FieldGroup, inputClass, StepHeader } from "../ui";
import { THIS } from "../where";

const sectors = [
  "Government", "Health", "Education", "Financial services", "Critical infrastructure", "Legal & professional services",
  "Not-for-profit / community", "Retail & hospitality", "Technology", "Manufacturing", "Other",
];
const sizes = ["1–19 staff", "20–199 staff", "200–999 staff", "1,000–4,999 staff", "5,000+ staff"];

export function OrgStep() {
  const { assessment, setOrg } = useStore();
  const org = assessment.org;
  const [nameTouched, setNameTouched] = useState(false);
  const [abnTouched, setAbnTouched] = useState(false);
  const nameError = nameTouched && !org.name.trim();
  // More than 11 digits can't be saved (and isn't an ABN), so it stays here, shown as invalid, and the stored ABN is
  // left as it was: one digit too many never wipes it. The draft belongs to the assessment and ABN it was typed over,
  // so opening another assessment (even one with the same ABN, or none) shows that assessment's ABN, not this draft.
  const [overflow, setOverflow] = useState<{ digits: string; assessment: string; over: string | undefined } | null>(null);
  const abnOverflow = overflow && overflow.assessment === assessment.createdAt && overflow.over === org.abn ? overflow.digits : null;
  const abn = abnOverflow ?? org.abn ?? "";
  const abnError = (abnTouched || abnOverflow !== null) && !!abn && !isValidAbn(abn);
  const changeAbn = (value: string) => {
    const digits = abnDigits(value);
    setOverflow(digits.length > 11 ? { digits, assessment: assessment.createdAt, over: org.abn } : null);
    if (digits.length <= 11) setOrg({ abn: digits });
  };
  const toggle = (r: Regulation, on: boolean) =>
    setOrg({ regulations: on ? [...org.regulations, r] : org.regulations.filter((x) => x !== r) });

  const mode = modeOf(assessment);
  return (
    <>
      <StepHeader title="Your organisation">
        {mode === "soc" ? (
          <>
            Name the organisation for the report cover and optionally add its ABN or logo. Next you&apos;ll rate your
            security operations across the five domains of the SOC-CMM® v2.4 model. Nothing you enter leaves {THIS}.
          </>
        ) : mode === "ai-register" ? (
          <>
            Name the organisation for the register cover and optionally add its ABN or logo. Next you&apos;ll record your
            AI use cases against the DTA&apos;s Standard for accountability. Nothing you enter leaves {THIS}.
          </>
        ) : (
          <>
            Crown jewels are the systems and information whose loss, exposure or corruption would seriously hurt your
            organisation. This assessment helps you name them, check how well your Microsoft, Google or AWS environment protects
            them, and produce a report you can take to leadership. Nothing you enter leaves {THIS}.
          </>
        )}
      </StepHeader>
      <div className="mb-8 flex max-w-3xl flex-wrap items-center gap-x-4 gap-y-2 rounded-[var(--radius-control)] border border-rule bg-surface px-4 py-3 text-sm">
        <span className="text-ink-2">
          Updating an earlier assessment? Open its saved <span className="font-mono text-xs">.crownguard.json</span> file, add your logo or ABN, then regenerate the report.
        </span>
        <Button variant="secondary" className="sm:ml-auto" onClick={() => requestOpenFile()}>
          Open saved file
        </Button>
      </div>
      <div className="grid max-w-3xl gap-5 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label htmlFor="org-name" className="text-sm font-medium text-ink">
            Organisation name
          </label>
          <input
            id="org-name"
            className={`${inputClass} mt-1.5 ${nameError ? "border-danger!" : ""}`}
            maxLength={200}
            required
            aria-required="true"
            aria-invalid={nameError || undefined}
            aria-describedby="org-name-help"
            value={org.name}
            onChange={(e) => setOrg({ name: e.target.value })}
            onBlur={() => setNameTouched(true)}
            placeholder="e.g. Riverbend Health"
          />
          <p id="org-name-help" className={`mt-1 text-xs ${nameError ? "text-danger" : "text-muted"}`}>
            {nameError ? "Enter your organisation's name to continue." : "Required to continue. Printed on the report cover and running header."}
          </p>
        </div>
        <div>
          <label htmlFor="org-abn" className="text-sm font-medium text-ink">
            ABN <span className="font-normal text-muted">(optional)</span>
          </label>
          <input
            id="org-abn"
            inputMode="numeric"
            autoComplete="off"
            className={`${inputClass} mt-1.5 font-mono tabular-nums ${abnError ? "border-danger!" : ""}`}
            placeholder="51 824 753 556"
            value={formatAbn(abn)}
            aria-invalid={abnError || undefined}
            aria-describedby="org-abn-help"
            onChange={(e) => changeAbn(e.target.value)}
            onBlur={() => setAbnTouched(true)}
          />
          <p id="org-abn-help" className={`mt-1 text-xs ${abnError ? "text-danger" : "text-muted"}`}>
            {!abnError
              ? "Printed on the report cover."
              : abn.length !== 11
                ? `An ABN has 11 digits; this has ${abn.length}.`
                : "That ABN fails the ATO check-digit test. Check for a typo."}
          </p>
        </div>
        <Field label="Primary jurisdiction">
          <input className={inputClass} maxLength={100} value={org.jurisdiction} onChange={(e) => setOrg({ jurisdiction: e.target.value })} />
        </Field>
        <Field label="Sector">
          <select className={inputClass} value={org.sector} onChange={(e) => setOrg({ sector: e.target.value })}>
            <option value="">Select…</option>
            {org.sector && !sectors.includes(org.sector) && <option value={org.sector}>{org.sector}</option>}
            {sectors.map((s) => <option key={s}>{s}</option>)}
          </select>
        </Field>
        <Field label="Size">
          <select className={inputClass} value={org.size} onChange={(e) => setOrg({ size: e.target.value })}>
            <option value="">Select…</option>
            {org.size && !sizes.includes(org.size) && <option value={org.size}>{org.size}</option>}
            {sizes.map((s) => <option key={s}>{s}</option>)}
          </select>
        </Field>
        <div className="sm:col-span-2">
          <LogoField testId="org-logo-input" />
        </div>
        <div className="sm:col-span-2">
          <FieldGroup label="Obligations that apply to your organisation" hint="Used to frame impact. You can refine per crown jewel later.">
            <div className="flex flex-wrap gap-2">
              {(Object.keys(regulations) as Regulation[]).map((r) => (
                <CheckboxPill key={r} checked={org.regulations.includes(r)} onChange={(on) => toggle(r, on)}>
                  {regulations[r]}
                </CheckboxPill>
              ))}
            </div>
          </FieldGroup>
        </div>
      </div>
    </>
  );
}
