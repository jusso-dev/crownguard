# The `.crownguard.json` file format

A saved assessment is one JSON object. It is written by **Save file** (or Ctrl/⌘ S) and read by **Open file**. Nothing
is sent anywhere: the file is the whole of your data, and you choose where it lives.

- Published JSON Schema: [`public/schema/crownguard-assessment.v7.json`](../public/schema/crownguard-assessment.v7.json),
  generated from the same [Zod schema](../src/format/schema.ts) the app validates with.
- Every saved file carries a `$schema` key pointing at it, so editors and other tools can pick it up automatically.
- Earlier schema documents (such as [schema 6](../public/schema/crownguard-assessment.v6.json) and
  [schema 5](../public/schema/crownguard-assessment.v5.json)) remain published unchanged so existing files' schema links
  keep working. Future format bumps retain previously published schemas.
- Migrations live in [`src/format/migrations.ts`](../src/format/migrations.ts); one step per version, in order.

## Reading a file safely

`parseAssessment` (`src/format/parse.ts`) is the only place that turns untrusted JSON into an assessment. The
**Open file** flow, the progress saved in the browser and the headless CLI all go through it, so a file behaves the same
however it arrives.

| What the file says | What happens |
| --- | --- |
| `schemaVersion` is this build's, or lower | Migrated forward, then validated. |
| `schemaVersion` is higher than this build's | "Saved by a newer version of crownguard" warning, with **Open read-only**. Nothing is written back: not to the file, not to this browser's progress. Reload to update crownguard first. |
| No `schemaVersion` and no `version: 1` | Refused: not a crownguard assessment. |
| Fails validation | Refused, with up to five problems listed by path (`org.name: Invalid input: expected string, received number`). |

Two rules keep data safe when an older build reads a newer file:

- **Unknown fields are kept, never stripped.** The top level, each entry in `actions`, the `soc` block and the `aiRegister` block
  (including its entries) are loose objects. Opening a file with fields this build has never heard of and re-saving it leaves those
  fields exactly as they were, and says so.
- **Answers to questions that are gone are kept, never deleted.** If an answer names a question this build no longer
  asks, it moves to `orphans` with its note and is reported, so it survives into the next save.

The same checks run against the progress kept in the browser, which is just as untrusted. When it can't be read it is
moved aside rather than deleted, and the app offers a copy to download. If an unexpected UI render error occurs, the
top-level `ErrorBoundary` recovery screen lets you download your in-memory assessment as a `.crownguard.json` backup
(encrypted with your active session passphrase when set; disabled for locked envelopes and read-only newer-schema files).

## Size limits, encoding and passphrase encryption

- **32 MiB UTF-8 byte limit.** Opening or saving a `.crownguard.json` file in the web or desktop app (and loading a
  baseline for comparison on the Review step) enforces an inclusive **32 MiB (33,554,432 UTF-8 byte)** limit
  (`src/imports/limits.ts`, matching `MAX_VALUE_BYTES` in `src-tauri/src/commands.rs`). Both raw file size and exact
  UTF-8 byte length are checked so a file saved by the app can always be reopened. If a crash-recovery backup from
  `ErrorBoundary` exceeds 32 MiB, raw recovery data can still be downloaded with a warning that oversized notes or
  logos must be trimmed before reopening it directly in crownguard.
- **Leading UTF-8 BOM.** Assessment files may begin with a UTF-8 byte order mark (`\uFEFF`, as Windows PowerShell
  writes); it is stripped after byte limits are checked.
- **Optional passphrase envelope.** When a session passphrase is set, **Save file** (and local autosave) writes a
  versioned WebCrypto envelope instead of plaintext JSON:
  `{ crownguardEncrypted: 1, kdf: "PBKDF2-SHA-256", iterations: 600000, salt, iv, ciphertext }` (AES-256-GCM with a
  fresh random salt and IV on every save). Opening or comparing against an encrypted file prompts for its passphrase and
  decrypts strictly in memory. The headless CLI and terminal app refuse encrypted files until an unencrypted copy is
  saved from the web or desktop app.

## Fields

