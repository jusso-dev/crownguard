import type { AutosaveStore, FileSaver, Platform, SaveResult, SaveTo } from "./types";

/**
 * Trigger a browser download without leaving the page. The anchor is attached to the document (some browsers
 * ignore clicks on detached anchors) and JSON is sent as octet-stream so no browser opens it in the tab instead.
 */
export function download(filename: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

interface WritableFile {
  getFile?(): Promise<{ text(): Promise<string> }>;
  createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void> }>;
  name: string;
}
type SavePicker = (options: {
  suggestedName: string;
  types: { description: string; accept: Record<string, string[]> }[];
}) => Promise<WritableFile>;

/**
 * Saves the assessment as a file while keeping the user on the current screen.
 * Where the browser supports it, the first save asks for a location and later saves overwrite that same file
 * silently, like a document's Save. Elsewhere it falls back to a download.
 */
export function createFileSaver(): FileSaver {
  let handle: WritableFile | null = null;
  let written: string | undefined;

  return {
    reset() {
      handle = null;
      written = undefined;
    },
    get fileName() {
      return handle?.name;
    },
    // A file opened through <input type="file"> gives no handle to write back to.
    adopt() {},
    async save(suggestedName: string, contents: string, to: SaveTo = "same"): Promise<SaveResult> {
      const picker = (window as unknown as { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
      if (!picker) {
        download(suggestedName, contents, "application/octet-stream");
        return { kind: "downloaded", file: suggestedName };
      }
      const reused = handle !== null && to !== "elsewhere";
      if (handle && reused && to === "same") {
        // A file that can't be read has moved or gone, which the write below finds out and handles.
        const now = await handle.getFile?.().then((f) => f.text()).catch(() => undefined);
        if (now !== undefined && now !== written) return { kind: "changed", file: handle.name };
      }
      try {
        // Kept only once picked, so cancelling a copy leaves the first file as the one to save to.
        if (!handle || !reused)
          handle = await picker({
            suggestedName,
            types: [{ description: "crownguard assessment", accept: { "application/json": [".json"] } }],
          });
        const w = await handle.createWritable();
        await w.write(contents);
        await w.close();
        written = contents;
        return { kind: "saved", file: handle.name, reused };
      } catch (e) {
        if ((e as Error).name === "AbortError") return { kind: "cancelled" };
        // Permission revoked or file moved: forget it and fall back to a plain download.
        handle = null;
        download(suggestedName, contents, "application/octet-stream");
        return { kind: "downloaded", file: suggestedName };
      }
    },
  };
}

/** `localStorage` where the browser offers one. Some private windows and locked-down profiles throw on access. */
function localStore(): AutosaveStore | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/** The browser: localStorage, the page's file input, downloads. Behaviour is exactly the pre-desktop web app. */
export const webPlatform: Platform = {
  kind: "web",
  autosave: localStore,
  openFile: () => undefined,
  createFileSaver,
  saveAs: async (filename, data, type) => {
    download(filename, data, type);
    return "downloaded";
  },
  confirm: async (message) => window.confirm(message),
  watchAutosave: (changed) => {
    // `storage` fires only in the other tabs. A page brought back by the Back button missed any sent while it was away.
    window.addEventListener("storage", changed);
    window.addEventListener("pageshow", changed);
    return () => {
      window.removeEventListener("storage", changed);
      window.removeEventListener("pageshow", changed);
    };
  },
  autosaveError: () => undefined,
  listRecent: async () => [],
  onOpenRequest: () => () => {},
};
