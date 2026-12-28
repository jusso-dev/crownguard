import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { catalogue, contentHash, ensurePlatforms, allQuestionIds } from "./content/catalogue";
import { useEnsurePlatforms } from "./content/useCatalogue";
import { activeQuestions, effectiveAnswers } from "./engine/risk";
import { onlyLicence } from "./engine/licence";
import { socMaturity } from "./engine/soc";
import type { Mode } from "./format/vocab";
import { emptyAssessment } from "./format/empty";
import { detectSchemaVersion } from "./format/migrations";
import { SCHEMA_VERSION, type Assessment } from "./format/schema";
import { afterStepChange } from "./wizard/a11y";
import { confirmAction } from "./wizard/confirmAction";
import { draftNote, draftsLeftOut, hasDrafts, mayDiscardDraft } from "./wizard/drafts";
import { socGroupUnsaved } from "./wizard/socGroupStore";
import { useNow } from "./wizard/useNow";
import { decryptJson, isEncryptedEnvelope } from "./format/crypto";
import { parseAssessment } from "./format/parse";
import { isSocGroupFile } from "./format/socGroup";
import { detectImporter, readScan } from "./imports";
import { scanLeftovers } from "./imports/aggregate";
import { assertAssessmentBytes, assertAssessmentText, assertImportBytes, stripBom } from "./imports/limits";
import { backupIsEncrypted, heldOnlyHere, isEphemeralMode, otherTabSnapshot, protectionSnapshot, recoveryDownload, rehydrateNotices, storageWriteFailed, subscribeProtection, unreadableBackup } from "./wizard/persistence";
import { alsoRemovesOtherTab, OtherTabNotice } from "./wizard/OtherTabNotice";
import {
  EphemeralToggle,
  LegacyOriginBanner,
  PassphraseFields,
  UnlockCard,
  useEphemeralMode,
} from "./wizard/PrivacyControls";
import { summariseSocResume } from "./wizard/resumeSummary";
import { toEncryptedSaveFile, toSaveFile } from "./format/saveFile";
import { getSessionPassphrase, hasLockedEnvelope, setSessionPassphrase } from "./wizard/sessionSecrets";
import { hasProgress, hasWork, sameWork, storageAvailable, useReachable, useStep, useStore } from "./wizard/store";
import { currentStep, modeOf, stepIndex, stepsFor, stepsOf, type StepId } from "./wizard/flow";
import { Button, Card, Field, inputClass } from "./wizard/ui";
import { forgetProgress } from "./wizard/unlock";
import { fileNames, OPEN_FILE_EVENT, requestSocGroup, SOC_GROUP_EVENT } from "./wizard/files";
import { platform, type OpenedFile, type SaveTo } from "./platform";
import { OrgStep } from "./wizard/steps/OrgStep";
import { EnvironmentStep } from "./wizard/steps/EnvironmentStep";
import { JewelsStep } from "./wizard/steps/JewelsStep";
import { ControlsStep } from "./wizard/steps/ControlsStep";
import { ReviewStep } from "./wizard/steps/ReviewStep";
import { SocStep } from "./wizard/steps/SocStep";
import { AiRegisterStep } from "./wizard/steps/AiRegisterStep";
import { BrandingStep } from "./wizard/steps/BrandingStep";
import { ReportStep } from "./wizard/steps/ReportStep";
import { relativeTime } from "./wizard/time";
import { HERE, THIS } from "./wizard/where";

/** Desktop-only settings and recent files. Folded away at build time on the web, so the web bundle doesn't carry it. */
const SocGroup = lazy(() => import("./wizard/SocGroup"));
const DesktopPanel = import.meta.env.MODE === "desktop" ? lazy(() => import("./wizard/DesktopPanel")) : null;


const views: Record<StepId, () => React.JSX.Element | null> = {
  org: OrgStep,
  environment: EnvironmentStep,
  jewels: JewelsStep,
  controls: ControlsStep,
  soc: SocStep,
  "ai-register": AiRegisterStep,
  review: ReviewStep,
  branding: BrandingStep,
  report: ReportStep,
};

const saveFileName = (a: Assessment) => fileNames.assessment(a.org.name, modeOf(a));

/** A quick-start choice from the Home Screen. */
type QuickStart =
  | { kind: "full" }
  | { kind: "platform"; platform: string; modules?: string[] }
  | { kind: "soc" }
  | { kind: "ai-register" };

/** Start a fresh assessment in the flow given. Standalone SOC turns SOC on immediately so its questions open right away. */
function startAssessment(mode: Mode) {
  const s = useStore.getState();
  s.reset();
  s.setMode(mode, 0);
  if (mode === "soc") s.setSocIncluded(true);
}

/** Start a quick assessment with a platform (and optional modules) pre-selected. */
function startQuick(choice: QuickStart) {
  if (choice.kind !== "platform") {
    startAssessment(choice.kind);
    return;
  }
  const s = useStore.getState();
  s.reset();
  s.setMode("full", 0);
  s.update(() => ({
    platforms: [choice.platform],
    modules: choice.modules?.length ? { [choice.platform]: choice.modules } : {},
    licence: onlyLicence(catalogue.platforms.get(choice.platform)?.platform),
  }));
  void ensurePlatforms([choice.platform]);
}

/**
 * Deep links (`#/ai-register`, `#/soc`): read once when the app loads, then cleared from the address bar so a refresh
 * doesn't fight saved progress.
 */
const linkedStandalone: Exclude<Mode, "full"> | null = (() => {
  const map: Record<string, Exclude<Mode, "full">> = {
    "#/ai-register": "ai-register",
    "#/soc": "soc",
  };
  const mode = map[window.location.hash];
  if (!mode) return null;
  history.replaceState(null, "", window.location.pathname + window.location.search);
  return mode;
})();

/** `#/soc-report` opens the screen that combines SOC-CMM assessments, whatever else is open. */
const linkedSocGroup = (() => {
  if (window.location.hash !== "#/soc-report") return false;
  history.replaceState(null, "", window.location.pathname + window.location.search);
  return true;
})();

/** A message in the header bar. `details` are the individual problems; `actions` are what the user can do about it. */
interface Notice {
  kind: "error" | "ok" | "warn";
  text: string;
  details?: string[];
  actions?: { label: string; onClick: () => void }[];
  /** About a form the last saved file left out, so the next complete save clears it. */
  leftOut?: true;
  /** About a file something else changed, so the next save that goes through clears it. */
  fileChanged?: true;
}

const noticeStyle: Record<Notice["kind"], string> = {
  error: "border-danger/20 bg-danger-soft text-danger",
  warn: "border-warn/20 bg-warn-soft text-warn",
  ok: "border-ok/20 bg-ok-soft text-ok",
};

