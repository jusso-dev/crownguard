# Headless CLI

`pnpm cg` runs crownguard from Node with no browser and **no network**. It only reads local content YAML and the files you pass. Branding for PDFs comes from the assessment file.

```sh
pnpm install
pnpm cg --help
```

## Exit codes

| Code | Meaning |
|------|---------|
| 0 | Success |
| 1 | Invalid input (bad args or unknown options, unreadable or invalid assessment/scan, a file that would be overwritten) |
| 2 | Content error (catalogue YAML failed to load) |
| 3 | Unexpected failure |

Machine-readable JSON goes to **stdout**. Human messages go to **stderr**. Assessment and scan files may start with a UTF-8 byte order mark (as PowerShell writes them); it is ignored. Passphrase-encrypted assessment files are refused with exit 1; open them in the web or desktop app and save an unencrypted copy first.

## Safe file writes

All file-writing commands except `cg render` (`catalogue --out`, `new`, `import`, `diff --out`, `risk-register export`, `ai-register export`, `ai-register import-consent`, `soc import`, `soc export` and `migrate --out`) use atomic, restrictive (`0600`) writes (`src/cli/readScanFile.ts`). When overwriting is not allowed (for example `new`, `diff --out`, `soc import --out` or `ai-register import-consent --out` without `--force`), files are created exclusively (`wx`, mode `0600`) so existing files are never clobbered. When overwriting or updating in place, output is written to a `0600` sibling temporary file, the existing destination's permissions and group are preserved on POSIX when present (group access is dropped if the group can't be), a link is followed and kept, and the file is atomically renamed into place so a mid-write error leaves the existing file intact without widening access. (`cg render` writes PDFs through `@react-pdf/renderer`'s file writer. Its `.html` output uses the same atomic write as the other commands, replacing an existing file as it does for a PDF.)

`diff --out`, `render`, `risk-register export`, `ai-register export` and `soc export` never write over a file they are reading, whatever flags are passed. The exports and `render` also refuse a name that ends in another file type, such as `render a.crownguard.json report.docx`. A name with no extension is accepted.

## Commands

### Catalogue

```sh
pnpm cg catalogue --platform microsoft --out catalogue.json
pnpm cg catalogue   # JSON on stdout
```

### New assessment

```sh
pnpm cg new --org "Riverbend Health" --platforms microsoft,aws --out riverbend.crownguard.json
```

Refuses to replace an existing file (the default `--out` is `assessment.crownguard.json`); pass `--force` to overwrite it.

### Import a scan

Uses the importer registry (`--tool auto|m365-secure|prowler|scubagoggles`, default `auto`; pass `--overwrite` to replace existing answers and `--licence` to apply a detected licence tier). Writes the assessment back in place. A file saved by a newer crownguard (a higher `schemaVersion`) is refused with exit 1 rather than rewritten as this build's schema, which would drop what the newer build added.

Scan input must be a regular file (a symlink to one is allowed). Limits are inclusive: **8 MB (8,000,000 source bytes and UTF-8 bytes of decoded text)** and **50,000 raw input records**, with **5,000 findings for M365-Secure**. CSV counts nonblank logical data rows, excluding the header; quoted newlines stay in one row. JSON counts Prowler findings or ScubaGoggles controls, including duplicate, unmapped and blank-ID records. Either excess rejects the whole import with exit 1 and no success JSON; the assessment stays unchanged, including with `--overwrite --licence`. BOM bytes count towards the source limit before removal.

Use a smaller scoped scanner export or a compact equivalent export if refused. The byte cap can be reached well before the record cap, especially with OCSF or Scuba `Raw` data. Importing manually split files does not recombine checks across those files and can change assessment meaning. These bounds do not guarantee a particular processing time. The browser applies the same scan limits before reading files. Consent imports use 8 MB across the entire selected set of Graph files, with 50,000 combined grants/service principals, or 50,000 raw Google CSV rows.

```sh
pnpm cg import riverbend.crownguard.json ./scan.json --tool auto --licence
pnpm cg import riverbend.crownguard.json ./prowler.csv --tool prowler --overwrite
```

The JSON result counts what was `applied` and lists what the scan left open: `needReview` has the questions its checks couldn't settle, and `unmappedFailing` has the failing checks no question covers. A summary on stderr says the same, and how many answers aren't scored yet because the assessment has no crown jewel for them.

### Score

```sh
pnpm cg score riverbend.crownguard.json                 # JSON (default)
pnpm cg score riverbend.crownguard.json --format text
```

JSON includes posture, risks, domains, Essential Eight blockers, roadmap (with each action's `owner` and `due` when recorded), and SOC / IDCF / AI register summaries when present.
When the assessment has `essentials: { chapter }` set, it also has an `essentials` object: per domain the phases,
`percentage` (null when nothing was assessed), `counts` for each rating including `not-assessed`, and each
principle's rating and actions, plus `gaps` with ASD's transition `gapAnalysisFinding` per principle. The text
format adds a line such as `Essentials (enterprise-it, indicative): BS=50% (FE 0, PE 2, NE 0, NA 1), ...`. All of
it is indicative and none of it is calculated from Essential Eight levels.

### Compare two assessments

Compare an earlier baseline `.crownguard.json` file with a later one to track posture movement, crown-jewel risk changes, closed gaps, regressions, Essential Eight shifts, and SOC or AI register deltas. `--format` accepts `json` (default), `text` or `markdown`. Pass `--out` to write the formatted output to a file (prints `{ out, format }` JSON on stdout and requires `--force` to replace an existing file):

```sh
pnpm cg diff q1.crownguard.json q2.crownguard.json                                   # JSON (default)
pnpm cg diff q1.crownguard.json q2.crownguard.json --format text
pnpm cg diff q1.crownguard.json q2.crownguard.json --format markdown --out diff.md
```

When the earlier file had an owner or a due date on any open control, the comparison adds `plan`: which of those actions
are now closed, still open (with their current owner and due date, and whether they are overdue today) or no longer in
scope.

### Render a report

```sh
pnpm cg render riverbend.crownguard.json report.pdf
pnpm cg render riverbend.crownguard.json ai-register.pdf --kind ai-register
# Requires an assessment with SOC maturity answers (from the SOC step or an imported SOC-CMM workbook):
pnpm cg render soc-assessment.crownguard.json soc-maturity.pdf --kind soc
```

Without `--kind`, a file made for SOC maturity or the AI register alone (such as one from `cg soc import --out`) renders
that report, and any other file renders the full one.

The PDF isn't tagged for screen readers. Give an `.html` file name to write an accessible web page instead, the same one the Report step downloads:

```sh
pnpm cg render riverbend.crownguard.json report.html
pnpm cg render riverbend.crownguard.json ai-register.html --kind ai-register
pnpm cg render soc-assessment.crownguard.json soc-maturity.html --kind soc
```

### Risk register export

Export the crown-jewel risk register (CSV) or multi-sheet workbook with risk register, 30/60/90-day remediation roadmap and scoring summary, plus a "Not applicable" sheet when the assessment has justified N/A controls (XLSX). The assessment must include at least one crown jewel on its selected platforms:

```sh
pnpm cg risk-register export populated.crownguard.json --format csv --out risk-register.csv
pnpm cg risk-register export populated.crownguard.json --format xlsx --out risk-register.xlsx
```

### AI register export and consent import

Export an assessment's AI use-case register as CSV or XLSX:

```sh
pnpm cg ai-register export riverbend.crownguard.json --format csv --out register.csv
pnpm cg ai-register export riverbend.crownguard.json --format xlsx --out register.xlsx
```

Classify a Microsoft Graph OAuth consent export (1 or 2 JSON files) or Google Workspace OAuth log CSV offline (user identities are counted and dropped). Run without `--into` or `--out` to inspect the classified inventory as JSON, or pass `--out` (creates a standalone `"ai-register"` assessment, with optional `--org`) / `--into` (merges into an existing assessment, refusing newer-schema files) to add matched apps (`--include known` by default, or `high-reach` / `all`) as third-party AI connectors. Previously imported entries are deduplicated by name and total register entries are capped at 200. An `--out` path naming the same file as `--into` is updated in place; other existing `--out` files need `--force`:

```sh
pnpm cg ai-register import-consent grants.json service-principals.json
pnpm cg ai-register import-consent oauth-log.csv --into riverbend.crownguard.json
pnpm cg ai-register import-consent grants.json --org "Riverbend Health" --include high-reach --out ai-register.crownguard.json
```

### SOC workbook import and report exports

Import an official SOC-CMM Excel workbook (`.xlsx`, up to 25 MB / 25 MiB archive size, regular file or symlink to a regular file, with streaming zip-bomb bounds) into a standalone SOC assessment (`--out`, with optional `--org`) or merge it into an existing assessment (`--into`, updated in place unless a different `--out` is given; an `--out` path naming the same file as `--into` is updated in place). Refuses to rewrite a newer-schema file or replace another existing `--out` file without `--force`, and warns on stderr if all in-scope scores read as `0` (for workbooks edited outside Excel without cached formula values):

```sh
pnpm cg soc import soc-cmm.xlsx --org "Riverbend Health" --out soc-assessment.crownguard.json
pnpm cg soc import soc-cmm.xlsx --into riverbend.crownguard.json
```

Export an executive SOC Word (`.docx`) report, aspect profile CSV, or multi-sheet XLSX workbook (aspect profile, domain summary, summary metadata, plus improvement priorities and NIST CSF alignment sheets when present) from any assessment with SOC maturity answers:

```sh
pnpm cg soc export soc-assessment.crownguard.json --format docx --out soc-maturity.docx
pnpm cg soc export soc-assessment.crownguard.json --format csv --out soc-maturity.csv
pnpm cg soc export soc-assessment.crownguard.json --format xlsx --out soc-maturity.xlsx
```

Combine several SOC-CMM assessments in one executive report, as a PDF, Word file or accessible web page (`.html`). Give it official workbooks,
assessments with SOC answers, or both:

```sh
pnpm cg soc combine sydney.xlsx perth.xlsx retail.crownguard.json --org "Riverbend Health" --out soc-report.pdf
pnpm cg soc combine march-2025.xlsx november-2026.xlsx --view time --out progress.docx
```

`--view teams` (the default) compares them side by side in the order given. `--view time` puts one SOC's assessments in
date order and needs a date for each. To add an introduction and context, write a report set, fill it in with the web app
(**Combine SOC-CMM assessments**, then **Add files**) or by hand, and combine that:

```sh
pnpm cg soc combine sydney.xlsx perth.xlsx --out soc-set.json
pnpm cg soc combine soc-set.json --out soc-report.pdf
```

A set (`.json`) is never replaced without `--force`, because it can hold text someone wrote. The command prints
`{ out, view, assessments }`, with each assessment's name and date.

### Migrate

Writes migrated JSON to stdout unless `--out` is set. Never overwrites the input without `--out`, and refuses files from a newer `schemaVersion` with exit 1.

```sh
pnpm cg migrate old.crownguard.json --out current.crownguard.json
pnpm cg migrate old.crownguard.json > current.crownguard.json
```

### Validate

Validates against schema 7 (migrating older files in memory first; newer-schema files are also checked against this build's schema). Prints `{ ok: true, schemaVersion }` on stdout, or `{ ok: false, issues }` with every Zod issue and path on stderr and exit 1 on failure.

```sh
pnpm cg validate riverbend.crownguard.json
```

## Using it from other tools

The CLI is the stable interface: its commands, JSON output and exit codes are what other tools should depend on. The modules behind it are internal. The file format lives in `src/format/`, scan import in `src/imports/`, scoring in `src/engine/` and PDF rendering in `src/report/`.

## Replacing the Hermes helper

The out-of-tree `cg-bot.tsx` copied into a pinned crownguard checkout can be retired. Point the Hermes `crown-jewel-risk-assessor` profile at a release tag and call `pnpm cg` instead of copying a helper script:

```sh
git clone https://github.com/jusso-dev/crownguard.git
cd crownguard && git checkout <release-tag>   # e.g. v1.1.0 when tagged
pnpm install
pnpm cg score assessment.crownguard.json
pnpm cg render assessment.crownguard.json report.pdf
```

Do not copy `cg-bot.tsx` into the tree. A follow-up PR in `jusso-dev/hermes-agent-profiles` should switch the skill to this flow once a release tag exists.
