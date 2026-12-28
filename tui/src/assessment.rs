//! The `.crownguard.json` file, read and written in the same format as the web app (schema 7), so a file can move
//! between the browser and the terminal. Fields the TUI doesn't edit (SOC answers, the AI register and its usage
//! patterns, scan evidence, owners and due dates, the ISM baseline, the ASD Essentials chapter, the logo, wizard progress and anything
//! newer) are carried through a save untouched.

use std::fs;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};

use anyhow::{Context, Result, anyhow, bail};
use chrono::{Datelike, NaiveDate};
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

/// File format version this build writes, as `SCHEMA_VERSION` in `src/format/schema.ts`.
pub const SCHEMA_VERSION: u64 = 7;
pub const SCHEMA_URL: &str = "https://jusso-dev.github.io/crownguard/schema/crownguard-assessment.v7.json";
pub const NOTE_MAX: usize = 4000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Answer {
    Yes,
    Partial,
    No,
    Unknown,
    Na,
}

impl Answer {
    pub fn label(self) -> &'static str {
        match self {
            Answer::Yes => "Yes",
            Answer::Partial => "Partial",
            Answer::No => "No",
            Answer::Unknown => "Unknown",
            Answer::Na => "N/A",
        }
    }
}

pub const CLASSIFICATIONS: [(&str, &str); 4] = [
    ("public", "Public"),
    ("internal", "Internal"),
    ("confidential", "Confidential"),
    ("highly-confidential", "Highly confidential"),
];

pub const DSLS: [(&str, &str); 6] = [
    ("dsl-0", "DSL-0"),
    ("dsl-1", "DSL-1"),
    ("dsl-2", "DSL-2"),
    ("dsl-3", "DSL-3"),
    ("dsl-4", "DSL-4"),
    ("dsl-5-plus", "DSL-5+"),
];

pub const REGULATIONS: [(&str, &str); 7] = [
    ("privacy-act", "Privacy Act 1988 / Notifiable Data Breaches"),
    ("soci", "SOCI Act (critical infrastructure)"),
    ("cps-234", "APRA CPS 234"),
    ("pci", "PCI DSS"),
    ("gdpr", "GDPR"),
    ("hipaa", "HIPAA"),
    ("other", "Other regulatory or contractual obligation"),
];

pub const EXPOSURES: [(&str, &str); 7] = [
    (
        "external-sharing",
        "Content can be shared with people outside the organisation",
    ),
    ("guest-access", "Guest or external accounts have access"),
    (
        "internet-facing",
        "Reachable from the internet without a trusted network or device",
    ),
    (
        "standing-admin",
        "Administrators hold permanent (not just-in-time) privileges",
    ),
    (
        "third-party-apps",
        "Third-party apps or integrations hold delegated or application access",
    ),
    ("unmanaged-devices", "Accessible from unmanaged or personal devices"),
    (
        "ai-grounding",
        "Indexed by an AI assistant (Copilot / Gemini) that answers users' questions",
    ),
];

pub const SECTORS: [&str; 11] = [
    "Government",
    "Health",
    "Education",
    "Financial services",
    "Critical infrastructure",
    "Legal & professional services",
    "Not-for-profit / community",
    "Retail & hospitality",
    "Technology",
    "Manufacturing",
    "Other",
];

pub const SIZES: [&str; 5] = [
    "1–19 staff",
    "20–199 staff",
    "200–999 staff",
    "1,000–4,999 staff",
    "5,000+ staff",
];

