//! `crownguard score`: the crown-jewel part of `pnpm cg score`'s JSON, with the same keys, so scripts can use either.

use serde_json::{Value, json};

use crate::assessment::Assessment;
use crate::content::Catalogue;
use crate::engine::{self, needs_reason};

pub fn summary(cat: &Catalogue, a: &Assessment) -> Value {
    let r = engine::report(cat, a);
    json!({
        "posture": { "score": r.posture.score, "confidence": r.posture.confidence },
        "inPlace": r.in_place,
        "partial": r.partial,
        "assessed": r.assessed,
        "inScope": r.questions.len(),
        "unanswered": r.questions.iter().filter(|q| !r.answers.contains_key(&q.id)).map(|q| &q.id).collect::<Vec<_>>(),
        "naMissingReason": a.answers.keys().filter(|id| needs_reason(a, id)).collect::<Vec<_>>(),
        "risks": r.risks.iter().map(|x| json!({
            "jewel": x.jewel.name,
            "impact": x.impact,
            "likelihood": x.likelihood,
            "score": x.score,
            "band": x.band,
            "confidence": x.confidence,
            "gaps": x.gaps.len(),
        })).collect::<Vec<_>>(),
        "domains": r.domains.iter().map(|d| json!({
            "platform": d.platform,
            "domain": d.domain,
            "name": d.name,
            "score": d.score,
            "questions": d.questions,
            "gaps": d.gaps,
            "unknown": d.unknown,
        })).collect::<Vec<_>>(),
        "e8": r.e8.iter().map(|e| json!({
            "strategy": e.strategy,
            "title": cat.e8_title(e.strategy),
            "level": e.level,
            "ceiling": e.ceiling,
            "blockers": e.blockers.iter().map(|q| &q.id).collect::<Vec<_>>(),
            "unasked": e.unasked,
        })).collect::<Vec<_>>(),
        "roadmap": r.roadmap.iter().map(|i| {
            let mut item = json!({
                "id": i.question.id,
                "severity": i.question.severity.id(),
                "effort": i.question.effort.id(),
                "phase": i.phase,
                "reduction": i.reduction,
            });
            // Left out when not recorded, as `cg score` does.
            if let Some(owner) = &i.plan.owner {
                item["owner"] = json!(owner);
            }
            if let Some(due) = i.plan.due {
                item["due"] = json!(due.format("%Y-%m-%d").to_string());
            }
            item
        }).collect::<Vec<_>>(),
    })
}

/// Why there are no risks: none of the crown jewels is on a selected platform, or there are none.
fn no_risks(a: &Assessment) -> &'static str {
    if a.jewels.is_empty() {
        "no crown jewels are recorded, so none are scored. Add them in the terminal or web app."
    } else {
        "none of the crown jewels is on a platform selected for this assessment, so none are scored."
    }
}

/// Short human summary, as `cg score --format text`.
pub fn text(cat: &Catalogue, a: &Assessment) -> String {
    let r = engine::report(cat, a);
    let pct = |x: f64| format!("{}%", engine::percent(x));
    let posture = r.posture.score.map_or_else(|| "n/a".to_string(), pct);
    let name = if a.org.name.is_empty() {
        "(unnamed)"
    } else {
        &a.org.name
    };
    let risks = r
        .risks
        .iter()
        .map(|x| format!("{} {} ({})", x.jewel.name, x.band, x.score))
        .collect::<Vec<_>>()
        .join("; ");
    let e8 =
        r.e8.iter()
            .map(|e| {
                format!(
                    "{}={}",
                    e.strategy,
                    e.level.map_or("not assessed".to_string(), |l| format!("ML{l}"))
                )
            })
            .collect::<Vec<_>>()
            .join(", ");
    [
        format!("{name}: posture {posture} (confidence {})", pct(r.posture.confidence)),
        format!(
            "{} in place, {} partial, {} assessed of {} in scope",
            r.in_place,
            r.partial,
            r.assessed,
            r.questions.len()
        ),
        format!("Risks: {}", if risks.is_empty() { no_risks(a).into() } else { risks }),
        format!("Essential Eight: {}", if e8.is_empty() { "n/a".into() } else { e8 }),
    ]
    .join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::assessment::Assessment;
    use crate::content::Catalogue;

    #[test]
    fn roadmap_carries_an_owner_and_due_date_only_when_recorded() {
        let cat = Catalogue::embedded().unwrap();
        let mut a = Assessment::empty();
        a.platforms.push("microsoft".into());
        let first = summary(&cat, &a)["roadmap"][0].clone();
        assert!(first.get("owner").is_none() && first.get("due").is_none());
        let id = first["id"].as_str().unwrap().to_string();
        a.rest.insert(
            "actions".into(),
            json!({ id: { "owner": "Alex Chen", "due": "2027-01-15" } }),
        );
        let planned = summary(&cat, &a)["roadmap"][0].clone();
        assert_eq!(planned["owner"], "Alex Chen");
        assert_eq!(planned["due"], "2027-01-15");
    }

    #[test]
    fn text_summary_matches_cli_style_without_em_dash() {
        let cat = Catalogue::embedded().unwrap();
        let mut a = Assessment::empty();
        a.org.name = "Riverbend Health".into();
        a.platforms.push("microsoft".into());
        let out = text(&cat, &a);
        assert!(out.starts_with("Riverbend Health: posture "));
        assert!(!out.contains('\u{2014}'));
    }
}