/** Re-render periodically so relative times stay current. */
function SaveStatus({
  persisted,
  ephemeral,
  fileSave,
}: {
  persisted: boolean;
  ephemeral: boolean;
  fileSave?: { file: string; at: string; downloaded: boolean };
}) {
  const protection = useSyncExternalStore(subscribeProtection, protectionSnapshot);
  const writeFailed = useSyncExternalStore(subscribeProtection, storageWriteFailed);
  const otherTab = useSyncExternalStore(subscribeProtection, otherTabSnapshot);
  // Not known after a reload. The date of the answers isn't a stand-in: branding, for one, is kept without changing it.
  const keptAt = useStore((s) => s.keptAt);
  const now = useNow(fileSave ? 5_000 : 30_000);
  // A failed autosave comes first: a file saved a minute ago doesn't hold the edits made since. The desktop store reports
  // its own error; the browser's quota failure is only known to persistence.
  const autosaveError = platform.autosaveError() ?? (writeFailed ? "Browser storage is full or unavailable." : undefined);
  if (protection === "pending") return <span role="status">Updating protection…</span>;
  if (protection === "error") return <span role="status">Local protection incomplete. Check passphrase settings; keep your passphrases.</span>;
  if (autosaveError)
    return (
      <span role="status" className="inline-flex items-center gap-1.5 rounded-[4px] bg-warn-soft px-2 py-0.5 text-xs text-warn" title={autosaveError}>
        Couldn&apos;t save {HERE}. Use <strong>Save file</strong> to keep your work.
      </span>
    );
  // A file save in the last minute takes over the status line; no toast, nothing moves.
  if (fileSave && now - Date.parse(fileSave.at) < 60_000)
    return (
      <span role="status" className="inline-flex items-center gap-1.5 font-mono text-[0.6875rem] text-ok">
        <span aria-hidden>✓</span>
        {fileSave.downloaded ? `Downloaded ${fileSave.file}` : `Saved to ${fileSave.file}`} · {relativeTime(fileSave.at, now)}
      </span>
    );
  if (otherTab)
    return (
      <span role="status" className="inline-flex items-center gap-1.5 rounded-[4px] bg-warn-soft px-2 py-0.5 text-xs text-warn">
        Not saving from this tab
      </span>
    );
  if (ephemeral || !persisted)
    return (
      <span role="status" className="inline-flex items-center gap-1.5 rounded-[4px] bg-warn-soft px-2 py-0.5 text-xs text-warn">
        Not kept {HERE}. Use <strong>Save file</strong> before you leave.
      </span>
    );
  return (
    <span role="status" className="inline-flex items-center gap-1.5 font-mono text-[0.6875rem] text-muted" title={`Progress saves automatically ${HERE} as you go`}>
      <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-ok" />
      Saved {HERE}
      {keptAt && ` · ${relativeTime(keptAt, now)}`}
      {protection === "protected" ? " · encrypted" : ""}
    </span>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");

type Screen = "start" | "resume" | "wizard" | "soc-group";

function useDocumentTitle(screen: Screen, stepName: string, orgName: string, locked: boolean) {
  useEffect(() => {
    if (locked) {
      document.title = "Enter passphrase | crownguard";
      return;
    }
    const org = orgName.trim() || "New assessment";
    if (screen === "start") document.title = `Start | ${org} | crownguard`;
    else if (screen === "soc-group") document.title = "Combine SOC-CMM assessments | crownguard";
    else if (screen === "resume") document.title = `Welcome back | ${org} | crownguard`;
    else document.title = `${stepName} | ${org} | crownguard`;
  }, [screen, stepName, orgName, locked]);
}

function ResumeCard({
  onContinue,
  onSave,
  onNew,
  linkedMode,
  onStartLinked,
}: {
  onContinue: () => void;
  onSave: () => void;
  onNew: () => void;
  linkedMode?: Exclude<Mode, "full">;
  onStartLinked?: () => void;
}) {
  const a = useStore((s) => s.assessment);
  const readOnly = useStore((s) => s.readOnly);
  const now = useNow();
  const mode = modeOf(a);
  const platformsReady = useEnsurePlatforms(a.platforms);
  const questions = mode === "full" && platformsReady ? activeQuestions(catalogue, a) : [];
  const answers = effectiveAnswers(a);
  const answered = questions.filter((q) => answers[q.id]).length;
  const socResult = mode === "soc" && catalogue.soc ? socMaturity(catalogue.soc.model, catalogue.soc.questions, a.soc ?? { answers: {}, outOfScope: [] }) : undefined;
  const socSummary = mode === "soc" ? summariseSocResume(a, socResult) : undefined;
  const progressRatio =
    mode === "soc"
      ? (socSummary?.progressRatio ?? null)
      : questions.length > 0
        ? answered / questions.length
        : null;
  const at = currentStep(a);
  return (
    <div className="mx-auto mt-4 max-w-xl overflow-hidden rounded-[var(--radius-card)] border border-rule bg-surface">
      <div className="p-7">
        <p className="mono-label text-accent">Welcome back</p>
        <h1 id="step-heading" tabIndex={-1} className="mt-2 text-[1.75rem] font-semibold leading-tight outline-none">
          {a.org.name || "Your assessment"}
        </h1>
        <dl className="mt-5 grid grid-cols-[auto_1fr] gap-x-8 gap-y-2 text-sm">
          <dt className="text-muted">You were on</dt>
          <dd className="text-ink">
            <span className="mr-2 font-mono text-xs text-muted">{pad(at + 1)}</span>
            <span>{stepsFor(mode)[at]}</span>
          </dd>
          {socSummary?.kind === "workbook" ? (
            <>
              <dt className="text-muted">SOC workbook</dt>
              <dd className="min-w-0 break-words text-ink">
                {socSummary.fileName}
                {socSummary.version ? ` (SOC-CMM v${socSummary.version})` : ""}
              </dd>
              <dt className="text-muted">In-scope aspects</dt>
              <dd className="tabular-nums text-ink">
                {socSummary.totalAspects > 0 ? `${socSummary.inScope} of ${socSummary.totalAspects}` : "0"}
                {socSummary.overall !== null ? ` · overall ${socSummary.overall.toFixed(2)} / 5` : ""}
              </dd>
            </>
          ) : mode === "soc" ? (
            <>
              <dt className="text-muted">SOC questions</dt>
              <dd className="tabular-nums text-ink">{socResult ? `${socResult.answered} of ${socResult.total}` : "–"}</dd>
            </>
          ) : mode === "ai-register" ? (
            <>
              <dt className="text-muted">AI use cases</dt>
              <dd className="tabular-nums text-ink">{a.aiRegister?.entries.length ?? 0}</dd>
            </>
          ) : (
            <>
              {a.platforms.length > 0 && (
                <>
                  <dt className="text-muted">Platforms</dt>
                  <dd className="text-ink">
                    {a.platforms.map((id) => catalogue.platforms.get(id)?.platform.name ?? id).join(", ")}
                  </dd>
                </>
              )}
              <dt className="text-muted">Crown jewels</dt>
              <dd className="tabular-nums text-ink">{a.jewels.length}</dd>
              <dt className="text-muted">Questions answered</dt>
              <dd className="tabular-nums text-ink">
                {a.platforms.length > 0 && !platformsReady ? "Loading…" : `${answered} of ${questions.length}`}
              </dd>
            </>
          )}
          <dt className="text-muted">Answers last changed</dt>
          <dd className="text-ink">{relativeTime(a.updatedAt, now)}</dd>
        </dl>
        {progressRatio !== null && (
          <div className="mt-5 h-1 overflow-hidden rounded-full bg-rule" aria-hidden>
            <div className="h-full bg-accent" style={{ width: `${Math.round(progressRatio * 100)}%` }} />
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-rule bg-paper px-7 py-4">
        <Button onClick={onContinue} autoFocus>Continue where you left off</Button>
        <Button
          variant="secondary"
          disabled={readOnly}
          title={readOnly ? "This file came from a newer crownguard and can't be saved from here" : undefined}
          onClick={onSave}
        >
          Save file
        </Button>
        <Button variant="ghost" className="sm:ml-auto" onClick={onNew}>Start a new assessment</Button>
      </div>
      {linkedMode && onStartLinked && (
        <div className="border-t border-rule bg-paper px-7 py-4 text-sm text-ink-2">
          <p>
            You followed a link to the {linkedMode === "soc" ? "SOC maturity assessment" : "AI use-case register"}. Starting
            it gives you a fresh, standalone assessment and removes this one from {THIS}. Use{" "}
            <strong className="font-medium text-ink">Save file</strong> first to keep it.
          </p>
          <Button variant="secondary" className="mt-3" onClick={onStartLinked}>
            {linkedMode === "soc" ? "Start a SOC maturity assessment instead" : "Start an AI use-case register instead"}
          </Button>
        </div>
      )}
      <div className="space-y-4 border-t border-rule bg-paper px-7 py-4">
        <PassphraseFields idPrefix="resume" />
        <EphemeralToggle />
      </div>
      <p className="border-t border-rule px-7 py-3 text-xs leading-relaxed text-muted">
        Progress is kept {HERE} only (unless you turn that off above). To continue on another computer, or to keep a
        copy, use <strong className="font-medium text-ink-2">Save file</strong> and open it later.
      </p>
    </div>
  );
}

/** Quick-start options shown on the simplified Home Screen. */
const quickStarts: readonly {
  id: string;
  tag: string;
  title: string;
  summary: string;
  action: string;
  choice: QuickStart;
}[] = [
  {
    id: "aws",
    tag: "Cloud",
    title: "AWS",
    summary: "AWS accounts, IAM, data stores, workloads, Bedrock AI and Prowler scans.",
    action: "Start AWS assessment",
    choice: { kind: "platform", platform: "aws" },
  },
  {
    id: "azure-m365",
    tag: "Cloud",
    title: "Azure & Microsoft 365",
    summary: "Entra ID, Microsoft 365 and Azure posture, with M365-Secure and Prowler imports.",
    action: "Start Azure & M365",
    choice: { kind: "platform", platform: "microsoft", modules: ["azure"] },
  },
  {
    id: "google",
    tag: "Cloud",
    title: "Google Workspace",
    summary: "Workspace, Drive, Gmail, Gemini and optional Google Cloud, with ScubaGoggles imports.",
    action: "Start Google assessment",
    choice: { kind: "platform", platform: "google" },
  },
  {
    id: "soc",
    tag: "Standalone",
    title: "SOC maturity",
    summary: "Import an official SOC-CMM (.xlsx) workbook or self-assess for executive PDF & DOCX reports.",
    action: "SOC maturity only",
    choice: { kind: "soc" },
  },
  {
    id: "ai-register",
    tag: "Standalone",
    title: "AI use-case register",
    summary: "DTA accountability register, readiness check, CSV/XLSX export and PDF.",
    action: "AI use-case register only",
    choice: { kind: "ai-register" },
  },
];

type StartImportState = { kind: "scan" | "soc"; fileName: string } | null;

/** The Home Screen: quick assessment shortcuts, scan import, full crown-jewel assessment and local privacy controls. */
function StartCard({
  onPick,
  onImportScan,
  onImportSocCmm,
  onOpenFile,
  importing,
}: {
  onPick: (choice: QuickStart) => void;
  onImportScan: (file: File) => void;
  onImportSocCmm: (file: File) => void;
  onOpenFile: (trigger?: HTMLElement | null) => void;
  importing: StartImportState;
}) {
  const scanInput = useRef<HTMLInputElement>(null);
  const socInput = useRef<HTMLInputElement>(null);
  const busy = importing !== null;
  return (
    <div className="mx-auto mt-4 max-w-3xl">
      <div className="overflow-hidden rounded-[var(--radius-card)] border border-rule bg-surface">
        <div className="p-6 sm:p-7">
          <p className="mono-label text-accent">Start</p>
          <h1 id="step-heading" tabIndex={-1} className="mt-2 text-[1.75rem] font-semibold leading-tight outline-none">
            What would you like to do?
          </h1>
          <p className="mt-2 max-w-[68ch] text-sm leading-relaxed text-ink-2">
            Pick a quick assessment below, import an official SOC-CMM workbook or cloud scan, or run the full
            crown-jewel assessment. Everything runs {HERE}, so nothing leaves your device.
          </p>
        </div>

        {importing && (
          <div
            role="status"
            aria-live="polite"
            data-testid="start-import-status"
            className="border-t border-rule bg-paper px-6 py-3 text-sm text-ink-2 sm:px-7"
          >
            {importing.kind === "soc"
              ? `Importing SOC-CMM workbook ${importing.fileName}…`
              : `Importing scan ${importing.fileName}…`}
          </div>
        )}

        <section aria-labelledby="quick-assessments-heading" className="border-t border-rule">
          <div className="border-b border-rule bg-paper px-6 py-2.5 sm:px-7">
            <h2 id="quick-assessments-heading" className="mono-label text-muted">
              Quick assessments
            </h2>
          </div>
          <div className="grid gap-px bg-rule sm:grid-cols-2 lg:grid-cols-3">
            {quickStarts.map((item) => (
              <Card key={item.id} className="flex flex-col rounded-none! border-0! p-5!">
                <span className="mono-label text-muted">{item.tag}</span>
                <h3 className="mt-1 font-display text-base font-semibold tracking-[-0.01em] text-ink">{item.title}</h3>
                <p className="mt-1.5 flex-1 text-sm leading-relaxed text-ink-2">{item.summary}</p>
                {item.id === "soc" ? (
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      loading={importing?.kind === "soc"}
                      disabled={busy}
                      onClick={() => socInput.current?.click()}
                    >
                      {importing?.kind === "soc" ? "Importing workbook…" : "Import SOC-CMM (.xlsx)"}
                    </Button>
                    <Button variant="ghost" disabled={busy} onClick={() => onPick(item.choice)}>
                      {item.action}
                    </Button>
                    <Button variant="ghost" disabled={busy} onClick={requestSocGroup}>
                      Combine several in one report
                    </Button>
                    <input
                      ref={socInput}
                      type="file"
                      accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                      disabled={busy}
                      className="hidden"
                      data-testid="start-soc-xlsx-input"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f && !busy) onImportSocCmm(f);
                        e.target.value = "";
                      }}
                    />
                  </div>
                ) : (
                  <Button variant="secondary" className="mt-4 self-start" disabled={busy} onClick={() => onPick(item.choice)}>
                    {item.action}
                  </Button>
                )}
              </Card>
            ))}
            <Card className="flex flex-col rounded-none! border-0! p-5!">
              <span className="mono-label text-muted">Import</span>
              <h3 className="mt-1 font-display text-base font-semibold tracking-[-0.01em] text-ink">Start from a scan</h3>
              <p className="mt-1.5 flex-1 text-sm leading-relaxed text-ink-2">
                Pre-fill answers from a Prowler (AWS/Azure), M365-Secure or ScubaGoggles export.
              </p>
              <Button
                variant="secondary"
                className="mt-4 self-start"
                loading={importing?.kind === "scan"}
                disabled={busy}
                onClick={() => scanInput.current?.click()}
              >
                {importing?.kind === "scan" ? "Importing scan…" : "Import scan file"}
              </Button>
              <input
                ref={scanInput}
                type="file"
                accept=".json,.csv,.xlsx,application/json,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                disabled={busy}
                className="hidden"
                data-testid="start-scan-input"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f && !busy) onImportScan(f);
                  e.target.value = "";
                }}
              />
            </Card>
          </div>
        </section>

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-rule bg-paper px-6 py-5 sm:px-7">
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-base font-semibold tracking-[-0.01em] text-ink">Full assessment</h2>
            <p className="mt-1 max-w-[60ch] text-sm leading-relaxed text-ink-2">
              Combine multiple platforms, crown jewels, controls, SOC maturity and the AI register in one branded PDF report.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={busy} onClick={() => onPick({ kind: "full" })}>Full crown-jewel assessment</Button>
            <Button variant="secondary" disabled={busy} onClick={(e) => onOpenFile(e.currentTarget)}>
              Open saved file
            </Button>
          </div>
        </div>

        <div className="space-y-4 border-t border-rule bg-surface px-6 py-4 sm:px-7">
          <PassphraseFields idPrefix="start" />
          <EphemeralToggle />
        </div>
      </div>
    </div>
  );
}