pub fn label_of(table: &[(&'static str, &'static str)], id: &str) -> String {
    table
        .iter()
        .find(|(k, _)| *k == id)
        .map_or_else(|| id.to_string(), |(_, v)| v.to_string())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Org {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub abn: Option<String>,
    pub sector: String,
    pub size: String,
    pub jurisdiction: String,
    pub regulations: Vec<String>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Jewel {
    pub id: String,
    pub name: String,
    pub platform: String,
    pub asset_type: String,
    pub description: String,
    pub classification: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dsl: Option<String>,
    pub confidentiality: u8,
    pub integrity: u8,
    pub availability: u8,
    pub regulations: Vec<String>,
    pub exposures: Vec<String>,
    pub business_processes: String,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Branding {
    pub primary: String,
    pub accent: String,
    pub marking: String,
    pub prepared_by: String,
    pub prepared_for: String,
    /// Logo and backdrop: set in the web app, kept as they are here.
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Assessment {
    #[serde(rename = "$schema", default, skip_serializing_if = "Option::is_none")]
    pub schema: Option<String>,
    pub schema_version: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<String>,
    pub org: Org,
    pub platforms: Vec<String>,
    pub modules: IndexMap<String, Vec<String>>,
    pub licence: IndexMap<String, String>,
    pub jewels: Vec<Jewel>,
    pub answers: IndexMap<String, Answer>,
    pub notes: IndexMap<String, String>,
    pub branding: Branding,
    pub created_at: String,
    pub updated_at: String,
    /// Everything else in the file: savedBy, soc, aiRegister, evidence, imports, orphans, ismBaseline, progress and
    /// fields from newer builds.
    #[serde(flatten)]
    pub rest: Map<String, Value>,
}

pub fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

impl Assessment {
    /// A blank assessment, as `emptyAssessment()` in the web app.
    pub fn empty() -> Assessment {
        let now = now_iso();
        let mut rest = Map::new();
        rest.insert("progress".into(), json!({ "step": 0, "layout": 3 }));
        Assessment {
            schema: None,
            schema_version: SCHEMA_VERSION,
            mode: None,
            org: Org {
                name: String::new(),
                abn: None,
                sector: String::new(),
                size: String::new(),
                jurisdiction: "Australia".into(),
                regulations: vec![],
                extra: Map::new(),
            },
            platforms: vec![],
            modules: IndexMap::new(),
            licence: IndexMap::new(),
            jewels: vec![],
            answers: IndexMap::new(),
            notes: IndexMap::new(),
            branding: Branding {
                primary: "#1f3a5f".into(),
                accent: "#d97706".into(),
                marking: "OFFICIAL: Sensitive".into(),
                prepared_by: String::new(),
                prepared_for: String::new(),
                extra: Map::new(),
            },
            created_at: now.clone(),
            updated_at: now,
            rest,
        }
    }

    pub fn touch(&mut self) {
        self.updated_at = now_iso();
    }

    pub fn evidence(&self, question: &str) -> Option<&Value> {
        self.rest.get("evidence")?.get(question)
    }

    /// The owner and due date recorded against a control, as `plannedFor()` in the web app reads them: a blank owner
    /// counts as none, and so does an impossible date or one from before 2000 (a half-typed year).
    pub fn plan(&self, question: &str) -> Plan {
        let Some(plan) = self.rest.get("actions").and_then(|a| a.get(question)) else {
            return Plan::default();
        };
        let text = |key: &str| plan.get(key).and_then(Value::as_str);
        Plan {
            owner: text("owner")
                .map(str::trim)
                .filter(|o| !o.is_empty())
                .map(str::to_string),
            due: text("due").and_then(iso_date).filter(|d| d.year() >= 2000),
        }
    }
}

/// Who will close an open control, and by when. Set in the web app; planning only, so it never changes a score.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct Plan {
    pub owner: Option<String>,
    pub due: Option<NaiveDate>,
}

/// A real `YYYY-MM-DD` calendar date. Chrono alone would also take `2027-1-5`, which the web app doesn't.
fn iso_date(text: &str) -> Option<NaiveDate> {
    let shaped = text.len() == 10
        && text.bytes().enumerate().all(|(i, b)| {
            if i == 4 || i == 7 {
                b == b'-'
            } else {
                b.is_ascii_digit()
            }
        });
    shaped
        .then(|| NaiveDate::parse_from_str(text, "%Y-%m-%d").ok())
        .flatten()
}

/// What opening a file found, besides the assessment itself.
#[derive(Debug, Default, Clone)]
pub struct Opened {
    /// Schema version the file was written at, when it was migrated up.
    pub migrated_from: Option<u64>,
    /// The file is newer than this build: shown, but never saved over.
    pub read_only: bool,
    /// Sections the TUI keeps but can't edit.
    pub web_only: Vec<&'static str>,
    /// The file as it was read.
    pub on_disk: Option<Vec<u8>>,
}

/// Validate `soc.workbook` against the same structure and limits as `socWorkbookSchema` (`src/format/schema.ts`).
fn is_valid_soc_workbook(v: &Value) -> bool {
    let str_ok = |val: &Value, max: usize| val.as_str().is_some_and(|s| s.encode_utf16().count() <= max);
    let req_str = |obj: &Map<String, Value>, k: &str, max: usize| obj.get(k).is_some_and(|val| str_ok(val, max));
    let opt_str = |obj: &Map<String, Value>, k: &str, max: usize| obj.get(k).is_none_or(|val| str_ok(val, max));
    let num_ok =
        |val: &Value, min: f64, max: f64| val.as_f64().is_some_and(|n| n.is_finite() && (min..=max).contains(&n));
    let req_num =
        |obj: &Map<String, Value>, k: &str, min: f64, max: f64| obj.get(k).is_some_and(|val| num_ok(val, min, max));
    let opt_num =
        |obj: &Map<String, Value>, k: &str, min: f64, max: f64| obj.get(k).is_none_or(|val| num_ok(val, min, max));
    let nullable_num = |obj: &Map<String, Value>, k: &str, min: f64, max: f64| {
        obj.get(k).is_some_and(|val| val.is_null() || num_ok(val, min, max))
    };

    let Some(w) = v.as_object() else { return false };
    if !req_str(w, "fileName", 240) || !req_str(w, "importedAt", 60) || !opt_str(w, "version", 120) {
        return false;
    }
    if let Some(profile) = w.get("profile") {
        let Some(p) = profile.as_object() else { return false };
        for (k, max) in [
            ("assessmentDate", 60),
            ("assessors", 400),
            ("departments", 400),
            ("purpose", 2000),
            ("scope", 2000),
            ("assessmentType", 120),
            ("assessmentStyle", 120),
            ("businessSize", 120),
            ("sector", 200),
            ("yearsOperating", 80),
            ("socSize", 120),
            ("organisationalModel", 200),
            ("region", 120),
            ("geographicOperation", 120),
            ("notes", 4000),
        ] {
            if !opt_str(p, k, max) {
                return false;
            }
        }
    }
    let Some(domains) = w.get("domains").and_then(Value::as_array) else {
        return false;
    };
    if domains.len() > 10 {
        return false;
    }
    for domain in domains {
        let Some(d) = domain.as_object() else { return false };
        if !req_str(d, "id", 40)
            || !req_str(d, "name", 80)
            || !nullable_num(d, "maturity", 0.0, 5.0)
            || !req_num(d, "targetMaturity", 0.0, 5.0)
            || !nullable_num(d, "capability", 0.0, 3.0)
            || !opt_num(d, "targetCapability", 0.0, 3.0)
        {
            return false;
        }
        let Some(aspects) = d.get("aspects").and_then(Value::as_array) else {
            return false;
        };
        if aspects.len() > 30 {
            return false;
        }
        for aspect in aspects {
            let Some(a) = aspect.as_object() else { return false };
            if !req_str(a, "id", 80)
                || !req_str(a, "name", 120)
                || !nullable_num(a, "maturity", 0.0, 5.0)
                || !nullable_num(a, "capability", 0.0, 3.0)
                || !a.get("inScope").is_some_and(Value::is_boolean)
                || !opt_num(a, "completeness", 0.0, 1.0)
            {
                return false;
            }
            if let Some(comments) = a.get("comments") {
                let Some(cs) = comments.as_array() else { return false };
                if cs.len() > 60 {
                    return false;
                }
                for comment in cs {
                    let Some(c) = comment.as_object() else { return false };
                    if !req_str(c, "ref", 40) || !req_str(c, "text", 1500) {
                        return false;
                    }
                }
            }
        }
    }
    if let Some(nist) = w.get("nistCsf") {
        let Some(nc) = nist.as_object() else { return false };
        if !req_str(nc, "version", 40) {
            return false;
        }
        let Some(functions) = nc.get("functions").and_then(Value::as_array) else {
            return false;
        };
        if functions.len() > 10 {
            return false;
        }
        for func in functions {
            let Some(f) = func.as_object() else { return false };
            if !req_str(f, "name", 80)
                || !nullable_num(f, "maturity", 0.0, 5.0)
                || !nullable_num(f, "capability", 0.0, 3.0)
            {
                return false;
            }
            let Some(categories) = f.get("categories").and_then(Value::as_array) else {
                return false;
            };
            if categories.len() > 20 {
                return false;
            }
            for cat in categories {
                let Some(c) = cat.as_object() else { return false };
                if !req_str(c, "name", 160)
                    || !nullable_num(c, "maturity", 0.0, 5.0)
                    || !nullable_num(c, "capability", 0.0, 3.0)
                {
                    return false;
                }
            }
        }
    }
    true
}

/// Parse a saved file, migrating older formats as the web app does (`src/format/migrations.ts`).
pub fn parse(text: &str) -> Result<(Assessment, Opened)> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut raw: Map<String, Value> = match serde_json::from_str(text).context("not valid JSON")? {
        Value::Object(m) => m,
        _ => bail!("not a crownguard assessment (expected a JSON object)"),
    };
    if raw.contains_key("crownguardEncrypted") {
        bail!("this file is encrypted with a passphrase; open it in the web app and save an unencrypted copy");
    }
    let from = match (
        raw.get("schemaVersion").and_then(Value::as_u64),
        raw.get("version").and_then(Value::as_u64),
    ) {
        (Some(v), _) if v >= 1 => v,
        (_, Some(1)) => 1,
        _ => bail!("not a crownguard assessment (no schemaVersion)"),
    };
    let mut opened = Opened::default();
    if from > SCHEMA_VERSION {
        opened.read_only = true;
    } else if from < SCHEMA_VERSION {
        // 1 → 2 drops the legacy `version` marker. 6 → 7 moves any custom non-workbook `soc.workbook` extension to
        // `soc.legacyWorkbook` so schema 7 validation never rejects a previously valid v6 file.
        if let Some(Value::Object(soc)) = raw.get_mut("soc") {
            let is_v7_workbook = soc.get("workbook").is_some_and(is_valid_soc_workbook);
            if soc.contains_key("workbook") && !is_v7_workbook {
                if let Some(old) = soc.remove("workbook") {
                    soc.entry("legacyWorkbook").or_insert(old);
                }
            }
        }
        raw.remove("version");
        raw.insert("schemaVersion".into(), json!(SCHEMA_VERSION));
        opened.migrated_from = Some(from);
    }
    if let Some(mode) = raw.get("mode").and_then(Value::as_str) {
        if mode == "ai-register" {
            bail!(
                "this is an AI-register-only assessment; the terminal app runs the full crown-jewel assessment, so open it in the web app"
            );
        }
        if mode == "soc" {
            bail!(
                "this is a SOC-maturity-only assessment; the terminal app runs the full crown-jewel assessment, so open it in the web app"
            );
        }
    }
    let assessment: Assessment =
        serde_json::from_value(Value::Object(raw)).map_err(|e| anyhow!("invalid assessment: {e}"))?;
    for (i, j) in assessment.jewels.iter().enumerate() {
        for (field, v) in [
            ("confidentiality", j.confidentiality),
            ("integrity", j.integrity),
            ("availability", j.availability),
        ] {
            if !(1..=5).contains(&v) {
                bail!("invalid assessment: jewels.{i}.{field}: must be 1 to 5, not {v}");
            }
        }
    }
    for (key, label) in [
        ("soc", "SOC maturity"),
        ("aiRegister", "AI register"),
        ("evidence", "scan evidence"),
    ] {
        if assessment.rest.contains_key(key) {
            opened.web_only.push(label);
        }
    }
    Ok((assessment, opened))
}

pub fn load(path: &Path) -> Result<(Assessment, Opened)> {
    let text = fs::read_to_string(path).with_context(|| format!("can't read {}", path.display()))?;
    let (a, mut opened) = parse(&text).with_context(|| path.display().to_string())?;
    opened.on_disk = Some(text.into_bytes());
    Ok((a, opened))
}

/// The file contents, as `toSaveFile` in the web app: `$schema`, current `schemaVersion` and a `savedBy` stamp.
pub fn to_save_file(a: &Assessment) -> Result<String> {
    let mut out = a.clone();
    out.schema = Some(SCHEMA_URL.into());
    out.schema_version = SCHEMA_VERSION;
    out.rest.remove("version");
    let content_hash = a
        .rest
        .get("savedBy")
        .and_then(|s| s.get("contentHash"))
        .and_then(Value::as_str)
        .filter(|h| h.encode_utf16().count() <= 64);
    let mut saved_by = json!({
        "app": "crownguard-tui",
        "appVersion": env!("CARGO_PKG_VERSION"),
        "savedAt": now_iso(),
    });
    if let Some(hash) = content_hash {
        saved_by["contentHash"] = json!(hash);
    }
    out.rest.insert("savedBy".into(), saved_by);
    Ok(serde_json::to_string_pretty(&out)?)
}

/// What's in the file now, or `None` when there isn't one.
pub fn on_disk(path: &Path) -> Result<Option<Vec<u8>>> {
    match fs::read(path) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e).with_context(|| format!("can't read {}", path.display())),
    }
}

