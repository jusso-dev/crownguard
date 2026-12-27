import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { catalogue, contentHash, ensurePlatforms, allQuestionIds } from "./content/catalogue";
import { useEnsurePlatforms } from "./content/useCatalogue";
import { activeQuestions, effectiveAnswers } from "./engine/risk";
import { socMaturity } from "./engine/soc";
import type { Mode } from "./format/vocab";
import { emptyAssessment } from "./format/empty";
import { detectSchemaVersion } from "./format/migrations";
import { SCHEMA_VERSION, type Assessment } from "./format/schema";
import { afterStepChange } from "./wizard/a11y";
import { decryptJson, isEncryptedEnvelope } from "./format/crypto";
import { parseAssessment } from "./format/parse";
import { detectImporter, readScan } from "./imports";
import { assertAssessmentBytes, assertAssessmentText, assertImportBytes, stripBom } from "./imports/limits";
import { backupIsEncrypted, isEphemeralMode, protectionSnapshot, recoveryDownload, rehydrateNotices, storageWriteFailed, subscribeProtection, unreadableBackup } from "./wizard/persistence";
import {
  EphemeralToggle,
  LegacyOriginBanner,
  PassphraseFields,
  UnlockCard,
} from "./wizard/PrivacyControls";
import { toEncryptedSaveFile, toSaveFile } from "./format/saveFile";
import { getSessionPassphrase, hasLockedEnvelope, setSessionPassphrase } from "./wizard/sessionSecrets";
import { hasProgress, storageAvailable, useReachable, useStep, useStore } from "./wizard/store";
import { currentStep, modeOf, stepIndex, stepsFor, stepsOf, type StepId } from "./wizard/flow";
import { Button, Card, Field, inputClass } from "./wizard/ui";
import { forgetProgress } from "./wizard/unlock";
import { fileNames, OPEN_FILE_EVENT } from "./wizard/files";
import { platform, type OpenedFile } from "./platform";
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
  const tier = catalogue.platforms.get(choice.platform)?.platform.licenceTiers[0]?.id;
  s.update(() => ({
    platforms: [choice.platform],
    modules: choice.modules?.length ? { [choice.platform]: choice.modules } : {},
    licence: tier ? { [choice.platform]: tier } : {},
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

/** A message in the header bar. `details` are the individual problems; `actions` are what the user can do about it. */
interface Notice {
  kind: "error" | "ok" | "warn";
  text: string;
  details?: string[];
  actions?: { label: string; onClick: () => void }[];
}

const noticeStyle: Record<Notice["kind"], string> = {
  error: "border-danger/20 bg-danger-soft text-danger",
  warn: "border-warn/20 bg-warn-soft text-warn",
  ok: "border-ok/20 bg-ok-soft text-ok",
};

/** Re-render periodically so relative times stay current. */
function useNow(ms = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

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
  const updatedAt = useStore((s) => s.assessment.updatedAt);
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
  if (ephemeral || !persisted)
    return (
      <span role="status" className="inline-flex items-center gap-1.5 rounded-[4px] bg-warn-soft px-2 py-0.5 text-xs text-warn">
        Not kept {HERE}. Use <strong>Save file</strong> before you leave.
      </span>
    );
  return (
    <span role="status" className="inline-flex items-center gap-1.5 font-mono text-[0.6875rem] text-muted" title={`Progress saves automatically ${HERE} as you go`}>
      <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-ok" />
      Saved {HERE} · {relativeTime(updatedAt, now)}
      {protection === "protected" ? " · encrypted" : ""}
    </span>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");

function useDocumentTitle(screen: "start" | "resume" | "wizard", stepName: string, orgName: string) {
  useEffect(() => {
    const org = orgName.trim() || "New assessment";
    if (screen === "start") document.title = `Start | ${org} | crownguard`;
    else if (screen === "resume") document.title = `Welcome back | ${org} | crownguard`;
    else document.title = `${stepName} | ${org} | crownguard`;
  }, [screen, stepName, orgName]);
}

function ResumeCard({
  onContinue,
  onSave,
  onNew,
  linkedMode,
  onStartLinked,
  onPrivacyChange,
}: {
  onContinue: () => void;
  onSave: () => void;
  onNew: () => void;
  linkedMode?: Exclude<Mode, "full">;
  onStartLinked?: () => void;
  onPrivacyChange?: () => void;
}) {
  const a = useStore((s) => s.assessment);
  const now = useNow();
  const mode = modeOf(a);
  const platformsReady = useEnsurePlatforms(a.platforms);
  const questions = mode === "full" && platformsReady ? activeQuestions(catalogue, a) : [];
  const answers = effectiveAnswers(a);
  const answered = questions.filter((q) => answers[q.id]).length;
  const socResult = mode === "soc" && catalogue.soc ? socMaturity(catalogue.soc.model, catalogue.soc.questions, a.soc ?? { answers: {}, outOfScope: [] }) : undefined;
  const progressRatio =
    mode === "soc"
      ? socResult && socResult.total > 0
        ? socResult.answered / socResult.total
        : null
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
          {mode === "soc" ? (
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
              <dd className="tabular-nums text-ink">{answered} of {questions.length}</dd>
            </>
          )}
          <dt className="text-muted">Last saved</dt>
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
        <Button variant="secondary" onClick={onSave}>Save file</Button>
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
        <PassphraseFields idPrefix="resume" onApplied={() => onPrivacyChange?.()} />
        <EphemeralToggle onChange={() => onPrivacyChange?.()} />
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

/** The Home Screen: quick assessment shortcuts, scan import, full crown-jewel assessment and local privacy controls. */
function StartCard({
  onPick,
  onImportScan,
  onImportSocCmm,
  onOpenFile,
  onPrivacyChange,
}: {
  onPick: (choice: QuickStart) => void;
  onImportScan: (file: File) => void;
  onImportSocCmm: (file: File) => void;
  onOpenFile: () => void;
  onPrivacyChange?: () => void;
}) {
  const scanInput = useRef<HTMLInputElement>(null);
  const socInput = useRef<HTMLInputElement>(null);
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
                    <Button variant="secondary" onClick={() => socInput.current?.click()}>
                      Import SOC-CMM (.xlsx)
                    </Button>
                    <Button variant="ghost" onClick={() => onPick(item.choice)}>
                      {item.action}
                    </Button>
                    <input
                      ref={socInput}
                      type="file"
                      accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                      className="hidden"
                      data-testid="start-soc-xlsx-input"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) onImportSocCmm(f);
                        e.target.value = "";
                      }}
                    />
                  </div>
                ) : (
                  <Button variant="secondary" className="mt-4 self-start" onClick={() => onPick(item.choice)}>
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
              <Button variant="secondary" className="mt-4 self-start" onClick={() => scanInput.current?.click()}>
                Import scan file
              </Button>
              <input
                ref={scanInput}
                type="file"
                accept=".json,.csv,.xlsx,application/json,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="hidden"
                data-testid="start-scan-input"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onImportScan(f);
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
            <Button onClick={() => onPick({ kind: "full" })}>Full crown-jewel assessment</Button>
            <Button variant="secondary" onClick={onOpenFile}>
              Open saved file
            </Button>
          </div>
        </div>

        <div className="space-y-4 border-t border-rule bg-surface px-6 py-4 sm:px-7">
          <PassphraseFields idPrefix="start" onApplied={() => onPrivacyChange?.()} />
          <EphemeralToggle onChange={() => onPrivacyChange?.()} />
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
  return (
    <form
      className="mx-auto flex max-w-6xl flex-wrap items-end gap-3"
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
  const header = useRef<HTMLElement>(null);
  const [notice, setNotice] = useState<Notice | undefined>(undefined);
  const [persisted] = useState(storageAvailable);
  const [ephemeral, setEphemeral] = useState(isEphemeralMode);
  const [hydrated, setHydrated] = useState(() => useStore.persist.hasHydrated());
  const [locked, setLocked] = useState(false);
  const [pendingEncrypted, setPendingEncrypted] = useState<unknown>(null);
  const [screen, setScreen] = useState<"start" | "resume" | "wizard">("start");
  const [fileSave, setFileSave] = useState<{ file: string; at: string; downloaded: boolean }>();
  const [saver] = useState(() => platform.createFileSaver());
  /** Assessment object at the last successful file save; undefined when unsaved or edited since. */
  const lastSavedAssessment = useRef<Assessment | undefined>(undefined);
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
  const View = views[stepsOf(mode)[step]];
  useEnsurePlatforms(assessment.platforms);

  useDocumentTitle(screen, steps[step], assessment.org.name);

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

  // Deep link: start the standalone register only when hydration finds no progress (ResumeCard asks otherwise).
  const linked = useRef(false);
  useEffect(() => {
    const finish = () => {
      setHydrated(true);
      setNotice(noticeFromRehydrate());
      setLocked(hasLockedEnvelope());
      setEphemeral(isEphemeralMode());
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
    };
    if (useStore.persist.hasHydrated()) finish();
    return useStore.persist.onFinishHydration(finish);
  }, []);

  /** Save to a file without leaving the current step, question or scroll position. */
  const saveFile = useCallback(async () => {
    const a = useStore.getState().assessment;
    if (useStore.getState().readOnly) {
      setNotice({
        kind: "error",
        text: "This assessment was opened read-only from a newer crownguard, so it can't be saved from here. Reload the page to update crownguard, then open the file again.",
      });
      return;
    }
    let contents = toSaveFile(a, { contentHash });
    const pass = getSessionPassphrase();
    if (pass) contents = await toEncryptedSaveFile(contents, pass);
    try {
      assertAssessmentText(contents);
    } catch (e) {
      setNotice({ kind: "error", text: `Couldn't save that assessment: ${(e as Error).message}` });
      return;
    }
    const result = await saver.save(saveFileName(a), contents);
    if (result.kind === "cancelled") return;
    if (result.kind === "failed") {
      setNotice({ kind: "error", text: `Couldn't save ${result.file}: ${result.error}. Choose Save file to pick another location.` });
      return;
    }
    lastSavedAssessment.current = a;
    setFileSave({ file: result.file, at: new Date().toISOString(), downloaded: result.kind === "downloaded" });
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

  // Warn before unload only when in-memory work would be lost (ephemeral mode, unsaved or edited since last save).
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!isEphemeralMode()) return;
      const current = useStore.getState().assessment;
      if (!hasProgress(current)) return;
      if (lastSavedAssessment.current === current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  const go = (i: number) => {
    if (i > reachable) return;
    setStep(i);
    window.scrollTo({ top: 0 });
    afterStepChange(i, steps.length, steps[i] ?? "");
  };

  /** Show a file this build only partly understands, without any risk of writing it back over the user's work. */
  function openReadOnly(a: Assessment) {
    const seq = ++openSeq.current;
    void ensurePlatforms(a.platforms).then(
      () => {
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
      },
      (e: unknown) => {
        if (seq !== openSeq.current) return;
        setNotice({ kind: "error", text: `Couldn't load platform content for that file: ${e instanceof Error ? e.message : String(e)}` });
      },
    );
  }

  async function acceptParsed(
    parsed: Extract<ReturnType<typeof parseAssessment>, { kind: "ok" }>,
    file?: OpenedFile,
    passphrase?: string,
  ) {
    const seq = ++openSeq.current;
    try {
      await ensurePlatforms(parsed.assessment.platforms);
    } catch (e: unknown) {
      if (seq !== openSeq.current) return;
      setNotice({ kind: "error", text: `Couldn't load platform content for that file: ${e instanceof Error ? e.message : String(e)}` });
      return;
    }
    if (seq !== openSeq.current) return;
    // Clear read-only before load() so the newly opened assessment actually persists to autosave.
    if (useStore.getState().readOnly) useStore.getState().setReadOnly(false);
    // Only update the session passphrase once the decrypted assessment has been validated and accepted.
    if (passphrase !== undefined) setSessionPassphrase(passphrase);
    load(parsed.assessment);
    saver.reset();
    lastSavedAssessment.current = undefined;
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

  function openAssessmentJson(raw: unknown, opened?: OpenedFile, passphrase?: string) {
    const parsed = parseAssessment(raw, { questionIds: allQuestionIds });
    if (parsed.kind === "error") {
      setNotice({ kind: "error", text: `Couldn't open that file: ${parsed.message}`, details: parsed.issues });
      return;
    }

    if (parsed.kind === "newer") {
      const ahead = parsed.assessment;
      const actions: Notice["actions"] = [];
      if (ahead) actions.push({ label: "Open read-only", onClick: () => openReadOnly(ahead) });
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
      setNotice({ kind: "error", text: `Couldn't open that file: ${(e as Error).message}` });
      return;
    }
    file.text().then(
      (text) => onOpened({ name: file.name, text }),
      () => setNotice({ kind: "error", text: "Couldn't open that file: it couldn't be read." }),
    );
  }

  function onOpened(file: OpenedFile) {
    openSeq.current++;
    setNotice(undefined);
    setPendingEncrypted(null);
    pendingFile.current = undefined;
    try {
      assertAssessmentText(file.text);
    } catch (e) {
      setNotice({ kind: "error", text: `Couldn't open that file: ${(e as Error).message}` });
      return;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(stripBom(file.text));
    } catch {
      setNotice({ kind: "error", text: "Couldn't open that file: it isn't valid JSON." });
      return;
    }

    if (isEncryptedEnvelope(raw)) {
      setPendingEncrypted(raw);
      pendingFile.current = file;
      setNotice({
        kind: "warn",
        text: "This file is protected with a passphrase. Enter it below to open the assessment. A wrong passphrase will not load anything.",
      });
      return;
    }

    openAssessmentJson(raw, file);
  }

  async function unlockPendingFile(passphrase: string): Promise<string | null> {
    if (!pendingEncrypted) return "No encrypted file waiting.";
    const envelope = pendingEncrypted;
    const file = pendingFile.current;
    const seq = openSeq.current;
    try {
      const raw = await decryptJson(envelope, passphrase);
      if (seq !== openSeq.current) return null;
      setPendingEncrypted(null);
      pendingFile.current = undefined;
      openAssessmentJson(raw, file, passphrase);
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  }

  /** Forget the assessment, its passphrase and the file it came from, then show `next`. */
  function closeAssessment(next: "start" | "wizard") {
    openSeq.current++;
    forgetProgress();
    saver.reset();
    lastSavedAssessment.current = undefined;
    setFileSave(undefined);
    setLocked(false);
    queueDeferredSystemFile(undefined);
    setScreen(next);
    setNotice(undefined);
  }

  function startNew() {
    if (!hasProgress(assessment) || window.confirm(`Start a new assessment? The current one will be removed from ${THIS}. Choose Cancel, then Save file, if you want to keep it.`)) closeAssessment("start");
  }

  /** Start a standalone SOC maturity assessment directly from an official SOC-CMM Excel workbook (.xlsx). */
  async function onStartFromSocCmm(file: File) {
    const seq = ++openSeq.current;
    setNotice(undefined);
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
      setEphemeral(isEphemeralMode());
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
    }
  }

  /** Start a fresh assessment directly from a scanner export (Prowler, M365-Secure, ScubaGoggles). */
  async function onStartFromScan(file: File) {
    if (/\.xlsx$/i.test(file.name)) {
      await onStartFromSocCmm(file);
      return;
    }
    const seq = ++openSeq.current;
    setNotice(undefined);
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
      const tier = catalogue.platforms.get(found.platform)?.platform.licenceTiers[0]?.id;
      const modules = found.requiresModule ? { [found.platform]: [found.requiresModule] } : {};
      const draft: Assessment = {
        ...emptyAssessment(),
        platforms: [found.platform],
        modules,
        licence: tier ? { [found.platform]: tier } : {},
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
        licence: tier ? { [found.platform]: tier } : {},
      }));
      const applied = s.applyScan(result, { platform: found.platform, overwrite: true, licence: !!result.licence });
      const land = orgName ? stepIndex("full", "jewels") : 0;
      s.setStep(land);
      saver.reset();
      lastSavedAssessment.current = undefined;
      setFileSave(undefined);
      setEphemeral(isEphemeralMode());
      setScreen("wizard");
      setNotice({
        kind: result.warnings?.length ? "warn" : "ok",
        text: `Imported ${applied} answer${applied === 1 ? "" : "s"} from ${result.tool} (${result.tenant}). ${
          land > 0
            ? "Add your crown jewels to score risk, or go back to edit Organisation and Environment."
            : "Name your organisation to continue."
        }`,
        details: result.warnings,
      });
    } catch (e) {
      if (seq !== openSeq.current) return;
      setNotice({ kind: "error", text: `Couldn't import that scan: ${e instanceof Error ? e.message : String(e)}.` });
    }
  }

  /** The deep link on a resumed assessment: start the standalone flow only after the user confirms it. */
  function startLinkedStandalone() {
    if (!linkedStandalone) return;
    const label = linkedStandalone === "soc" ? "SOC maturity assessment" : "AI use-case register";
    if (window.confirm(`Start a fresh ${label}? The assessment saved in ${THIS} will be removed. Choose Cancel, then Save file, if you want to keep it.`)) {
      closeAssessment("wizard");
      startAssessment(linkedStandalone);
    }
  }

  function onClear() {
    if (window.confirm(`Remove this assessment from ${THIS}? Use Save file first if you want to keep it.`)) closeAssessment("start");
  }

  /** The platform's file picker: a native dialog on desktop, the page's hidden file input on the web. */
  function openPicker(defaultPath?: string) {
    const picked = platform.openFile({ defaultPath });
    if (!picked) {
      fileInput.current?.click();
      return;
    }
    picked.then(
      (file) => file && onOpened(file),
      (e: unknown) => setNotice({ kind: "error", text: `Couldn't open that file: ${e instanceof Error ? e.message : String(e)}` }),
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
        <LegacyOriginBanner />
        <RecoveryDownload />
        <div className="px-4 py-10 sm:px-6">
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
              setEphemeral(isEphemeralMode());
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
        </div>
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
      <header ref={header} className="sticky top-0 z-10 border-b border-rule bg-paper/90 backdrop-blur-sm [overflow-anchor:none]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 sm:px-6">
          <div className="mr-auto flex min-w-0 items-center gap-3">
            <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="h-7 w-7 shrink-0" />
            <div className="min-w-0">
              <div className="font-display text-[0.9375rem] font-semibold leading-tight tracking-[-0.01em] text-ink">crownguard</div>
              <SaveStatus persisted={persisted} ephemeral={ephemeral} fileSave={fileSave} />
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              disabled={readOnly}
              onClick={() => void saveFile()}
              title={readOnly ? "This file came from a newer crownguard and can't be saved from here" : "Save your progress to a file you can open later (Ctrl/⌘ S). You stay where you are."}
            >
              Save file
            </Button>
            <Button variant="secondary" onClick={() => openPicker()} title="Continue from a saved file">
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
              Remove from {THIS}
            </Button>
          </div>
        </div>
        {notice && (
          // Keyed by kind so a change between error and status remounts the live region with its new role.
          <div key={notice.kind} role={notice.kind === "error" ? "alert" : "status"} className={`border-t px-4 py-2 text-sm sm:px-6 ${noticeStyle[notice.kind]}`}>
            <div className="mx-auto flex max-w-6xl flex-wrap items-start gap-x-6 gap-y-2">
              <div className="min-w-0 flex-1">
                <p>{notice.text}</p>
                {notice.details && notice.details.length > 0 && (
                  <ul className="mt-1.5 space-y-0.5 font-mono text-[0.6875rem] leading-relaxed opacity-80">
                    {notice.details.map((d) => (
                      <li key={d}>{d}</li>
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
                  onUnlock={unlockPendingFile}
                  onCancel={() => {
                    setPendingEncrypted(null);
                    setNotice(undefined);
                  }}
                />
              </div>
            )}
          </div>
        )}
      </header>

      {screen === "resume" ? (
        <main id="main-content" tabIndex={-1} className="px-4 py-10 outline-none sm:px-6">
          <ResumeCard
            onContinue={() => setScreen("wizard")}
            onSave={() => void saveFile()}
            onNew={startNew}
            onPrivacyChange={() => setEphemeral(isEphemeralMode())}
            {...(linkedStandalone ? { linkedMode: linkedStandalone, onStartLinked: startLinkedStandalone } : {})}
          />
        </main>
      ) : screen === "start" ? (
        <main id="main-content" tabIndex={-1} className="px-4 py-10 outline-none sm:px-6">
          <StartCard
            onPrivacyChange={() => setEphemeral(isEphemeralMode())}
            onImportScan={(file) => void onStartFromScan(file)}
            onImportSocCmm={(file) => void onStartFromSocCmm(file)}
            onOpenFile={() => openPicker()}
            onPick={(choice) => {
              openSeq.current++;
              startQuick(choice);
              setEphemeral(isEphemeralMode());
              setScreen("wizard");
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
            <View />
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
          Level AA. The PDF report is not tagged. See the{" "}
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
