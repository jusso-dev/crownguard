# Progress log

## 31 December 2026

- [PR #169](https://github.com/jusso-dev/crownguard/pull/169) updated the lint tools to use minimatch 11.0.31 after the automated update failed. All 49 production files matched the previous build byte for byte. Next, review the Exchange Online guidance on SMTP AUTH and Basic authentication.
- [PR #171](https://github.com/jusso-dev/crownguard/pull/171) clarified how OAuth affects the legacy sign-in and SMTP AUTH questions and updated the [Exchange Online timeline](https://techcommunity.microsoft.com/blog/exchange/exchange-online-smtp-auth-basic-authentication-deprecation-timeline/4489835). Next, exclude superseded dates from source-watch alerts.
- [PR #173](https://github.com/jusso-dev/crownguard/pull/173) stopped superseded HTML dates from triggering source-watch deadline alerts while preserving page comparisons. Next, review the question mappings affected by [ASD’s December ISM release](https://github.com/AustralianCyberSecurityCentre/ism-oscal/releases/tag/v2026.12.18).
- [PR #177](https://github.com/jusso-dev/crownguard/pull/177) updated the [ISM catalogue](https://github.com/AustralianCyberSecurityCentre/ism-oscal/releases/tag/v2026.12.18) and reviewed 36 questions. All 389 remaining references point to active controls. Scores and Essential Eight tags are unchanged. Next, review the source watch’s retirement warning for Microsoft Purview.
- [PR #179](https://github.com/jusso-dev/crownguard/pull/179) cleared a false retirement warning for [Microsoft Purview](https://learn.microsoft.com/en-us/purview/data-security-posture-management-learn-about). Source watch still tracks changes and deadlines for the affected integrations. Next, check that the Azure Backup guidance covers the full retention period.
