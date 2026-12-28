import { statSync } from "node:fs";
import { basename, extname } from "node:path";

/** File types crownguard reads or writes. A name ending in anything else (or nothing) is the caller's choice. */
const KNOWN = new Set([".json", ".csv", ".xlsx", ".docx", ".pdf", ".html", ".htm", ".md", ".txt"]);

/** The same file on disk, however each path is written: relative, through a link, or in another case. */
function sameFile(a: string, b: string): boolean {
  const x = statSync(a, { throwIfNoEntry: false });
  const y = statSync(b, { throwIfNoEntry: false });
  return !!x && !!y && x.ino === y.ino && x.dev === y.dev;
}

/**
 * Why an export can't go to this path, or undefined when it can. It never replaces a file the command read, which could
 * be the only copy of the assessment, and never puts one kind of file under another kind's name.
 */
export function badOutput(path: string, readFrom: string[], extensions?: string[]): string | undefined {
  if (readFrom.some((source) => sameFile(source, path))) return `${path} is a file this command reads, so writing there would replace it. Choose another file name.`;
  const ext = extname(path.trim()).toLowerCase();
  if (extensions && KNOWN.has(ext) && !extensions.includes(ext)) return `${basename(path)} would hold the wrong kind of file. Use a name ending in ${extensions.filter((e) => e !== ".htm").join(" or ")}.`;
  return undefined;
}