/// Write via a temporary file and rename, so a crash mid-write never leaves half a file. An existing file keeps its
/// permissions and, on Unix, a new one is private to its owner, as with `pnpm cg`. Returns what was written.
pub fn save(a: &Assessment, path: &Path) -> Result<Vec<u8>> {
    let bytes = to_save_file(a)?.into_bytes();
    let target = follow_links(path);
    // The process id keeps two instances saving the same file from sharing one temporary file.
    let tmp = target.with_extension(format!("json.{}.tmp", std::process::id()));
    // Left by a crash, it could have any permissions.
    let _ = fs::remove_file(&tmp);
    let written = create_private(&tmp, &bytes)
        .and_then(|()| match fs::metadata(&target) {
            Ok(m) => keep_access(&tmp, &m),
            Err(_) => Ok(()),
        })
        .and_then(|()| fs::rename(&tmp, &target));
    if let Err(e) = written {
        let _ = fs::remove_file(&tmp);
        return Err(e).with_context(|| format!("can't write {}", path.display()));
    }
    Ok(bytes)
}

/// Save beside `path` under a free name: `a.crownguard.json` gives `a-copy.crownguard.json`, then
/// `a-copy-2.crownguard.json`. The name is claimed as the file is created, so it never replaces anything.
pub fn save_copy(a: &Assessment, path: &Path) -> Result<(PathBuf, Vec<u8>)> {
    let bytes = to_save_file(a)?.into_bytes();
    let name = path
        .file_name()
        .map_or_else(String::new, |n| n.to_string_lossy().into_owned());
    let ext = [".crownguard.json", ".json"]
        .into_iter()
        .find(|e| name.ends_with(e))
        .unwrap_or("");
    let stem = &name[..name.len() - ext.len()];
    for n in 1..1000 {
        let number = if n == 1 { String::new() } else { format!("-{n}") };
        let copy = path.with_file_name(format!("{stem}-copy{number}{ext}"));
        match create_private(&copy, &bytes) {
            Ok(()) => return Ok((copy, bytes)),
            Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e).with_context(|| format!("can't write {}", copy.display())),
        }
    }
    bail!("every name for a copy of {} is taken", path.display())
}