/** Prompt for a passphrase when opening an encrypted saved file. */
function FileUnlockForm({
  onUnlock,
  onCancel,
}: {
  onUnlock: (passphrase: string) => Promise<string | null>;
  onCancel: () => void;
}) {
  const [pass, setPass] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const passRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    passRef.current?.focus();
  }, []);
  return (
    <form
      className="mx-auto flex max-w-6xl flex-wrap items-end gap-3"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.defaultPrevented) {
          e.preventDefault();
          onCancel();
        }
      }}
      onSubmit={(e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        setError(null);
        void onUnlock(pass).then((err) => {
          setBusy(false);
          if (err) {
            setError(err);
            setPass("");
            requestAnimationFrame(() => passRef.current?.focus());
          }
        });
      }}
    >
      <div className="min-w-[16rem] flex-1">
        <Field label="Passphrase for this file" hint="There is no recovery if you have forgotten it.">
          <input
            ref={passRef}
            id="file-unlock-pass"
            type="password"
            autoComplete="current-password"
            className={inputClass}
            value={pass}
            onChange={(e) => {
              setPass(e.target.value);
              if (error) setError(null);
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "file-unlock-error" : undefined}
            autoFocus
            required
          />
        </Field>
        {error && (
          <p id="file-unlock-error" role="alert" className="mt-1.5 text-sm text-danger">
            {error}
          </p>
        )}
      </div>
      <Button type="submit" loading={busy}>
        Unlock file
      </Button>
      <Button variant="ghost" type="button" onClick={onCancel}>
        Cancel
      </Button>
    </form>
  );
}

