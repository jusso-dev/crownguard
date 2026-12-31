# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- ScubaGoggles imports now remind assessors to check [Google Vault retention](https://knowledge.workspace.google.com/vault/getting-started/supported-services-and-data-types)
  separately when a scan includes [Gemini app history checks](https://github.com/cisagov/ScubaGoggles/blob/v1.1.0/scubagoggles/baselines/gemini.md).
  The reminder also appears in the evidence and reports. Suggested answers and scores are unchanged.
- Updated the [Information Security Manual to December 2026](https://github.com/AustralianCyberSecurityCentre/ism-oscal/releases/tag/v2026.12.18).
  Removed 64 references to rescinded controls across 36 questions, removed two references to the stricter
  daily discovery requirement and linked six daily scanning checks to ISM-2202. ISM baseline counts can
  change. Scores, Essential Eight maturity results and saved answers are unchanged.

### Fixed

- MS-ID-005 now explains how to check [both authentication flows](https://learn.microsoft.com/en-us/entra/identity/conditional-access/policy-block-authentication-flows).
  The [Microsoft-managed device code policy](https://learn.microsoft.com/en-us/entra/identity/conditional-access/managed-policies)
  alone does not establish that authentication transfer is blocked. The guidance also covers
  [Teams device exceptions](https://learn.microsoft.com/en-us/entra/identity/conditional-access/policy-teams-devices-device-code-flow).
- Updated five Google Workspace questions to distinguish [Gemini app access and history](https://knowledge.workspace.google.com/admin/generative-ai/gemini-app/turn-the-gemini-app-on-or-off)
  from [Gemini in Workspace features](https://knowledge.workspace.google.com/admin/generative-ai/workspace-with-gemini/manage-access-to-gemini-features-in-workspace-services).
  Clarified which privacy terms apply, how to check [connected apps](https://knowledge.workspace.google.com/admin/generative-ai/gemini-app/turn-google-apps-in-gemini-on-or-off)
  and why [existing public links](https://knowledge.workspace.google.com/admin/generative-ai/gemini-app/turn-conversation-sharing-on-or-off)
  still need attention after sharing is disabled. Scores and saved answers are unchanged.
- Clarified how to check [Azure Backup immutability](https://learn.microsoft.com/en-us/azure/backup/backup-azure-immutable-vault-concept)
  for the full retention period in MS-AZ-005 and MS-BCK-004. Both questions now explain what to verify
  before locking a vault and cite Microsoft's [soft delete guidance](https://learn.microsoft.com/en-us/azure/backup/secure-by-default).
  Scores and saved answers are unchanged.
- Source watch no longer marks the [Microsoft Purview overview](https://learn.microsoft.com/en-us/purview/data-security-posture-management-learn-about)
  as retired because a notice lists integrations that lost support. It still checks the notice for changes and deadlines.
- Source watch now ignores dates and retirement notices marked as deleted or struck out in HTML when
  checking deadlines. It still checks replacement dates and tracks the full text for page changes.
- Clarified how to assess legacy email sign-ins and SMTP AUTH in Microsoft 365. POP, IMAP and SMTP AUTH
  [support OAuth](https://learn.microsoft.com/en-us/exchange/clients-and-mobile-in-exchange-online/deprecation-of-basic-authentication-exchange-online).
  Microsoft now [plans to disable Basic authentication for SMTP AUTH by default](https://techcommunity.microsoft.com/blog/exchange/exchange-online-smtp-auth-basic-authentication-deprecation-timeline/4489835)
  for existing tenants at the end of January 2027. Scores and saved answers are unchanged.

## [1.0.0] - 2026-11-21

### Added

- **Guided crown-jewel risk assessment wizard**: browser-first self-assessment covering Microsoft 365 and Entra ID (including nonprofit licence tiers), Google Workspace, and Amazon Web Services, plus optional Azure and Google Cloud security posture modules.
- **Crown-jewel discovery and risk scoring**: guided prompts across identity plane, privileged access, business data, collaboration and email, endpoints, cloud infrastructure, and AI assistants, with confidentiality, integrity, and availability impact ratings, exposures, regulatory obligations, 5x5 impact x likelihood scoring, control posture and confidence metrics, and an effort-weighted 30/60/90-day remediation roadmap.
- **Vendor-grounded control catalogue**: YAML-driven control questions citing Microsoft Learn, Google Workspace Admin Help, Google Cloud, Azure, and AWS guidance, with plain-language rationale, remediation steps, licence notes, and mandatory justifications for controls marked N/A.
- **Framework and standards alignment**:
  - Indicative ASD Essential Eight maturity assessment.
  - Optional ASD Essentials assessment (Enterprise IT and Cloud chapters) rated per domain and principle alongside the Essential Eight.
  - Australian Government Information Security Manual (ISM, September 2026 OSCAL catalogue) control mappings with an optional baseline picker (`NON_CLASSIFIED`, `OFFICIAL: Sensitive`, `PROTECTED`).
  - Department of Home Affairs Industry Data Classification Framework (IDCF) Data Security Levels (DSL-0 to DSL-5+) and Rule 2 checks per tagged crown jewel.
  - CIS Foundations Benchmarks, NIST CSF 2.0, Microsoft Cloud Security Benchmark, and AWS Foundational Security Best Practices mappings.
- **Optional SOC maturity assessment**: 37 plain-language questions aligned to the five domains and 27 aspects of the SOC-CMM v2.4 model, with explicit maturity (0-5) and technology/service capability (0-3) level descriptions, customisable targets, out-of-scope exclusions, radar visualisations, and prioritised gap guidance.
- **Optional AI use-case register and standalone mode**:
  - Register covering the Digital Transformation Agency (DTA) Standard for accountability fields, Policy for the responsible use of AI in government v2.1 (including the three v2.1 usage patterns), impact assessment guidance, agentic AI addendum, and ASD agentic AI guidance.
  - Up to 22 context-aware readiness questions tailored by oversight model, access level, and data handled, with crown-jewel linking and suggested exposure updates.
  - Standalone five-step AI register only flow (`#/ai-register`) with its own branded PDF report and a lossless upgrade path to a full assessment.
  - In-browser CSV and XLSX exports placing the DTA's minimum register fields first, plus an About sheet with key dates, caveats, and sources.
  - Shadow AI and OAuth app consent discovery via Microsoft Graph and Google Workspace OAuth grant imports.
- **Automated scan importers**: shared importer framework pre-filling decisive control answers with per-check evidence, resource counts, examples, and scanner provenance for M365-Secure (Microsoft 365, 59 questions), Prowler CSV and JSON-OCSF (AWS, 56 questions; Azure, 33 questions), and ScubaGoggles (Google Workspace, 33 questions, reading policy results only).
- **Branded PDF report generation**: in-browser (Web Worker) and Node PDF rendering with organisation logo, ABN check-digit validation, custom hex colours with contrast checks, protective markings, point-in-time and last-edited timestamps, executive summary, 5x5 risk heatmap, crown-jewel and risk registers, findings, N/A justifications, 30/60/90-day roadmap, framework alignment, and optional SOC maturity and AI register sections.
- **Versioned save format (schema v6)**: self-contained `.crownguard.json` format with published JSON Schema (`public/schema/crownguard-assessment.v6.json`), automatic migrations from v1-v5 files, read-only handling for files saved by newer builds, preservation of unknown fields, and `orphans` tracking for retired questions.
- **Offline Tauri v2 desktop app**: cross-platform desktop application for macOS, Windows, and Linux (`src-tauri/`) with local SQLite persistence, native file dialogs, `.crownguard.json` file associations, optional update checks, and a signed desktop release workflow (`desktop-release.yml`) producing installers, `SHA256SUMS`, detached Linux GPG signatures, and build provenance attestations.
- **Headless CLI**: offline Node CLI (`pnpm cg`) supporting `catalogue`, `new`, `import`, `score`, `render`, `ai-register export`, `migrate`, and `validate` for consulting workflows, CI, and automation.
- **Accessibility and responsive design**: targets WCAG 2.2 Level AA across wizard steps and mobile viewports (390px), with automated axe, keyboard navigation, focus, target size, reflow, and contrast checks in CI (manual screen-reader passes and tagged PDF output remain open; see `docs/accessibility.md`).
- **Automated guidance maintenance**: nightly source watch (`source-watch.yml`) tracking cited guidance pages for moves, retirements, broken links, and new content, plus nightly guidance updates (`guidance-update.yml`) refreshing ISM controls and Prowler/ScubaGoggles check mappings from upstream releases.

### Security

- **Zero-backend privacy model**: all assessment data stays on the user's device with no backend, accounts, analytics, remote fonts, or CDNs, and no outbound network calls from the web app or CLI (in the desktop app, network traffic only occurs if the user enables optional update checks, or when opening an external HTTPS link in the default browser).
- **Browser data protection**: optional WebCrypto passphrase encryption (PBKDF2-SHA-256 and AES-GCM) for autosave and saved files, in-memory no-persistence mode, one-click browser storage wipe, coalesced protected autosaves, and protected recovery backups.
- **Input hardening**: bounded byte and record limits for scan and OAuth consent imports in both browser and CLI, plus automatic redaction of account email addresses in imported scanner evidence.
- **Hardened build and desktop runtime**: strict Content Security Policy with Trusted Types, minimal Tauri capability policy guarded by `pnpm check:desktop`, enforced source layer boundaries, SHA-pinned GitHub Actions with minimal permissions, build provenance attestations for GitHub Pages deployments, CodeQL, dependency review, and OpenSSF Scorecard.

[Unreleased]: https://github.com/jusso-dev/crownguard/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/jusso-dev/crownguard/releases/tag/v1.0.0
