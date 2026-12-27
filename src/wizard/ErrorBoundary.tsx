import { Component, type ErrorInfo, type ReactNode } from "react";
import { contentHash } from "../content/catalogue";
import type { Assessment } from "../format/schema";
import { toEncryptedSaveFile, toSaveFile } from "../format/saveFile";
import { platform } from "../platform";
import { fileNames } from "./files";
import { modeOf } from "./flow";
import { isEphemeralMode } from "./persistence";
import { getSessionPassphrase, hasLockedEnvelope } from "./sessionSecrets";
import { hasProgress, useStore } from "./store";
import { Button, Card } from "./ui";

/** True only when the active in-memory assessment can safely be exported as a recovery backup (never for locked or read-only newer-schema assessments). */
export function canRecoverBackup(state: { readOnly: boolean; assessment: Assessment }, locked: boolean): boolean {
  return !locked && !state.readOnly && hasProgress(state.assessment);
}

/** Build a recovery save payload, preserving encryption whenever a session passphrase is active. */
export async function buildRecoveryPayload(
  assessment: Assessment,
  hash: string,
  passphrase?: string | null,
): Promise<{ filename: string; text: string; encrypted: boolean }> {
  const filename = fileNames.assessment(assessment.org.name, modeOf(assessment));
  const plain = toSaveFile(assessment, { contentHash: hash });
  if (passphrase) {
    return { filename, text: await toEncryptedSaveFile(plain, passphrase), encrypted: true };
  }
  return { filename, text: plain, encrypted: false };
}

interface State {
  error: Error | null;
  saving: boolean;
  savedMsg?: string;
  saveError?: string;
  confirmReload: boolean;
}

/**
 * Top-level error boundary so an unexpected render failure never leaves a blank window or strands unsaved work.
 * Offers a local backup download (encrypted if a session passphrase is active), retry, and reload (confirming
 * before discarding unsaved ephemeral progress).
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null, saving: false, confirmReload: false };
  private unloadHandler?: (e: BeforeUnloadEvent) => void;

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error, confirmReload: false };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("crownguard: unexpected UI error", error, info.componentStack);
    this.syncUnloadGuard();
  }

  componentDidUpdate() {
    this.syncUnloadGuard();
  }

  componentWillUnmount() {
    this.removeUnloadGuard();
  }

  private hasUnsavedEphemeralProgress(): boolean {
    if (!this.state.error || this.state.savedMsg) return false;
    try {
      const store = useStore.getState();
      return isEphemeralMode() && !hasLockedEnvelope() && !store.readOnly && hasProgress(store.assessment);
    } catch {
      return false;
    }
  }

  private syncUnloadGuard() {
    if (typeof window === "undefined") return;
    const needed = this.hasUnsavedEphemeralProgress();
    if (needed && !this.unloadHandler) {
      this.unloadHandler = (e: BeforeUnloadEvent) => {
        e.preventDefault();
        e.returnValue = "";
      };
      window.addEventListener("beforeunload", this.unloadHandler);
    } else if (!needed && this.unloadHandler) {
      this.removeUnloadGuard();
    }
  }

  private removeUnloadGuard() {
    if (typeof window !== "undefined" && this.unloadHandler) {
      window.removeEventListener("beforeunload", this.unloadHandler);
      this.unloadHandler = undefined;
    }
  }

  private async downloadBackup() {
    if (this.state.saving) return;
    const store = useStore.getState();
    if (store.readOnly) {
      this.setState({
        saveError: "This assessment was opened read-only from a newer crownguard, so it can't be saved from this version.",
      });
      return;
    }
    this.setState({ saving: true, savedMsg: undefined, saveError: undefined });
    try {
      const { filename, text, encrypted } = await buildRecoveryPayload(store.assessment, contentHash, getSessionPassphrase());
      const result = await platform.saveAs(filename, text, "application/octet-stream");
      if (result === "cancelled" || result === "failed") {
        this.setState({ saving: false });
        return;
      }
      this.setState({
        saving: false,
        confirmReload: false,
        savedMsg: encrypted
          ? "Saved an encrypted backup copy using your current session passphrase."
          : "Saved a backup copy of your current assessment.",
      });
    } catch (e) {
      this.setState({
        saving: false,
        saveError: `Couldn't save a backup copy: ${e instanceof Error ? e.message : String(e)}`,
      });
    }
  }

  private handleReload() {
    if (this.hasUnsavedEphemeralProgress() && !this.state.confirmReload) {
      this.setState({ confirmReload: true });
      return;
    }
    this.removeUnloadGuard();
    window.location.reload();
  }

  render() {
    if (!this.state.error) return this.props.children;
    let canBackup = false;
    try {
      canBackup = canRecoverBackup(useStore.getState(), hasLockedEnvelope());
    } catch {
      // Leave backup disabled if store state itself is unavailable.
    }
    const detail = this.state.error.message || "Unexpected application error";
    return (
      <div className="min-h-screen bg-paper text-ink">
        <main className="mx-auto max-w-xl px-6 py-16" role="alert">
          <p className="mono-label text-danger">Unexpected error</p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight">Something went wrong</h1>
          <p className="mt-3 text-sm leading-relaxed text-ink-2">
            crownguard ran into an unexpected error while showing this screen. Your assessment stays on this device and
            nothing was sent over the network.
          </p>
          <Card className="mt-6 space-y-4">
            <div className="flex flex-wrap gap-2.5">
              {canBackup && (
                <Button loading={this.state.saving} onClick={() => void this.downloadBackup()}>
                  Download current progress
                </Button>
              )}
              <Button
                variant={canBackup ? "secondary" : "primary"}
                onClick={() => this.setState({ error: null, saving: false, savedMsg: undefined, saveError: undefined, confirmReload: false })}
              >
                Try again
              </Button>
              <Button variant="ghost" onClick={() => this.handleReload()}>
                Reload
              </Button>
            </div>
            {this.state.confirmReload && (
              <div role="alert" className="rounded-[var(--radius-control)] border border-warn/30 bg-warn-soft p-3 text-xs text-warn">
                <p>
                  This session isn&apos;t kept on this device. Reloading now will discard any edits you haven&apos;t
                  saved to a file. Download a backup first, or confirm to reload anyway.
                </p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <Button variant="secondary" onClick={() => this.handleReload()}>
                    Discard unsaved work and reload
                  </Button>
                  <Button variant="ghost" onClick={() => this.setState({ confirmReload: false })}>
                    Cancel
                  </Button>
                </div>
              </div>
            )}
            {this.state.savedMsg && (
              <p className="text-sm text-ok" role="status">
                {this.state.savedMsg}
              </p>
            )}
            {this.state.saveError && (
              <p className="text-sm text-danger" role="alert">
                {this.state.saveError}
              </p>
            )}
            <details className="border-t border-rule pt-3 text-xs text-muted">
              <summary className="cursor-pointer text-ink-2">Technical details</summary>
              <p className="mt-2 break-words font-mono text-ink-2">{detail}</p>
            </details>
          </Card>
        </main>
      </div>
    );
  }
}
