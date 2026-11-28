//! Vue GitHub : logique pure (états PR/CI, groupes de branches) + commandes `gh`/`git`.

use serde::Serialize;
use serde_json::Value;
use std::collections::HashSet;

/// Seuil d'inactivité d'une branche (jours).
pub const STALE_DAYS: i64 = 30;

#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Ci {
    None,
    Pending,
    Passing,
    Failing,
}

#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum PrGroup {
    Draft,
    ChangesRequested,
    CiFailed,
    Approved,
    Ready,
}

#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum BranchGroup {
    Protected,
    Merged,
    Stale,
    Active,
    Archived,
}

fn field<'a>(v: &'a Value, k: &str) -> Option<&'a str> {
    v.get(k).and_then(Value::as_str)
}

/// État CI agrégé depuis les éléments de `statusCheckRollup`.
pub fn ci_state(checks: &[Value]) -> Ci {
    if checks.is_empty() {
        return Ci::None;
    }
    let failing = |c: &Value| {
        matches!(
            field(c, "conclusion"),
            Some("FAILURE" | "TIMED_OUT" | "CANCELLED" | "ACTION_REQUIRED" | "STARTUP_FAILURE")
        ) || matches!(field(c, "state"), Some("FAILURE" | "ERROR"))
    };
    if checks.iter().any(failing) {
        return Ci::Failing;
    }
    let pending = |c: &Value| {
        field(c, "status").is_some_and(|s| s != "COMPLETED") || field(c, "state") == Some("PENDING")
    };
    if checks.iter().any(pending) {
        Ci::Pending
    } else {
        Ci::Passing
    }
}

pub fn pr_group(is_draft: bool, review_decision: Option<&str>, ci: Ci) -> PrGroup {
    if is_draft {
        PrGroup::Draft
    } else if review_decision == Some("CHANGES_REQUESTED") {
        PrGroup::ChangesRequested
    } else if ci == Ci::Failing {
        PrGroup::CiFailed
    } else if review_decision == Some("APPROVED") {
        PrGroup::Approved
    } else {
        PrGroup::Ready
    }
}

pub struct BranchCtx<'a> {
    pub default_branch: &'a str,
    pub current_branch: &'a str,
    pub open_pr_heads: &'a HashSet<String>,
    pub merged: &'a HashSet<String>,
    pub archived: &'a HashSet<String>,
    pub now: i64,
    pub last_commit: i64,
}

pub fn branch_group(name: &str, ctx: &BranchCtx) -> BranchGroup {
    if name == ctx.default_branch || name == ctx.current_branch {
        BranchGroup::Protected
    } else if ctx.open_pr_heads.contains(name) {
        BranchGroup::Active
    } else if ctx.archived.contains(name) {
        BranchGroup::Archived
    } else if ctx.merged.contains(name) {
        BranchGroup::Merged
    } else if ctx.now - ctx.last_commit > STALE_DAYS * 86400 {
        BranchGroup::Stale
    } else {
        BranchGroup::Active
    }
}

/// Garde avant suppression/archivage. Refuse avant tout appel de commande.
pub fn removable(name: &str, group: BranchGroup, has_open_pr: bool) -> Result<(), String> {
    if name.is_empty() {
        return Err("Nom de branche vide".into());
    }
    if name.starts_with('-') || name.contains(char::is_whitespace) || name.contains("..") {
        return Err(format!("Nom de branche invalide : « {name} »"));
    }
    if group == BranchGroup::Protected {
        return Err("Branche protégée (par défaut ou courante) : action refusée".into());
    }
    if has_open_pr {
        return Err("Cette branche a une PR ouverte : action refusée".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn ci_state_cases() {
        assert_eq!(ci_state(&[]), Ci::None);
        assert_eq!(ci_state(&[json!({"conclusion":"SUCCESS"})]), Ci::Passing);
        assert_eq!(
            ci_state(&[json!({"conclusion":"SUCCESS"}), json!({"conclusion":"FAILURE"})]),
            Ci::Failing
        );
        assert_eq!(ci_state(&[json!({"status":"IN_PROGRESS"})]), Ci::Pending);
        assert_eq!(ci_state(&[json!({"state":"ERROR"})]), Ci::Failing);
    }

    #[test]
    fn pr_group_priority() {
        assert_eq!(pr_group(true, Some("APPROVED"), Ci::Failing), PrGroup::Draft);
        assert_eq!(pr_group(false, Some("CHANGES_REQUESTED"), Ci::Passing), PrGroup::ChangesRequested);
        assert_eq!(pr_group(false, None, Ci::Failing), PrGroup::CiFailed);
        assert_eq!(pr_group(false, Some("APPROVED"), Ci::Passing), PrGroup::Approved);
        assert_eq!(pr_group(false, Some("REVIEW_REQUIRED"), Ci::None), PrGroup::Ready);
    }

    fn set(v: &[&str]) -> HashSet<String> {
        v.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn branch_group_cases() {
        let none = set(&[]);
        let now = 100 * 86400;
        let mk = |open: &HashSet<String>, merged: &HashSet<String>, arch: &HashSet<String>, age_days: i64| {
            (open.clone(), merged.clone(), arch.clone(), now - age_days * 86400)
        };
        let check = |name: &str, open: &[&str], merged: &[&str], arch: &[&str], age: i64| {
            let (o, m, a, last) = mk(&set(open), &set(merged), &set(arch), age);
            let ctx = BranchCtx {
                default_branch: "main",
                current_branch: "cur",
                open_pr_heads: &o,
                merged: &m,
                archived: &a,
                now,
                last_commit: last,
            };
            branch_group(name, &ctx)
        };
        let _ = none;
        assert_eq!(check("main", &[], &[], &[], 1), BranchGroup::Protected);
        assert_eq!(check("cur", &[], &[], &[], 1), BranchGroup::Protected);
        assert_eq!(check("f", &["f"], &["f"], &[], 1), BranchGroup::Active);
        assert_eq!(check("f", &[], &[], &["f"], 1), BranchGroup::Archived);
        assert_eq!(check("f", &[], &["f"], &[], 1), BranchGroup::Merged);
        assert_eq!(check("f", &[], &[], &[], 31), BranchGroup::Stale);
        assert_eq!(check("f", &[], &[], &[], 29), BranchGroup::Active);
    }

    #[test]
    fn removable_guards() {
        assert!(removable("-rf", BranchGroup::Active, false).is_err());
        assert!(removable("a b", BranchGroup::Active, false).is_err());
        assert!(removable("x", BranchGroup::Protected, false).is_err());
        assert!(removable("x", BranchGroup::Active, true).is_err());
        assert!(removable("", BranchGroup::Active, false).is_err());
        assert!(removable("a..b", BranchGroup::Active, false).is_err());
        assert!(removable("feat/x", BranchGroup::Merged, false).is_ok());
    }
}
