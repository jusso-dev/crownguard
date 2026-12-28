import { realpathSync, statSync } from "node:fs";
import { basename, extname } from "node:path";

/** File types crownguard reads or writes. A name ending in anything else (or nothing) is the caller's choice. */
const KNOWN = new Set([".json", ".csv", ".xlsx", ".docx", ".pdf", ".html", ".htm", ".md", ".txt"]);

/** The same file on disk, however each path is written: relative, through a link, or in another case. */
function sameFile(a: string, b: string): boolean {
  const x = statSync(a, { throwIfNoEntry: false });
  const y = statSync(b, { throwIfNoEntry: false });
  return !!x && !!y && x.ino === y.ino && x.dev === y.dev;
}

/** The file a path leads to, which for a link is what gets replaced. The path itself when nothing is there yet. */
function target(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/**
 * Why an export can't go to this path, or undefined when it can. It never replaces a file the command read, which could
 * be the only copy of the assessment, and never puts one kind of file under another kind's name.
 */
export function badOutput(path: string, readFrom: string[], extensions?: string[]): string | undefined {
  if (readFrom.some((source) => sameFile(source, path))) return `${path} is a file this command reads, so writing there would replace it. Choose another file name.`;
  const wrong = (p: string) => {
    const ext = extname(p.trim()).toLowerCase();
    return KNOWN.has(ext) && !extensions?.includes(ext);
  };
  const real = target(path);
  if (extensions && !wrong(path) && wrong(real)) return `${path} leads to ${basename(real)}, a different kind of file, so writing there would replace it. Choose another file name.`;
  if (extensions && wrong(path)) return `${basename(path)} would hold the wrong kind of file. Use a name ending in ${extensions.filter((e) => e !== ".htm").join(" or ")}.`;
  return undefined;
}
