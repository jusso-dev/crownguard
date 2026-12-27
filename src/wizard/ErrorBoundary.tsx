import { Component, type ErrorInfo, type ReactNode } from "react";
import { contentHash } from "../content/catalogue";
import type { Assessment } from "../format/schema";
import { toEncryptedSaveFile, toSaveFile } from "../format/saveFile";
import { platform } from "../platform";
import { fileNames } from "./files";
import { modeOf } from "./flow";
import { getSessionPassphrase, hasLockedEnvelope } from "./sessionSecrets";
import { hasProgress, useStore } from "./store";
import { Button, Card } from "./ui";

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
}

/**
 * Top-level error boundary so an unexpected render failure never leaves a blank window or strands unsaved work.
 * Offers a local backup download (encrypted if a session passphrase is active), retry, and reload.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null, saving: false };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("crownguard: unexpected UI error", error, info.componentStack);
  }

  private async downloadBackup() {
    if (this.state.saving) return;
    this.setState({ saving: true, savedMsg: undefined, saveError: undefined });
    try {
      const a = useStore.getState().assessment;
      const { filename, text, encrypted } = await buildRecoveryPayload(a, contentHash, getSessionPassphrase());
      const result = await platform.saveAs(filename, text, "application/octet-stream");
      if (result === "cancelled" || result === "failed") {
        this.setState({ saving: false });
        return;
      }
      this.setState({
        saving: false,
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

  render() {
    if (!this.state.error) return this.props.children;
    let canBackup = false;
    try {
      canBackup = !hasLockedEnvelope() && hasProgress(useStore.getState().assessment);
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
                onClick={() => this.setState({ error: null, saving: false, savedMsg: undefined, saveError: undefined })}
              >
                Try again
              </Button>
              <Button variant="ghost" onClick={() => window.location.reload()}>
                Reload
              </Button>
            </div>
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