/** Anything the last rehydrate couldn't use: stale, hand-edited, or written by something else on this origin. */
function noticeFromRehydrate(): Notice | undefined {
  const notices = rehydrateNotices();
  const backup = unreadableBackup();
  if (!notices.length && backup === null) return undefined;
  const first = notices.find((n) => n.kind === "error") ?? notices[0];
  return {
    kind: first?.kind === "error" ? "error" : "warn",
    text: first?.text ?? "Raw recovery data is available. It may need manual repair. Encrypted recovery data still requires its original passphrase.",
    details: notices.filter((n) => n !== first).map((n) => n.text),
  };
}

function RecoveryDownload() {
  const protection = useSyncExternalStore(subscribeProtection, protectionSnapshot);
  const backup = unreadableBackup();
  if (backup === null) return null;
  return <div className="mx-auto max-w-6xl px-6 py-2 text-sm">
    <Button variant="secondary" disabled={protection === "pending"} onClick={() => {
      const current = recoveryDownload();
      if (current !== null) void platform.saveAs("crownguard-unreadable.json", current, "application/json");
    }}>Download the unreadable data</Button>
    <p className="mt-1 text-xs text-muted">{backupIsEncrypted(backup)
      ? "Encrypted raw recovery data. Keep its original passphrase, even after changing or removing active protection. Manual repair may still be needed."
      : "Unprotected raw recovery data. The download contains the original unprotected data and may need manual repair."}</p>
  </div>;
}