| Field | Type | Notes |
| --- | --- | --- |
| `$schema` | string | Written on save. Points at the published JSON Schema for this format. |
| `schemaVersion` | integer | File format version. **7** is current. |
| `mode` | string | `"ai-register"` or `"soc"` for a standalone flow. Omitted, and meaning the full crown-jewel assessment, otherwise. |
| `savedBy` | object | `{ app, appVersion, contentHash?, savedAt }`. Who wrote the file, and the digest of the questions they saved against. For support and debugging. |
| `org` | object | Organisation profile: `name`, `abn?`, `sector`, `size`, `jurisdiction`, `regulations`. |
| `platforms` | string[] | Platform ids in scope, e.g. `["microsoft"]`. |
| `modules` | object | Enabled optional module ids per platform. |
| `licence` | object | Licence tier id per platform. |
| `jewels` | object[] | Crown jewels: id, name, platform, asset type, description, classification, `dsl?`, confidentiality/integrity/availability (1–5), regulations, exposures, business processes. |
| `answers` | object | Question id to `yes` / `partial` / `no` / `unknown` / `na`. |
| `notes` | object | Question id to note. At most 4000 characters each. |
| `orphans` | object | Answers and notes whose question is no longer asked. `{ answer?, note? }` per question id. |
| `actions` | object | Optional plan for closing open controls: `{ owner?, due? }` per question id, with `due` as `YYYY-MM-DD`. Planning only; never changes a score. |
| `ismBaseline` | string | Optional ISM baseline shown in the report: `NON_CLASSIFIED`, `OFFICIAL_SENSITIVE` or `PROTECTED`. Annotates which findings touch controls in that baseline and adds a summary count; never changes a score. |
| `essentials` | object | Optional ASD Essentials section in the report: `{ chapter: "enterprise-it" | "cloud" }`. Adds indicative per-domain effectiveness ratings beside the Essential Eight; never changes a score. |
| `branding` | object | `logoDataUrl?`, `logoBackdrop?`, `primary`, `accent`, `marking`, `preparedBy`, `preparedFor`. |
| `evidence` | object | Scan evidence per question id, from an optional automated import. Carries the scanner (`tool`, `toolVersion`), the `account` it covered, and per check a `count` ("3 of 41 resources failing") and up to ten `examples`. |
| `imports` | object[] | One row per scan import: source, `toolVersion?`, tenant, scanned at, imported at, answers applied. |
| `soc` | object | Optional SOC maturity self-assessment: `answers`, `notes?`, `outOfScope`, `targets?`, `provider?`, `workbook?` (imported official SOC-CMM `.xlsx` data), `legacyWorkbook?` (any custom v6 `soc.workbook` extension preserved on migration). |
| `aiRegister` | object | Optional AI use-case register: `entries`, plus `createdAt?`, `lastSharedWithDta?` and `dateConfirmation?` for the DTA's dates. Entries may set `groupOf` when they're parts of one product, and `foundBy` when the consent import (shadow AI discovery) created them. |
| `progress` | object | Where you were: `step`, `section?`, `socSection?`, `aiSection?`, `layout?`. |
| `createdAt`, `updatedAt` | string | ISO 8601 timestamps. |

Anything else in the file is allowed and is carried through unchanged.

## Changelog

### 7 (current)

- `actions` records an owner and a due date against a control, for the roadmap in the report, workbook and CLI. Optional,
  so no version move: a build that has never heard of it carries it through a re-save untouched. An entry stays in the
  file after its control is answered Yes, but is only shown while the control is open.
- Added `"soc"` to `mode` for the standalone five-step SOC maturity flow and optional `soc.workbook` for exact scores,
  targets, profile details, NIST CSF alignment and comments imported from an official SOC-CMM `.xlsx` workbook.
  The version moved because `mode` is a closed list (so schema 6 builds recognise a standalone SOC file as newer
  instead of damaged). If a schema 6 file stored an unrelated custom extension under `soc.workbook`, the `6 → 7`
  migration moves it to `soc.legacyWorkbook` so it survives unchanged.

### 6