/// The file a path leads to, so a save goes through a link and leaves the link, even when what it points to has gone.
fn follow_links(path: &Path) -> PathBuf {
    if let Ok(real) = fs::canonicalize(path) {
        return real;
    }
    let mut at = path.to_path_buf();
    // A loop of links never ends; stop where the operating system would.
    for _ in 0..40 {
        match fs::read_link(&at) {
            Ok(next) => at = at.parent().unwrap_or(Path::new("")).join(next),
            Err(_) => break,
        }
    }
    at
}

/// Create a file only its owner can read (on Unix). Fails if anything has that name, and leaves nothing half written.
fn create_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(path)?;
    file.write_all(bytes).inspect_err(|_| {
        let _ = fs::remove_file(path);
    })
}

/// Give the replacement the same access as the file it replaces.
#[cfg(unix)]
fn keep_access(tmp: &Path, old: &fs::Metadata) -> std::io::Result<()> {
    use std::os::unix::fs::{MetadataExt, PermissionsExt, chown};
    let mut mode = old.permissions().mode();
    // Group access is for the old file's group. If this user can't pass the file to it, nobody else's group gets in.
    if fs::metadata(tmp)?.gid() != old.gid() && chown(tmp, None, Some(old.gid())).is_err() {
        mode &= !0o070;
    }
    fs::set_permissions(tmp, fs::Permissions::from_mode(mode))
}

