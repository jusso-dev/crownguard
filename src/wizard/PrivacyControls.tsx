import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { Button, Field, inputClass } from "./ui";
import { isEphemeralMode, otherTabSnapshot, protectionError, protectionOperation, protectionSnapshot, setEphemeralMode, subscribeProtection } from "./persistence";
import { getSessionPassphrase, hasSessionPassphrase } from "./sessionSecrets";
import { confirmAction } from "./confirmAction";
import { alsoRemovesOtherTab } from "./OtherTabNotice";
import { applyProtection } from "./store";
import { unlockProgress } from "./unlock";
import { HERE, THIS } from "./where";

const ephemeralListeners = new Set<() => void>();

/** Subscribe to ephemeral-mode changes across screens and protection updates. */
export function subscribeEphemeral(listener: () => void) {
  ephemeralListeners.add(listener);
  const unsubscribeProtection = subscribeProtection(listener);
  return () => {
    ephemeralListeners.delete(listener);
    unsubscribeProtection();
  };
}

/** Notify all ephemeral-mode subscribers after `setEphemeralMode` updates the flag. */
export function notifyEphemeral() {
  for (const listener of ephemeralListeners) listener();
}

/** Read the current ephemeral-mode flag reactively so toggles and status lines never drift out of sync. */
export function useEphemeralMode() {
  return useSyncExternalStore(subscribeEphemeral, isEphemeralMode, isEphemeralMode);
}

