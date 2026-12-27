/** Source limits, independent of the smaller saved-evidence display limits. Both bounds are inclusive. */
export const importLimits = { maxBytes: 8_000_000, maxAssessmentBytes: 32 * 1024 * 1024, maxRows: 50_000, m365MaxRows: 5_000 } as const;

export class ImportLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportLimitError";
  }
}

export function assertImportBytes(bytes: number, label = "scan"): void {
  if (bytes > importLimits.maxBytes)
    throw new ImportLimitError(`This ${label} exceeds the 8 MB (8,000,000 byte) limit; choose a smaller scoped export. Nothing was applied`);
}

export function assertAssessmentBytes(bytes: number): void {
  if (bytes > importLimits.maxAssessmentBytes)
    throw new ImportLimitError(
      `file is too large (${(bytes / (1024 * 1024)).toFixed(1)} MB; limit is 32 MB). Choose a crownguard assessment (.crownguard.json) file or trim oversized notes and logos.`,
    );
}

/** Check UTF-16 code units first, then exact UTF-8 bytes so save and open paths enforce the same limit. */
export function assertAssessmentText(text: string): number {
  assertAssessmentBytes(text.length);
  const bytes = new TextEncoder().encode(text).byteLength;
  assertAssessmentBytes(bytes);
  return bytes;
}

/** Check code units first so even the temporary UTF-8 encoding is bounded. Returns bytes for combined imports. */
export function assertImportText(text: string, label = "scan"): number {
  assertImportBytes(text.length, label);
  const bytes = new TextEncoder().encode(text).byteLength;
  assertImportBytes(bytes, label);
  return bytes;
}

export function assertImportRows(rows: number, maxRows: number = importLimits.maxRows, label = "scan", unit = "input records"): void {
  if (rows > maxRows)
    throw new ImportLimitError(`This ${label} exceeds ${maxRows.toLocaleString("en-AU")} ${unit}; choose a smaller scoped export. Nothing was applied`);
}

/** Remove a leading UTF-8 byte order mark (as Windows PowerShell writes) after byte limits have been checked. */
export const stripBom = (text: string): string => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