#[cfg(not(unix))]
fn keep_access(tmp: &Path, old: &fs::Metadata) -> std::io::Result<()> {
    fs::set_permissions(tmp, old.permissions())
}

#[cfg(test)]
mod tests {
    use super::*;

    const FIXTURES: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../e2e/fixtures");

    #[test]
    fn opens_and_migrates_legacy_file() {
        let (a, opened) = load(Path::new(&format!("{FIXTURES}/legacy.crownguard.json"))).unwrap();
        assert_eq!(opened.migrated_from, Some(1));
        assert_eq!(a.schema_version, SCHEMA_VERSION);
        assert!(!a.rest.contains_key("version"));
    }

    #[test]
    fn round_trip_keeps_fields_the_tui_does_not_edit() {
        // schema4 and schema5 carry the AI register (schema5 with the DTA v2.1 usage patterns), the ISM baseline,
        // the ASD Essentials chapter and a top-level field no build knows.
        for (name, from) in [("schema3", 3), ("schema4", 4), ("schema5", 5)] {
            let path = format!("{FIXTURES}/{name}.crownguard.json");
            let original: Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
            let (a, opened) = load(Path::new(&path)).unwrap();
            assert_eq!(opened.migrated_from, Some(from), "{name}");
            assert!(!opened.read_only, "{name}");
            assert!(opened.web_only.contains(&"SOC maturity"), "{name}");
            let saved: Value = serde_json::from_str(&to_save_file(&a).unwrap()).unwrap();
            for (key, value) in original.as_object().unwrap() {
                if ["schemaVersion", "savedBy", "$schema"].contains(&key.as_str()) {
                    continue;
                }
                assert_eq!(saved.get(key), Some(value), "{name}: {key} survives a save");
            }
            assert_eq!(saved["savedBy"]["app"], "crownguard-tui");
            assert_eq!(saved["schemaVersion"], SCHEMA_VERSION);
            assert_eq!(saved["$schema"], SCHEMA_URL);
        }
    }