/** Passphrase fields: optional protection for browser progress and/or a saved file. */
export function PassphraseFields({
  idPrefix,
  onApplied,
}: {
  idPrefix: string;
  /** Called only after the current protection operation is acknowledged. */
  onApplied?: (protectedWithPassphrase: boolean) => void;
}) {
  const protection = useSyncExternalStore(subscribeProtection, protectionSnapshot, protectionSnapshot);
  const otherTab = useSyncExternalStore(subscribeProtection, otherTabSnapshot);
  const ephemeral = useEphemeralMode();
  const pending = protection === "pending";
  const active = hasSessionPassphrase();
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [open, setOpen] = useState(false);
  const [pass, setPass] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<{ field: "pass" | "confirm"; message: string } | null>(null);
  const passRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (open) {
      passRef.current?.focus();
    } else if (wasOpen.current) {
      triggerRef.current?.focus();
    }
    wasOpen.current = open;
  }, [open]);

  function cancel() {
    setOpen(false);
    setPass("");
    setConfirm("");
    setError(null);
  }

  async function apply(e: FormEvent) {
    e.preventDefault();
    if (protectionSnapshot() === "pending") return;
    setError(null);
    if (pass.length < 8) {
      setError({ field: "pass", message: "Use at least 8 characters." });
      passRef.current?.focus();
      return;
    }
    if (pass !== confirm) {
      setError({ field: "confirm", message: "Passphrases do not match." });
      confirmRef.current?.focus();
      return;
    }
    const operation = applyProtection(pass);
    const revision = protectionOperation();
    const ok = await operation;
    if (mounted.current && !ok && otherTabSnapshot()) {
      setError({
        field: "confirm",
        message:
          getSessionPassphrase() === pass
            ? `This tab has stopped saving, so its work isn't protected ${HERE}. Files you save will still use this passphrase. See the message at the top of the page.`
            : "Passphrase not applied, because this tab has stopped saving. See the message at the top of the page.",
      });
      return;
    }
    if (!mounted.current || !ok || protectionOperation() !== revision) return;
    setPass("");
    setConfirm("");
    setOpen(false);
    onApplied?.(true);
  }

  async function clearProtection() {
    if (protectionSnapshot() === "pending") return;
    if (!(await confirmAction(`Remove passphrase protection? Progress ${HERE} will be stored as plain JSON again. Any encrypted recovery backup stays unchanged and still requires its original passphrase.`))) return;
    if (!mounted.current || protectionSnapshot() === "pending") return;
    const operation = applyProtection(null);
    const revision = protectionOperation();
    const ok = await operation;
    if (!mounted.current || !ok || protectionOperation() !== revision) return;
    setOpen(false);
    onApplied?.(false);
    requestAnimationFrame(() => {
      if (mounted.current) triggerRef.current?.focus();
    });
  }

  const feedback = <>
    {pending && <p role="status">Updating protection…</p>}
    {protection === "error" && <p role="alert" className="text-sm text-danger">{protectionError} Read-only progress cannot be rewritten.</p>}
    <p className="mt-2 text-xs text-muted">Encrypted recovery backups stay unchanged when protection changes or is removed. Keep their original passphrase. They contain raw recovery data, which may need manual repair.</p>
  </>;

  if (active && !open) {
    return (
      <div className="text-sm text-ink-2">
        <p>
          {protection === "protected" ? "Protected with a passphrase." : protection === "session" ? "Passphrase set for saved files and session data only. Local protection is not confirmed." : "Passphrase set. Local protection is not confirmed."} The key stays in memory only for this visit. You will need it again after a reload. There is <strong className="font-medium text-ink">no recovery</strong> if you forget it.
        </p>
        {feedback}
        <div className="mt-2 flex flex-wrap gap-2">
          <Button ref={triggerRef} variant="secondary" disabled={pending} onClick={() => setOpen(true)}>
            Change passphrase
          </Button>
          <Button variant="ghost" disabled={pending || otherTab !== undefined} onClick={() => void clearProtection()}>
            Remove protection
          </Button>
        </div>
      </div>
    );
  }

  if (!open) {
    return (
      <div>
        <Button ref={triggerRef} variant="secondary" disabled={pending} onClick={() => setOpen(true)}>
          Protect with a passphrase
        </Button>
        {feedback}
        <p className="mt-2 text-xs leading-relaxed text-muted">
          {ephemeral
            ? "Optional. Protects saved files and recovery data for this session. Local protection is not confirmed."
            : `Optional. Encrypts the copy kept ${HERE} and any file you save while the passphrase is set.`} There is no recovery if you forget it.
        </p>
      </div>
    );
  }

  const errorId = `${idPrefix}-error`;
  return (
    <form
      className="space-y-3"
      noValidate
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.defaultPrevented && !pending) {
          e.preventDefault();
          cancel();
        }
      }}
      onSubmit={(e) => void apply(e)}
    >
      {feedback}
      <Field label="Passphrase" hint="At least 8 characters. Kept in memory only for this visit.">
        <input
          ref={passRef}
          id={`${idPrefix}-pass`}
          type="password"
          autoComplete="new-password"
          disabled={pending}
          className={inputClass}
          value={pass}
          onChange={(e) => {
            setPass(e.target.value);
            if (error) setError(null);
          }}
          aria-invalid={error?.field === "pass" || undefined}
          aria-describedby={error?.field === "pass" ? errorId : undefined}
          required
          minLength={8}
        />
      </Field>
      <Field label="Confirm passphrase">
        <input
          ref={confirmRef}
          id={`${idPrefix}-confirm`}
          type="password"
          autoComplete="new-password"
          disabled={pending}
          className={inputClass}
          value={confirm}
          onChange={(e) => {
            setConfirm(e.target.value);
            if (error) setError(null);
          }}
          aria-invalid={error?.field === "confirm" || undefined}
          aria-describedby={error?.field === "confirm" ? errorId : undefined}
          required
          minLength={8}
        />
      </Field>
      {error && (
        <p id={errorId} role="alert" className="text-sm text-danger">
          {error.message}
        </p>
      )}
      <p className="text-xs leading-relaxed text-muted">
        There is <strong className="font-medium text-ink-2">no recovery</strong> if you lose this passphrase. A wrong
        passphrase will not partially load the assessment.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={pending}>Apply passphrase</Button>
        <Button
          variant="ghost"
          type="button"
          disabled={pending}
          onClick={cancel}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** Toggle: don't keep the assessment in this browser (flag may remain; assessment must not). */