- An evidence check id may now be up to 200 characters, where it was 80. Two check ids Prowler (AWS) reports are 83
  characters: an earlier build wrote them into the file but then refused to reopen it. A schema 5 file holding a longer
  id like that now opens. An importer shortens anything over 200 characters (ending it in `…`) and says so. Nothing to
  migrate. The version moved because a schema 5 build refuses an id over 80. Older builds recognise schema 6 files
  as newer and offer read-only access only when their contents still fit the older schema.

### 5

- AI register usage patterns: `strategic-support`, `workflow-automation` and `coding`, the three that version 2.1 of
  the DTA's Policy for the responsible use of AI in government added to its classification system (Appendix D).
  Nothing to migrate, as every schema 4 value is still valid. The version moved because an entry's `usagePatterns` is
  a closed list: a schema 4 build would refuse a file that used a new pattern, so it now sees the file as newer and
  opens it read-only instead.

### 4

- `essentials` records the optional ASD Essentials section and its chapter (`enterprise-it` or `cloud`). Optional and
  presentational like `ismBaseline`, so no version move: a build that has never heard of it carries it through a
  re-save untouched, and a file without it reports exactly as before.
- `mode` records which flow the assessment runs in: `"ai-register"` for the standalone AI use-case register with its
  own step list and its own PDF, absent and meaning the full crown-jewel assessment otherwise. Optional and on the
  loose top-level object, so no version move: older builds open a register file in the full assessment and carry the
  field through a re-save untouched.
- AI register dates: `aiRegister.createdAt`, `lastSharedWithDta` and `dateConfirmation`, and `groupOf` on an entry for
  use cases that are parts of one general-purpose AI. All optional.
- The register block and its entries are now loose objects like the top level. From here on the version moves when a
  field changes meaning or becomes required, **not** when an optional one is added: added fields survive a re-save in
  a build that has never heard of them.
- `foundBy` on an entry, set when the consent import (shadow AI discovery) created it. Optional, so no version move:
  it's recorded, never an answer, and only the entry's own fields are saved; the import's user names and email
  addresses are counted and dropped before anything reaches the file.
- `ismBaseline` records the optional ISM baseline shown in the report (`NON_CLASSIFIED`, `OFFICIAL_SENSITIVE` or
  `PROTECTED`). Optional and presentational (it annotates which findings touch the baseline's controls and adds a
  summary count, never changing a score), so no version move, and a build that has never heard of it carries it
  through a re-save untouched.

### 3

- Scan provenance: `tool`, `toolVersion` and `account` on each piece of evidence, `count` and `examples` on each check,
  and `toolVersion` on each import. All optional. The version moved rather than the fields simply appearing, because an
  older build reading a file that had them would strip them on save; the newer-file guard stops that.

### 2

- `schemaVersion` replaces the bare `version: 1` marker. A file with `version: 1` is treated as format 1 and migrated
  up on open; the old key is dropped on the next save.
- `savedBy` records who wrote the file and when.
- `$schema` links to the published JSON Schema.
- `orphans` holds answers for questions that have since been retired.
- Unknown fields are preserved rather than stripped.

### 1 (superseded)

The launch format. Every saved file claimed `version: 1`, unknown keys were stripped on save, and there was no way to
tell a file saved yesterday from one saved a year earlier.

## For other tools

If you write `.crownguard.json` files yourself (the Hermes `crown-jewel-risk-assessor` profile does):

1. Set `schemaVersion: 7` and fill in `savedBy`.
2. Validate against the published JSON Schema before writing.
3. Don't drop fields you don't recognise. crownguard keeps them, so keep them too.

## SOC report sets

**Save this set** on the Combine SOC-CMM assessments screen writes a different file, marked by
`"crownguardSocReport": 1`. It holds the report's organisation, branding, view (`teams` or `time`) and introduction, and
for each assessment its name, date, context and `soc` scores in the same form as above. Nothing else is copied from the
files the scores came from: no crown jewels, answers or notes about other controls. It isn't encrypted, even when a file
it was made from was. The format is in `src/format/socGroup.ts`.