    #[test]
    fn empty_assessment_round_trips() {
        let text = to_save_file(&Assessment::empty()).unwrap();
        let (a, opened) = parse(&text).unwrap();
        assert!(opened.migrated_from.is_none() && !opened.read_only);
        assert_eq!(a.org.jurisdiction, "Australia");
    }

    #[test]
    fn refuses_encrypted_and_standalone_mode_files() {
        assert!(parse(r#"{"crownguardEncrypted":1,"ciphertext":"x"}"#).is_err());
        for mode in ["ai-register", "soc"] {
            let mut v: Value = serde_json::from_str(&to_save_file(&Assessment::empty()).unwrap()).unwrap();
            v["mode"] = json!(mode);
            assert!(parse(&v.to_string()).is_err(), "{mode}");
        }
    }

    /// Whatever the TUI writes must pass the JSON Schema the web app publishes for this format.
    #[test]
    fn saved_files_match_the_published_schema() {
        let schema_path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../public/schema/crownguard-assessment.v7.json"
        );
        let schema: Value = serde_json::from_str(&fs::read_to_string(schema_path).unwrap()).unwrap();
        let validator = jsonschema::validator_for(&schema).unwrap();
        let mut filled = Assessment::empty();
        filled.org.name = "Riverbend Health".into();
        filled.org.abn = Some("51824753556".into());
        filled.platforms.push("microsoft".into());
        filled.answers.insert("MS-ID-001".into(), Answer::Na);
        filled.notes.insert("MS-ID-001".into(), "No users".into());
        let mut cases = vec![filled, Assessment::empty()];
        for f in ["legacy", "branded", "schema3", "schema4", "schema5"] {
            cases.push(load(Path::new(&format!("{FIXTURES}/{f}.crownguard.json"))).unwrap().0);
        }
        for a in cases {
            let saved: Value = serde_json::from_str(&to_save_file(&a).unwrap()).unwrap();
            let errors: Vec<String> = validator
                .iter_errors(&saved)
                .map(|e| format!("{}: {e}", e.instance_path))
                .collect();
            assert!(errors.is_empty(), "{errors:#?}");
        }
    }

    #[test]
    fn refuses_ratings_outside_one_to_five() {
        let mut v: Value =
            serde_json::from_str(&fs::read_to_string(format!("{FIXTURES}/schema5.crownguard.json")).unwrap()).unwrap();
        v["jewels"][0]["integrity"] = json!(9);
        assert!(parse(&v.to_string()).unwrap_err().to_string().contains("integrity"));
    }

    #[test]
    fn newer_files_open_read_only() {
        let mut v: Value = serde_json::from_str(&to_save_file(&Assessment::empty()).unwrap()).unwrap();
        v["schemaVersion"] = json!(SCHEMA_VERSION + 1);
        let (_, opened) = parse(&v.to_string()).unwrap();
        assert!(opened.read_only);
    }

    #[test]
    fn accepts_utf8_bom_and_preserves_legacy_v6_soc_workbook_extension() {
        let schema_path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../public/schema/crownguard-assessment.v7.json"
        );
        let schema: Value = serde_json::from_str(&fs::read_to_string(schema_path).unwrap()).unwrap();
        let validator = jsonschema::validator_for(&schema).unwrap();

        // A deceptive v6 extension that has fileName/importedAt/domains but invalid domain objects must move to legacyWorkbook.
        let mut v: Value = serde_json::from_str(&to_save_file(&Assessment::empty()).unwrap()).unwrap();
        v["schemaVersion"] = json!(6);
        v["soc"] = json!({
            "answers": {},
            "outOfScope": [],
            "workbook": { "fileName": "x", "importedAt": "x", "domains": [{}] }
        });
        let bom_prefixed = format!("\u{feff}{v}");
        let (a, opened) = parse(&bom_prefixed).unwrap();
        assert_eq!(opened.migrated_from, Some(6));
        assert_eq!(a.schema_version, SCHEMA_VERSION);
        let soc = a.rest.get("soc").unwrap().as_object().unwrap();
        assert!(!soc.contains_key("workbook"));
        assert_eq!(
            soc.get("legacyWorkbook"),
            Some(&json!({ "fileName": "x", "importedAt": "x", "domains": [{}] }))
        );
        let saved: Value = serde_json::from_str(&to_save_file(&a).unwrap()).unwrap();
        assert!(validator.iter_errors(&saved).next().is_none());

        // Pre-existing legacyWorkbook is preserved instead of overwritten.
        let mut with_existing = v.clone();
        with_existing["soc"]["legacyWorkbook"] = json!({ "keep": 1 });
        let (b, _) = parse(&with_existing.to_string()).unwrap();
        let soc_b = b.rest.get("soc").unwrap().as_object().unwrap();
        assert!(!soc_b.contains_key("workbook"));
        assert_eq!(soc_b.get("legacyWorkbook"), Some(&json!({ "keep": 1 })));

        // A genuinely valid v7 workbook stays under soc.workbook.
        let valid_wb = json!({
            "fileName": "soc.xlsx",
            "importedAt": "2026-10-09T10:00:00Z",
            "domains": [{
                "id": "business",
                "name": "Business",
                "maturity": 3.0,
                "targetMaturity": 3.0,
                "capability": null,
                "aspects": [{
                    "id": "business-drivers",
                    "name": "Business Drivers",
                    "maturity": 3.0,
                    "capability": null,
                    "inScope": true
                }]
            }]
        });
        let mut valid_v = v;
        valid_v["soc"] = json!({ "answers": {}, "outOfScope": [], "workbook": valid_wb });
        let (c, _) = parse(&valid_v.to_string()).unwrap();
        let soc_c = c.rest.get("soc").unwrap().as_object().unwrap();
        assert_eq!(soc_c.get("workbook"), Some(&valid_wb));
        assert!(!soc_c.contains_key("legacyWorkbook"));
        let saved_c: Value = serde_json::from_str(&to_save_file(&c).unwrap()).unwrap();
        assert!(validator.iter_errors(&saved_c).next().is_none());
    }