export function App() {
  const { assessment, setStep, load } = useStore();
  const step = useStep();
  const reachable = useReachable();
  const mode = modeOf(assessment);
  const steps = stepsFor(mode);
  const fileInput = useRef<HTMLInputElement>(null);
  const openFileButton = useRef<HTMLButtonElement>(null);
  const unlockReturnFocus = useRef<HTMLElement | null>(null);
  const header = useRef<HTMLElement>(null);
  const [notice, setNotice] = useState<Notice | undefined>(undefined);
  const [persisted] = useState(storageAvailable);
  const ephemeral = useEphemeralMode();
  const [hydrated, setHydrated] = useState(() => useStore.persist.hasHydrated());
  const [locked, setLocked] = useState(false);
  const [pendingEncrypted, setPendingEncrypted] = useState<{ id: number; envelope: unknown } | null>(null);
  const [startImport, setStartImport] = useState<StartImportState>(null);
  const startImportBusy = useRef(false);
  const [screen, setScreen] = useState<Screen>("start");
  /** Where Back goes from the combined SOC report, which can be opened from anywhere. */
  const beforeSocGroup = useRef<Screen>("start");
  const [fileSave, setFileSave] = useState<{ file: string; at: string; downloaded: boolean }>();
  const [saver] = useState(() => platform.createFileSaver());
  /** The assessment as its file last held it, from a save or from opening it; undefined when it was never in one. */
  const lastSavedAssessment = useRef<Assessment | undefined>(undefined);
  /** Whether replacing or losing the open assessment would lose work that isn't in a file. */
  const hasUnsavedWork = useCallback(() => {
    const { assessment: current, readOnly } = useStore.getState();
    const saved = lastSavedAssessment.current;
    if (hasDrafts() && !readOnly) return true;
    return !readOnly && hasWork(current) && !(saved && sameWork(saved, current));
  }, []);
  /** Bumps on every file open so stale async platform loads or decryptions cannot land over a newer open. */
  const openSeq = useRef(0);
  /** The encrypted file waiting for its passphrase, so a later save can go back to it. */
  const pendingFile = useRef<OpenedFile | undefined>(undefined);
  /** File handed by the OS while progress is locked behind a passphrase; held in a ref so unlock reads the latest value. */
  const deferredSystemFileRef = useRef<OpenedFile | undefined>(undefined);
  const [deferredSystemFile, setDeferredSystemFile] = useState<OpenedFile | undefined>(undefined);
  const queueDeferredSystemFile = (file: OpenedFile | undefined) => {
    deferredSystemFileRef.current = file;
    setDeferredSystemFile(file);
  };
  const readOnly = useStore((s) => s.readOnly);
  const session = useStore((s) => s.session);
  const View = views[stepsOf(mode)[step]];
  useEnsurePlatforms(assessment.platforms);

  useDocumentTitle(screen, steps[step], assessment.org.name, locked);

  // Focused elements scroll clear of the sticky header (WCAG 2.2 SC 2.4.11): the scroll margin on content (see
  // index.css) matches the header's height, including when it wraps on a narrow screen.
  useEffect(() => {
    const el = header.current;
    if (!el) return;
    const set = () => document.documentElement.style.setProperty("--header-height", `${el.offsetHeight + 8}px`);
    set();
    const observer = new ResizeObserver(set);
    observer.observe(el);
    return () => observer.disconnect();
  }, [hydrated, locked]);

  const openSocGroup = useEffectEvent(() => {
    setNotice(undefined);
    setScreen((now) => {
      if (now !== "soc-group") beforeSocGroup.current = now;
      return "soc-group";
    });
    window.scrollTo(0, 0);
  });
  useEffect(() => {
    const open = () => openSocGroup();
    window.addEventListener(SOC_GROUP_EVENT, open);
    return () => window.removeEventListener(SOC_GROUP_EVENT, open);
  }, []);

  // Deep link: start the standalone register only when hydration finds no progress (ResumeCard asks otherwise).
  const linked = useRef(false);
  useEffect(() => {
    const finish = () => {
      setHydrated(true);
      setNotice(noticeFromRehydrate());
      setLocked(hasLockedEnvelope());
      const a = useStore.getState().assessment;
      if (hasLockedEnvelope()) {
        setScreen("start");
      } else if (hasProgress(a)) {
        setScreen("resume");
      } else if (linkedStandalone) {
        if (!linked.current) {
          linked.current = true;
          startAssessment(linkedStandalone);
        }
        setScreen("wizard");
      } else {
        setScreen("start");
      }
      if (linkedSocGroup && !hasLockedEnvelope()) openSocGroup();
    };
    if (useStore.persist.hasHydrated()) finish();
    return useStore.persist.onFinishHydration(finish);
  }, []);

  /** Save to a file without leaving the current step, question or scroll position. */
  const saveFile = useCallback(async function saveFile(to: SaveTo = "same") {
    const a = useStore.getState().assessment;
    if (useStore.getState().readOnly) {
      setNotice({
        kind: "error",
        text: "This assessment was opened read-only from a newer crownguard, so it can't be saved from here. Reload the page to update crownguard, then open the file again.",
      });
      return;
    }
    const leftOut = draftsLeftOut();
    let contents = toSaveFile(a, { contentHash });
    const pass = getSessionPassphrase();
    if (pass) contents = await toEncryptedSaveFile(contents, pass);
    try {
      assertAssessmentText(contents);
    } catch (e) {
      setNotice({ kind: "error", text: `Couldn't save that assessment: ${(e as Error).message}` });
      return;
    }
    const name = saveFileName(a);
    const result = await saver.save(to === "elsewhere" ? name.replace(/(\.crownguard)?\.json$/, "-copy$&") : name, contents, to);
    if (result.kind === "cancelled") return;
    if (result.kind === "changed") {
      // The file that was saved to no longer holds this work, so stop saying it does.
      lastSavedAssessment.current = undefined;
      setFileSave(undefined);
      setNotice({
        kind: "warn",
        text: `Not saved: something else has changed ${result.file} since you opened it or last saved it here. Save a copy to keep both versions, or replace the file with yours.`,
        actions: [
          { label: "Save a copy", onClick: () => void saveFile("elsewhere") },
          { label: "Replace the file", onClick: () => void saveFile("replace") },
        ],
        fileChanged: true,
      });
      return;
    }
    if (result.kind === "failed") {
      setNotice({ kind: "error", text: `Couldn't save ${result.file}: ${result.error}. Choose Save file to pick another location.` });
      return;
    }
    lastSavedAssessment.current = a;
    setFileSave({ file: result.file, at: new Date().toISOString(), downloaded: result.kind === "downloaded" });
    setNotice((current) =>
      leftOut
        ? {
            kind: "warn",
            text: `Saved without your changes to ${leftOut}. To include them, press Save crown jewel, then Save file again.`,
            leftOut: true,
          }
        : // The form for an encrypted file's passphrase shows with the message, so leave it up while one is waiting.
          (current?.leftOut || current?.fileChanged) && !pendingFile.current
          ? undefined
          : current,
    );
  }, [saver]);

  // Only an assessment with progress or the open wizard has something to save: on the Unlock or start screen the store
  // holds a blank assessment, and saving it could overwrite the user's real file.
  const canSave = !locked && (screen === "wizard" || screen === "resume");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (canSave) void saveFile();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [saveFile, canSave]);

  // Warn before unload only when in-memory work would be lost: this browser isn't keeping it, or couldn't save it.
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      // A combined SOC report lives only in this tab, whichever screen is showing.
      if (socGroupUnsaved()) {
        e.preventDefault();
        e.returnValue = "";
        return;
      }
      if (!hasDrafts() && !isEphemeralMode() && !heldOnlyHere(useStore.getState().assessment)) return;
      if (!hasUnsavedWork()) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [hasUnsavedWork]);

  const go = async (i: number) => {
    if (i > reachable) return;
    // Only wait when there is something to ask, so an ordinary move happens at once.
    if (i !== step && hasDrafts() && !(await mayDiscardDraft())) return;
    setStep(i);
    window.scrollTo({ top: 0 });
    afterStepChange(i, steps.length, steps[i] ?? "");
  };

  /** Ask before `name` replaces an open assessment with work that may not be in a file. */
  const confirmReplace = (name: string) =>
    confirmAction(
      `Open ${name}? It will replace ${useStore.getState().assessment.org.name.trim() || "the assessment you have open"} ${HERE}, which has work that may not be saved to a file. Choose Cancel, then Save file, if you want to keep it.${draftNote()}`,
    );

  /** Show a file this build only partly understands, without any risk of writing it back over the user's work. */
  async function openReadOnly(a: Assessment) {
    const seq = ++openSeq.current;
    startImportBusy.current = false;
    setStartImport(null);
    try {
      await ensurePlatforms(a.platforms);
    } catch (e: unknown) {
      if (seq !== openSeq.current) return;
      setNotice({ kind: "error", text: `Couldn't load platform content for that file: ${e instanceof Error ? e.message : String(e)}` });
      return;
    }
    if (seq !== openSeq.current) return;
    // The autosaved copy is left alone and comes back on reload, unless this tab's work isn't being kept. A form still
    // being filled in never comes back.
    const lost = (isEphemeralMode() || heldOnlyHere(useStore.getState().assessment)) && hasUnsavedWork();
    if (!(await (lost ? confirmReplace(a.org.name.trim() || "this file") : mayDiscardDraft()))) return;
    if (seq !== openSeq.current) return;
    useStore.getState().setReadOnly(true);
    load(a);
    saver.reset();
    lastSavedAssessment.current = undefined;
    setFileSave(undefined);
    setScreen("wizard");
    setNotice({
      kind: "warn",
      text: `Opened ${a.org.name || "assessment"} read-only. Nothing will be saved from here; reload the page to update crownguard before you work on this file.`,
    });
  }

  async function acceptParsed(
    parsed: Extract<ReturnType<typeof parseAssessment>, { kind: "ok" }>,
    file?: OpenedFile,
    passphrase?: string,
  ) {
    const seq = ++openSeq.current;
    startImportBusy.current = false;
    setStartImport(null);
    try {
      await ensurePlatforms(parsed.assessment.platforms);
    } catch (e: unknown) {
      if (seq !== openSeq.current) return;
      setNotice({ kind: "error", text: `Couldn't load platform content for that file: ${e instanceof Error ? e.message : String(e)}` });
      return;
    }
    if (seq !== openSeq.current) return;
    const lost = hasUnsavedWork() && !sameWork(useStore.getState().assessment, parsed.assessment);
    if (lost || hasDrafts()) {
      // Opening the same work again loses only a form still being filled in.
      const replace = await (lost ? confirmReplace(parsed.assessment.org.name.trim() || file?.name || "this file") : mayDiscardDraft());
      if (seq !== openSeq.current) return;
      if (!replace) {
        // An encrypted file's passphrase form has gone, so its instruction and focus go too.
        setNotice(undefined);
        requestAnimationFrame(() => openFileButton.current?.focus());
        return;
      }
    }
    // Clear read-only before load() so the newly opened assessment actually persists to autosave.
    if (useStore.getState().readOnly) useStore.getState().setReadOnly(false);
    // Only update the session passphrase once the decrypted assessment has been validated and accepted.
    if (passphrase !== undefined) setSessionPassphrase(passphrase);
    load(parsed.assessment);
    saver.reset();
    lastSavedAssessment.current = useStore.getState().assessment;
    // On desktop, Save (Ctrl/⌘ S) now goes back to the file that was opened.
    if (file) saver.adopt(file);
    setFileSave(undefined);
    setScreen("wizard");
    const opened = useStore.getState().assessment;
    const stepName = stepsFor(modeOf(opened))[currentStep(opened)];
    setNotice({
      kind: parsed.notices.some((n) => n.kind === "warn") ? "warn" : "ok",
      // Read the step back from the store: load() moves positions saved under an older step list.
      text: `Opened ${parsed.assessment.org.name || "assessment"}. Picking up at ${stepName}.`,
      details: parsed.notices.map((n) => n.text),
    });
  }

  /** Say what a file that isn't a saved assessment looks like, and what to choose instead. */
  function notAnAssessment({ name, text }: OpenedFile) {
    let scan = false;
    try {
      scan = detectImporter(text) !== undefined;
    } catch {
      // Too big to be a scan crownguard reads.
    }
    setNotice({
      kind: "error",
      text: scan
        ? `${name} is a scan result, not a saved assessment. To use it, choose Import scan file on the start screen, or Import scan results on the Controls step.`
        : /\.crownguard\.json$/i.test(name)
          ? `${name} is damaged or incomplete, so it can't be opened. Try another saved copy.`
          : `${name} isn't a saved crownguard assessment. Choose a file ending in .crownguard.json.`,
    });
  }

  function openAssessmentJson(raw: unknown, opened?: OpenedFile, passphrase?: string) {
    if (opened && isSocGroupFile(raw)) {
      setNotice({ kind: "error", text: `${opened.name} is a saved SOC report set, not an assessment. To use it, add it on the Combine SOC-CMM assessments screen.`, actions: [{ label: "Go there", onClick: requestSocGroup }] });
      return;
    }
    if (opened && detectSchemaVersion(raw) === undefined) {
      notAnAssessment(opened);
      return;
    }
    const parsed = parseAssessment(raw, { questionIds: allQuestionIds });
    if (parsed.kind === "error") {
      setNotice({ kind: "error", text: `Couldn't open that file: ${parsed.message}`, details: parsed.issues });
      return;
    }

    if (parsed.kind === "newer") {
      const ahead = parsed.assessment;
      const actions: Notice["actions"] = [];
      if (ahead) actions.push({ label: "Open read-only", onClick: () => void openReadOnly(ahead) });
      actions.push({ label: "Cancel", onClick: () => setNotice(undefined) });
      setNotice({
        kind: "warn",
        text: `This file was saved by a newer version of crownguard (format ${parsed.schemaVersion}; this one reads format ${SCHEMA_VERSION}). Reload the page to update, or open it here knowing that anything this version doesn't understand is at risk.`,
        details: parsed.issues,
        actions,
      });
      return;
    }

    void acceptParsed(parsed, opened, passphrase);
  }

  function onOpen(file: File) {
    try {
      assertAssessmentBytes(file.size);
    } catch (e) {
      setPendingEncrypted(null);
      pendingFile.current = undefined;
      unlockReturnFocus.current = null;
      setNotice({ kind: "error", text: `Couldn't open that file: ${(e as Error).message}` });
      return;
    }
    file.text().then(
      (text) => onOpened({ name: file.name, text }),
      () => {
        setPendingEncrypted(null);
        pendingFile.current = undefined;
        unlockReturnFocus.current = null;
        setNotice({ kind: "error", text: "Couldn't open that file: it couldn't be read." });
      },
    );
  }

  function onOpened(file: OpenedFile) {
    const seq = ++openSeq.current;
    startImportBusy.current = false;
    setStartImport(null);
    setNotice(undefined);
    setPendingEncrypted(null);
    pendingFile.current = undefined;
    try {
      assertAssessmentText(file.text);
    } catch (e) {
      unlockReturnFocus.current = null;
      setNotice({ kind: "error", text: `Couldn't open that file: ${(e as Error).message}` });
      return;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(stripBom(file.text));
    } catch {
      unlockReturnFocus.current = null;
      notAnAssessment(file);
      return;
    }

    if (isEncryptedEnvelope(raw)) {
      if (!unlockReturnFocus.current) {
        const active = document.activeElement;
        unlockReturnFocus.current =
          active instanceof HTMLElement && active !== document.body && !header.current?.contains(active)
            ? active
            : openFileButton.current;
      }
      setPendingEncrypted({ id: seq, envelope: raw });
      pendingFile.current = file;
      setNotice({
        kind: "warn",
        text: "This file is protected with a passphrase. Enter it below to open the assessment. A wrong passphrase will not load anything.",
      });
      return;
    }

    unlockReturnFocus.current = null;
    openAssessmentJson(raw, file);
  }

  function cancelFileUnlock() {
    openSeq.current++;
    startImportBusy.current = false;
    setStartImport(null);
    setPendingEncrypted(null);
    pendingFile.current = undefined;
    setNotice(undefined);
    const target = unlockReturnFocus.current;
    unlockReturnFocus.current = null;
    requestAnimationFrame(() => {
      if (target && target.isConnected) target.focus();
      else openFileButton.current?.focus();
    });
  }

  async function unlockPendingFile(passphrase: string): Promise<string | null> {
    if (!pendingEncrypted) return "No encrypted file waiting.";
    const { envelope } = pendingEncrypted;
    const file = pendingFile.current;
    const seq = openSeq.current;
    try {
      const raw = await decryptJson(envelope, passphrase);
      if (seq !== openSeq.current) return null;
      setPendingEncrypted(null);
      pendingFile.current = undefined;
      unlockReturnFocus.current = null;
      openAssessmentJson(raw, file, passphrase);
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  }

  /** Forget the assessment, its passphrase and the file it came from, then show `next`. */
  function closeAssessment(next: "start" | "wizard") {
    openSeq.current++;
    startImportBusy.current = false;
    setStartImport(null);
    setPendingEncrypted(null);
    pendingFile.current = undefined;
    unlockReturnFocus.current = null;
    forgetProgress();
    saver.reset();
    lastSavedAssessment.current = undefined;
    setFileSave(undefined);
    setLocked(false);
    queueDeferredSystemFile(undefined);
    setScreen(next);
    setNotice(undefined);
  }

  async function startNew() {
    if (!hasWork(assessment) || await confirmAction(`Start a new assessment? The current one will be removed from ${THIS}.${alsoRemovesOtherTab()} Choose Cancel, then Save file, if you want to keep it.${draftNote()}`)) closeAssessment("start");
  }

  /** Start a standalone SOC maturity assessment directly from an official SOC-CMM Excel workbook (.xlsx). */
  async function onStartFromSocCmm(file: File, source: "soc" | "scan" = "soc") {
    if (startImportBusy.current) return;
    startImportBusy.current = true;
    const seq = ++openSeq.current;
    setStartImport({ kind: source, fileName: file.name });
    setNotice(undefined);
    setPendingEncrypted(null);
    pendingFile.current = undefined;
    unlockReturnFocus.current = null;
    try {
      const { assertXlsxBytes, importSocCmmWorkbook } = await import("./imports/socCmm");
      assertXlsxBytes(file.size);
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (seq !== openSeq.current) return;
      const res = await importSocCmmWorkbook(bytes, file.name, catalogue.soc);
      if (seq !== openSeq.current) return;
      const s = useStore.getState();
      s.reset();
      s.setMode("soc", 0);
      s.importSocWorkbook(res);
      const hasOrg = Boolean(useStore.getState().assessment.org.name.trim());
      const land = hasOrg ? stepIndex("soc", "review") : 0;
      s.setStep(land);
      saver.reset();
      lastSavedAssessment.current = undefined;
      setFileSave(undefined);
      setScreen("wizard");
      setNotice({
        kind: res.allZero ? "warn" : "ok",
        text: `Imported ${res.inScopeCount} in-scope aspects from ${file.name}${res.workbook.version ? ` (SOC-CMM v${res.workbook.version})` : ""}. ${
          hasOrg
            ? "Review the executive summary below, then export your branded PDF or Word (.docx) report."
            : "Name your organisation (and optional logo), then review and export your executive PDF and Word (.docx) reports."
        }`,
        details: res.allZero
          ? ["All in-scope scores in this workbook are 0. If answers were entered outside Excel, open and save the workbook in Excel so cached formula values are written."]
          : undefined,
      });
    } catch (e) {
      if (seq !== openSeq.current) return;
      setNotice({ kind: "error", text: `Couldn't import SOC-CMM workbook: ${e instanceof Error ? e.message : String(e)}.` });
    } finally {
      if (seq === openSeq.current) {
        startImportBusy.current = false;
        setStartImport(null);
      }
    }
  }

  /** Start a fresh assessment directly from a scanner export (Prowler, M365-Secure, ScubaGoggles). */
  async function onStartFromScan(file: File) {
    if (/\.xlsx$/i.test(file.name)) {
      await onStartFromSocCmm(file, "scan");
      return;
    }
    if (startImportBusy.current) return;
    startImportBusy.current = true;
    const seq = ++openSeq.current;
    setStartImport({ kind: "scan", fileName: file.name });
    setNotice(undefined);
    setPendingEncrypted(null);
    pendingFile.current = undefined;
    unlockReturnFocus.current = null;
    try {
      assertImportBytes(file.size);
      const text = await file.text();
      if (seq !== openSeq.current) return;
      const found = detectImporter(text);
      if (!found) {
        // If someone picked a saved .crownguard.json or encrypted file here, open it seamlessly instead of failing.
        try {
          const parsed = JSON.parse(stripBom(text)) as unknown;
          if (isEncryptedEnvelope(parsed) || detectSchemaVersion(parsed) !== undefined) {
            startImportBusy.current = false;
            setStartImport(null);
            onOpened({ name: file.name, text });
            return;
          }
        } catch {
          // Not JSON; fall through to the scan error message.
        }
        setNotice({
          kind: "error",
          text: "Couldn't import that scan: this file isn't a recognised Prowler (AWS/Azure), M365-Secure or ScubaGoggles export. To reopen a saved assessment, choose Open saved file.",
        });
        return;
      }
      await ensurePlatforms([found.platform]);
      if (seq !== openSeq.current) return;
      const licence = onlyLicence(catalogue.platforms.get(found.platform)?.platform);
      const modules = found.requiresModule ? { [found.platform]: [found.requiresModule] } : {};
      const draft: Assessment = {
        ...emptyAssessment(),
        platforms: [found.platform],
        modules,
        licence,
      };
      const result = readScan(catalogue, found, text, draft);
      const orgName = (result.tenant || result.domain || "").trim().slice(0, 200);
      const s = useStore.getState();
      s.reset();
      s.setMode("full", 0);
      s.update((a) => ({
        org: { ...a.org, name: orgName },
        platforms: [found.platform],
        modules,
        licence,
      }));
      const applied = s.applyScan(result, { platform: found.platform, overwrite: true, licence: !!result.licence });
      const land = orgName ? stepIndex("full", "jewels") : 0;
      s.setStep(land);
      saver.reset();
      lastSavedAssessment.current = undefined;
      setFileSave(undefined);
      setScreen("wizard");
      setNotice({
        kind: result.warnings?.length ? "warn" : "ok",
        text: `Imported ${applied} answer${applied === 1 ? "" : "s"} from ${result.tool} (${result.tenant}). ${
          land > 0
            ? "Add your crown jewels to score risk, or go back to edit Organisation and Environment."
            : "Name your organisation to continue."
        }`,
        details: [...scanLeftovers(result), ...(result.warnings ?? [])],
      });
    } catch (e) {
      if (seq !== openSeq.current) return;
      setNotice({ kind: "error", text: `Couldn't import that scan: ${e instanceof Error ? e.message : String(e)}.` });
    } finally {
      if (seq === openSeq.current) {
        startImportBusy.current = false;
        setStartImport(null);
      }
    }
  }

  /** The deep link on a resumed assessment: start the standalone flow only after the user confirms it. */
  async function startLinkedStandalone() {
    if (!linkedStandalone) return;
    const label = linkedStandalone === "soc" ? "SOC maturity assessment" : "AI use-case register";
    if (await confirmAction(`Start a fresh ${label}? The assessment saved in ${THIS} will be removed.${alsoRemovesOtherTab()} Choose Cancel, then Save file, if you want to keep it.`)) {
      closeAssessment("wizard");
      startAssessment(linkedStandalone);
    }
  }

  async function onClear() {
    if (await confirmAction(`Remove this assessment from ${THIS}?${alsoRemovesOtherTab()} Use Save file first if you want to keep it.${draftNote()}`)) closeAssessment("start");
  }

  /** The platform's file picker: a native dialog on desktop, the page's hidden file input on the web. */
  function openPicker(defaultPath?: string, trigger?: HTMLElement | null) {
    const active = document.activeElement;
    unlockReturnFocus.current =
      trigger ?? (active instanceof HTMLElement && active !== document.body ? active : openFileButton.current);
    const picked = platform.openFile({ defaultPath });
    if (!picked) {
      fileInput.current?.click();
      return;
    }
    picked.then(
      (file) => {
        if (file) onOpened(file);
        else unlockReturnFocus.current = null;
      },
      (e: unknown) => {
        unlockReturnFocus.current = null;
        setNotice({ kind: "error", text: `Couldn't open that file: ${e instanceof Error ? e.message : String(e)}` });
      },
    );
  }

  const onOpenRequested = useEffectEvent((defaultPath?: string) => openPicker(defaultPath));
  useEffect(() => {
    const open = (e: Event) => onOpenRequested((e as CustomEvent<{ defaultPath?: string } | null>).detail?.defaultPath);
    window.addEventListener(OPEN_FILE_EVENT, open);
    return () => window.removeEventListener(OPEN_FILE_EVENT, open);
  }, []);

  // Files the operating system hands the desktop app (double-click, Open With). The web platform never calls this.
  // Never overwrite a locked encrypted assessment while the Unlock screen is showing; defer until unlocked.
  const openFromSystem = useEffectEvent((file: OpenedFile) => {
    if (locked || hasLockedEnvelope()) {
      queueDeferredSystemFile(file);
      return;
    }
    onOpened(file);
  });
  useEffect(() => platform.onOpenRequest((file) => openFromSystem(file)), []);

  if (!hydrated) {
    return <div className="min-h-screen" aria-busy="true" />;
  }

  if (locked) {
    return (
      <div className="min-h-screen">
        <a href="#main-content" className="skip-link">
          Skip to main content
        </a>
        <LegacyOriginBanner />
        <RecoveryDownload />
        <main id="main-content" tabIndex={-1} className="px-4 py-10 outline-none sm:px-6">
          {deferredSystemFile && (
            <p role="status" className="mx-auto mb-4 max-w-xl rounded-[var(--radius-control)] border border-warn/40 bg-warn-tint px-4 py-3 text-sm text-ink-2">
              <strong className="font-medium text-ink">{deferredSystemFile.name}</strong> is waiting to open. Unlock or remove the encrypted progress {HERE} first so it isn&apos;t overwritten.
            </p>
          )}
          <UnlockCard
            onUnlocked={() => {
              const queued = deferredSystemFileRef.current;
              queueDeferredSystemFile(undefined);
              setLocked(false);
              setScreen("resume");
              setNotice(undefined);
              if (queued) onOpened(queued);
            }}
            onForget={() => {
              const queued = deferredSystemFileRef.current;
              closeAssessment("start");
              if (queued) onOpened(queued);
            }}
          />
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>
      <div id="step-announce" className="sr-only" aria-live="polite" aria-atomic="true" />
      <LegacyOriginBanner />
      <RecoveryDownload />
      <header ref={header} className="sticky top-0 z-10 border-b border-rule bg-paper/90 backdrop-blur-sm [overflow-anchor:none] [@media(max-height:30rem)]:static">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 sm:px-6">
          <div className="mr-auto flex min-w-0 items-center gap-3">
            <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="h-7 w-7 shrink-0" />
            <div className="min-w-0">
              <div className="font-display text-[0.9375rem] font-semibold leading-tight tracking-[-0.01em] text-ink">crownguard</div>
              {screen !== "soc-group" && <SaveStatus persisted={persisted} ephemeral={ephemeral} fileSave={fileSave} />}
            </div>
          </div>
          {/* These act on the open assessment, which isn't what the combined report is showing. */}
          <div className={screen === "soc-group" ? "hidden" : "flex flex-wrap gap-2"}>
            <Button
              variant="secondary"
              disabled={readOnly}
              onClick={() => void saveFile()}
              title={readOnly ? "This file came from a newer crownguard and can't be saved from here" : "Save your progress to a file you can open later (Ctrl/⌘ S). You stay where you are."}
            >
              Save file
            </Button>
            <Button ref={openFileButton} variant="secondary" onClick={(e) => openPicker(undefined, e.currentTarget)} title="Continue from a saved file">
              Open file
            </Button>
            <input
              ref={fileInput}
              type="file"
              accept=".json,application/json"
              className="hidden"
              data-testid="import-input"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onOpen(f);
                e.target.value = "";
              }}
            />
            <Button variant="danger" disabled={readOnly} onClick={onClear}>
              {/* The full name is always read out. On a phone the short one keeps the three buttons on one row. */}
              <span>
                Remove<span className="max-sm:sr-only"> from {THIS}</span>
              </span>
            </Button>
          </div>
        </div>
        {!readOnly && <OtherTabNotice onKept={() => setNotice({ kind: "ok", text: `This tab is saving again. Its version is now the one kept in ${THIS}.` })} />}
        {notice && (
          // Keyed by kind so a change between error and status remounts the live region with its new role.
          <div key={notice.kind} role={notice.kind === "error" ? "alert" : "status"} className={`border-t px-4 py-2 text-sm sm:px-6 ${noticeStyle[notice.kind]}`}>
            <div className="mx-auto flex max-w-6xl flex-wrap items-start gap-x-6 gap-y-2">
              {/* The basis sends the buttons below on a phone, where they'd squeeze the message into a narrow column. */}
              <div className="min-w-0 flex-1 basis-72 break-words">
                <p>{notice.text}</p>
                {notice.details && notice.details.length > 0 && (
                  <ul className="mt-1.5 space-y-0.5 font-mono text-[0.6875rem] leading-relaxed opacity-80">
                    {notice.details.map((d, i) => (
                      <li key={`${i}:${d}`}>{d}</li>
                    ))}
                  </ul>
                )}
              </div>
              {notice.actions && notice.actions.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {notice.actions.map((a) => (
                    <Button key={a.label} variant="secondary" onClick={a.onClick}>
                      {a.label}
                    </Button>
                  ))}
                </div>
              )}
            </div>
            {pendingEncrypted !== null && (
              <div className="mt-3 border-t border-warn/20 pt-3">
                <FileUnlockForm
                  key={pendingEncrypted.id}
                  onUnlock={unlockPendingFile}
                  onCancel={cancelFileUnlock}
                />
              </div>
            )}
          </div>
        )}
      </header>

      {screen === "soc-group" ? (
        <main id="main-content" tabIndex={-1} className="px-4 py-10 outline-none sm:px-6">
          <Suspense fallback={<p className="mx-auto max-w-4xl text-sm text-muted">Loading…</p>}>
            <SocGroup
              onBack={() => {
                setScreen(beforeSocGroup.current);
                requestAnimationFrame(() => document.getElementById("step-heading")?.focus());
              }}
            />
          </Suspense>
        </main>
      ) : screen === "resume" ? (
        <main id="main-content" tabIndex={-1} className="px-4 py-10 outline-none sm:px-6">
          <ResumeCard
            onContinue={() => {
              setScreen("wizard");
              requestAnimationFrame(() => document.getElementById("step-heading")?.focus());
            }}
            onSave={() => void saveFile()}
            onNew={startNew}
            {...(linkedStandalone ? { linkedMode: linkedStandalone, onStartLinked: startLinkedStandalone } : {})}
          />
        </main>
      ) : screen === "start" ? (
        <main id="main-content" tabIndex={-1} className="px-4 py-10 outline-none sm:px-6">
          <StartCard
            importing={startImport}
            onImportScan={(file) => void onStartFromScan(file)}
            onImportSocCmm={(file) => void onStartFromSocCmm(file)}
            onOpenFile={(trigger) => openPicker(undefined, trigger)}
            onPick={(choice) => {
              openSeq.current++;
              startImportBusy.current = false;
              setStartImport(null);
              setPendingEncrypted(null);
              pendingFile.current = undefined;
              unlockReturnFocus.current = null;
              setNotice(undefined);
              startQuick(choice);
              setScreen("wizard");
              requestAnimationFrame(() => document.getElementById("step-heading")?.focus());
            }}
          />
        </main>
      ) : (
        <div className="mx-auto grid max-w-6xl gap-x-12 gap-y-6 px-4 py-8 sm:px-6 lg:grid-cols-[208px_minmax(0,1fr)] lg:py-12">
          <nav aria-label="Steps" className="relative min-w-0 lg:sticky lg:top-24 lg:self-start">
            {reachable < steps.length - 1 && (
              <span id="step-lock-hint" className="sr-only">
                Complete {steps[reachable]} first
              </span>
            )}
            <ol className="-mx-1 flex gap-0.5 overflow-x-auto px-1 pb-1 lg:mx-0 lg:flex-col lg:gap-0 lg:px-0 lg:pb-0">
              {steps.map((label, i) => {
                const current = i === step;
                const done = i < step;
                const locked = i > reachable;
                return (
                  <li key={label} className="shrink-0">
                    <button
                      type="button"
                      aria-disabled={locked || undefined}
                      aria-describedby={locked ? "step-lock-hint" : undefined}
                      aria-current={current ? "step" : undefined}
                      onClick={() => go(i)}
                      className={`relative flex w-full items-center gap-3 whitespace-nowrap rounded-[var(--radius-control)] px-3 py-2 text-left text-sm transition-colors duration-150 lg:rounded-none lg:border-l-2 lg:pl-4 ${
                        locked
                          ? "cursor-not-allowed opacity-40 text-ink-2 lg:border-rule"
                          : current
                            ? "bg-accent-soft font-medium text-ink lg:border-accent lg:bg-transparent"
                            : "text-ink-2 lg:border-rule [@media(hover:hover)]:hover:text-ink [@media(hover:hover)]:hover:bg-sunken lg:[@media(hover:hover)]:hover:bg-transparent lg:[@media(hover:hover)]:hover:border-ink-2"
                      }`}
                    >
                      <span className={`w-4 shrink-0 font-mono text-[0.6875rem] tabular-nums ${current ? "text-accent" : done ? "text-ok" : "text-muted"}`}>
                        {done ? (
                          <>
                            <span aria-hidden>✓</span>
                            <span className="sr-only">Completed: </span>
                          </>
                        ) : (
                          pad(i + 1)
                        )}
                      </span>
                      {label}
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>

          <main id="main-content" tabIndex={-1} className="min-w-0 outline-none">
            <p className="mono-label mb-2 text-muted">
              Step {pad(step + 1)} / {pad(steps.length)}
            </p>
            {/* A different assessment starts the step afresh: a form left open must not be saved into it. */}
            <View key={session} />
            <div className="mt-12 flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-5">
              <Button variant="ghost" disabled={step === 0} onClick={() => go(step - 1)}>
                ← Back
              </Button>
              {step < steps.length - 1 && (
                <div className="flex flex-wrap items-center justify-end gap-3">
                  {step + 1 > reachable && (
                    <span id="next-lock-hint" className="text-xs text-muted">
                      {stepsOf(mode)[step] === "org"
                        ? "Enter an organisation name to continue."
                        : stepsOf(mode)[step] === "environment"
                          ? "Select at least one platform to continue."
                          : stepsOf(mode)[step] === "jewels"
                            ? "Add at least one crown jewel to continue."
                            : `Complete ${steps[reachable]} to continue.`}
                    </span>
                  )}
                  <Button
                    disabled={step + 1 > reachable}
                    aria-describedby={step + 1 > reachable ? "next-lock-hint" : undefined}
                    onClick={() => go(step + 1)}
                  >
                    Next: {steps[step + 1]} →
                  </Button>
                </div>
              )}
            </div>
          </main>
        </div>
      )}

      <footer className="border-t border-rule px-4 py-4 text-xs leading-relaxed text-muted sm:px-6">
        {DesktopPanel && (
          <Suspense fallback={null}>
            <DesktopPanel onOpenRecent={(path) => openPicker(path)} />
          </Suspense>
        )}
        <div className="mx-auto max-w-6xl">
          crownguard aims for{" "}
          <a className="text-ink-2 underline underline-offset-2" href="https://www.w3.org/TR/WCAG22/">
            WCAG 2.2
          </a>{" "}
          Level AA. The PDF report is not tagged for screen readers, so each one also comes as an accessible web page. See the{" "}
          <a className="text-ink-2 underline underline-offset-2" href="https://github.com/jusso-dev/crownguard/blob/main/docs/accessibility.md">
            accessibility notes
          </a>
          . Report a problem via{" "}
          <a className="text-ink-2 underline underline-offset-2" href="https://github.com/jusso-dev/crownguard/blob/main/SECURITY.md">
            SECURITY.md
          </a>{" "}
          or a{" "}
          <a className="text-ink-2 underline underline-offset-2" href="https://github.com/jusso-dev/crownguard/issues">
            GitHub issue
          </a>
          .
        </div>
      </footer>
    </div>
  );
}