export function EphemeralToggle({
  onBeforeEnable,
  onChange,
}: {
  onBeforeEnable?: () => boolean;
  onChange?: (on: boolean) => void;
}) {
  const on = useEphemeralMode();

  async function toggle(next: boolean) {
    if (next) {
      if (
        !(await confirmAction(
          `Don't keep this assessment ${HERE}?${alsoRemovesOtherTab()} Use Save file first if you want a copy. Reloading will lose the assessment. The choice itself is remembered.`,
        ))
      ) {
        return;
      }
      if (onBeforeEnable && !onBeforeEnable()) return;
    }
    setEphemeralMode(next);
    const actual = isEphemeralMode();
    notifyEphemeral();
    onChange?.(actual);
    void applyProtection(getSessionPassphrase());
  }

  return (
    <label className="flex cursor-pointer items-start gap-3 text-sm text-ink-2">
      <input
        type="checkbox"
        className="mt-1"
        checked={on}
        onChange={(e) => void toggle(e.target.checked)}
      />
      <span>
        <span className="font-medium text-ink">Don&apos;t keep this assessment {HERE}</span>
        <span className="mt-0.5 block text-xs leading-relaxed text-muted">
          Progress stays in memory only. Reloading loses it. A small flag is kept so the choice survives a reload, while the
          assessment is not. Save a file before you leave.
        </span>
      </span>
    </label>
  );
}

/** Unlock card when autosaved progress is an encryption envelope and no session passphrase is set. */
export function UnlockCard({
  onUnlocked,
  onForget,
}: {
  onUnlocked: () => void;
  onForget: () => void;
}) {
  const [pass, setPass] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const passRef = useRef<HTMLInputElement>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const result = await unlockProgress(pass);
      if (!result.ok) {
        setError(result.error);
        setPass("");
        requestAnimationFrame(() => passRef.current?.focus());
        return;
      }
      onUnlocked();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto mt-4 max-w-xl overflow-hidden rounded-[var(--radius-card)] border border-rule bg-surface">
      <form className="p-7" onSubmit={(e) => void submit(e)}>
        <p className="mono-label text-accent">Protected</p>
        <h1 id="step-heading" tabIndex={-1} className="mt-2 text-[1.75rem] font-semibold leading-tight outline-none">Enter passphrase</h1>
        <p className="mt-3 text-sm leading-relaxed text-ink-2">
          Progress {HERE} is encrypted. Enter the passphrase to unlock it. A wrong passphrase will not load
          anything. There is no recovery if you have forgotten it.
        </p>
        <div className="mt-5">
          <Field label="Passphrase">
            <input
              ref={passRef}
              id="unlock-pass"
              type="password"
              autoComplete="current-password"
              className={inputClass}
              value={pass}
              onChange={(e) => {
                setPass(e.target.value);
                if (error) setError(null);
              }}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "unlock-pass-error" : undefined}
              autoFocus
              required
            />
          </Field>
        </div>
        {error && (
          <p id="unlock-pass-error" role="alert" className="mt-3 text-sm text-danger">
            {error}
          </p>
        )}
        <div className="mt-5 flex flex-wrap gap-2">
          <Button type="submit" loading={busy}>
            Unlock
          </Button>
          <Button
            variant="danger"
            type="button"
            disabled={busy}
            onClick={async () => {
              if (busy) return;
              if (await confirmAction(`Remove the encrypted progress from ${THIS}? You will need a saved file to get it back.`)) {
                onForget();
              }
            }}
          >
            Remove from {THIS}
          </Button>
        </div>
      </form>
    </div>
  );
}

/** Shown only when built with VITE_CANONICAL_ORIGIN and still served from the shared Pages origin. */
export function LegacyOriginBanner() {
  const canonical = import.meta.env.VITE_CANONICAL_ORIGIN as string | undefined;
  if (!canonical) return null;
  if (typeof location === "undefined" || location.origin !== "https://jusso-dev.github.io") return null;
  return (
    <div role="status" className="border-b border-warn/20 bg-warn-soft px-4 py-2.5 text-sm text-warn sm:px-6">
      <div className="mx-auto max-w-6xl leading-relaxed">
        This address shares an origin with other sites on the same GitHub Pages account, so they can read progress
        stored here. Save a file, then open the assessment at{" "}
        <a className="font-medium underline decoration-warn/40 underline-offset-2" href={canonical}>
          {canonical}
        </a>
        . This page cannot read storage from the new address.
      </div>
    </div>
  );
}