    #[test]
    fn plan_reads_owners_and_due_dates_as_the_web_app_does_and_a_save_keeps_them() {
        let actions = json!({
            "MS-ID-001": { "owner": "  Alex Chen ", "due": "2027-01-15", "status": "started" },
            "MS-ID-002": { "owner": "   ", "due": "2027-02-29" },
            "MS-ID-003": { "due": "0026-12-01" },
            "MS-ID-004": { "owner": 7, "due": "2027-1-5" },
        });
        let mut a = Assessment::empty();
        assert_eq!(a.plan("MS-ID-001"), Plan::default());
        a.rest.insert("actions".into(), actions.clone());
        assert_eq!(
            a.plan("MS-ID-001"),
            Plan {
                owner: Some("Alex Chen".into()),
                due: NaiveDate::from_ymd_opt(2027, 1, 15),
            }
        );
        for id in ["MS-ID-002", "MS-ID-003", "MS-ID-004", "MS-ID-005"] {
            assert_eq!(a.plan(id), Plan::default(), "{id}");
        }
        let saved: Value = serde_json::from_str(&to_save_file(&a).unwrap()).unwrap();
        assert_eq!(saved["actions"], actions);

        a.rest.insert("actions".into(), json!(["not", "an", "object"]));
        assert_eq!(a.plan("MS-ID-001"), Plan::default());
    }

    #[test]
    fn to_save_file_drops_legacy_version_and_invalid_content_hash() {
        let mut a = Assessment::empty();
        a.rest.insert("version".into(), json!(1));
        a.rest.insert("savedBy".into(), json!({ "contentHash": Value::Null }));
        let saved: Value = serde_json::from_str(&to_save_file(&a).unwrap()).unwrap();
        assert!(saved.get("version").is_none());
        assert!(saved["savedBy"].get("contentHash").is_none());

        a.rest
            .insert("savedBy".into(), json!({ "contentHash": "9f2c1ab34de56780" }));
        let saved_ok: Value = serde_json::from_str(&to_save_file(&a).unwrap()).unwrap();
        assert_eq!(saved_ok["savedBy"]["contentHash"], "9f2c1ab34de56780");
    }

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("cg-tui-{}-{name}", uuid::Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        dir
    }

    #[cfg(unix)]
    #[test]
    fn saving_keeps_permissions_and_links() {
        use std::os::unix::fs::{PermissionsExt, symlink};
        let mode = |p: &Path| fs::metadata(p).unwrap().permissions().mode() & 0o777;
        let dir = scratch("modes");
        let (file, link) = (dir.join("a.crownguard.json"), dir.join("link.json"));
        save(&Assessment::empty(), &file).unwrap();
        assert_eq!(mode(&file), 0o600, "a new file is private");
        fs::set_permissions(&file, fs::Permissions::from_mode(0o640)).unwrap();
        symlink(&file, &link).unwrap();
        let mut a = Assessment::empty();
        a.org.name = "Through the link".into();
        save(&a, &link).unwrap();
        assert_eq!(mode(&file), 0o640);
        assert!(fs::symlink_metadata(&link).unwrap().is_symlink());
        assert_eq!(load(&file).unwrap().0.org.name, "Through the link");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 2, "no temporary file is left");
        fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn saving_through_a_link_to_a_missing_file_creates_it_and_keeps_the_link() {
        let dir = scratch("dangling");
        let link = dir.join("link.json");
        std::os::unix::fs::symlink("gone.crownguard.json", &link).unwrap();
        save(&Assessment::empty(), &link).unwrap();
        assert!(fs::symlink_metadata(&link).unwrap().is_symlink());
        assert!(dir.join("gone.crownguard.json").is_file());
        fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn saving_keeps_the_group_that_can_read_the_file() {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        let dir = scratch("group");
        let file = dir.join("a.crownguard.json");
        save(&Assessment::empty(), &file).unwrap();
        let default = fs::metadata(&file).unwrap().gid();
        // Any other group this user belongs to. Without one there's nothing to test.
        let groups = std::process::Command::new("id").arg("-G").output().unwrap().stdout;
        let other = String::from_utf8(groups)
            .unwrap()
            .split_whitespace()
            .filter_map(|g| g.parse::<u32>().ok())
            .find(|g| *g != default && std::os::unix::fs::chown(&file, None, Some(*g)).is_ok());
        if let Some(gid) = other {
            fs::set_permissions(&file, fs::Permissions::from_mode(0o640)).unwrap();
            save(&Assessment::empty(), &file).unwrap();
            let m = fs::metadata(&file).unwrap();
            assert_eq!((m.gid(), m.permissions().mode() & 0o777), (gid, 0o640));
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_copy_gets_a_free_name_and_never_replaces_anything() {
        let dir = scratch("copies");
        let path = dir.join("v1.2 review.crownguard.json");
        let copy = |p: &Path| save_copy(&Assessment::empty(), p).unwrap().0;
        fs::write(dir.join("v1.2 review-copy.crownguard.json"), "someone else's").unwrap();
        assert_eq!(copy(&path), dir.join("v1.2 review-copy-2.crownguard.json"));
        assert_eq!(copy(&path), dir.join("v1.2 review-copy-3.crownguard.json"));
        assert_eq!(copy(&dir.join("notes")), dir.join("notes-copy"));
        assert_eq!(
            fs::read_to_string(dir.join("v1.2 review-copy.crownguard.json")).unwrap(),
            "someone else's"
        );
        // A link to nothing is taken too.
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink("nowhere", dir.join("b-copy.json")).unwrap();
            assert_eq!(copy(&dir.join("b.json")), dir.join("b-copy-2.json"));
        }
        fs::remove_dir_all(dir).unwrap();
    }
}
