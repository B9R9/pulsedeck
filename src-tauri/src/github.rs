//! Vue GitHub : logique pure (états PR/CI, groupes de branches) + commandes `gh`/`git`.

use serde::Serialize;
use serde_json::Value;
use std::collections::HashSet;
use std::process::Command;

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

// ---------------------------------------------------------------------------
// Commandes `gh` / `git`
// ---------------------------------------------------------------------------

const NO_REPO: &str = "Ce projet n'a pas de dossier de code";

/// Traduit une erreur de commande en message actionnable (français).
pub fn translate_error(stderr: &str, not_found: bool) -> String {
    let low = stderr.to_lowercase();
    if not_found {
        "gh introuvable : installe GitHub CLI (brew install gh)".into()
    } else if low.contains("gh auth login") || low.contains("authentication") {
        "gh non connecté : lance « gh auth login » dans un terminal".into()
    } else if low.contains("not a git repository") || low.contains("none of the git remotes")
        || low.contains("no git remotes")
    {
        "Ce dossier n'a pas de dépôt GitHub".into()
    } else {
        stderr.trim().to_string()
    }
}

fn run(repo: &str, bin: &str, args: &[&str]) -> Result<String, String> {
    if repo.trim().is_empty() {
        return Err(NO_REPO.into());
    }
    let path = format!(
        "/opt/homebrew/bin:/usr/local/bin:{}",
        std::env::var("PATH").unwrap_or_default()
    );
    let out = Command::new(bin)
        .args(args)
        .current_dir(repo)
        .env("PATH", path)
        .env("GH_PROMPT_DISABLED", "1")
        .output()
        .map_err(|e| translate_error(&e.to_string(), e.kind() == std::io::ErrorKind::NotFound))?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        let mut msg = String::from_utf8_lossy(&out.stderr).into_owned();
        msg.push_str(&String::from_utf8_lossy(&out.stdout));
        Err(translate_error(&msg, false))
    }
}

fn json_list(repo: &str, args: &[&str]) -> Result<Vec<Value>, String> {
    let out = run(repo, "gh", args)?;
    match serde_json::from_str::<Value>(&out) {
        Ok(Value::Array(v)) => Ok(v),
        _ => Err("Réponse gh illisible".into()),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrRow {
    pub number: u32,
    pub title: String,
    pub author: String,
    pub head_ref: String,
    pub base_ref: String,
    pub url: String,
    pub group: PrGroup,
    pub ci: Ci,
    pub review_decision: Option<String>,
    pub additions: u32,
    pub deletions: u32,
    pub changed_files: u32,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchRow {
    pub name: String,
    pub group: BranchGroup,
    pub last_commit: i64,
    pub author: String,
    pub has_open_pr: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    pub default_branch: String,
    pub current_branch: String,
    pub prs: Vec<PrRow>,
    pub branches: Vec<BranchRow>,
    pub prs_truncated: bool,
}

fn s(v: &Value, k: &str) -> String {
    field(v, k).unwrap_or_default().to_string()
}
fn n(v: &Value, k: &str) -> u32 {
    v.get(k).and_then(Value::as_u64).unwrap_or(0) as u32
}

fn archived_path(repo: &str) -> std::path::PathBuf {
    std::path::Path::new(repo).join(".pulsesdeck").join("archived-branches.json")
}

fn read_archived(repo: &str) -> Vec<String> {
    std::fs::read_to_string(archived_path(repo))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

fn build_overview(repo: &str) -> Result<Overview, String> {
    let default_branch = run(repo, "gh", &["repo", "view", "--json", "defaultBranchRef", "-q", ".defaultBranchRef.name"])?
        .trim()
        .to_string();
    let current_branch = run(repo, "git", &["rev-parse", "--abbrev-ref", "HEAD"])?.trim().to_string();

    let raw = json_list(
        repo,
        &[
            "pr", "list", "--state", "open", "--limit", "100", "--json",
            "number,title,author,headRefName,baseRefName,isDraft,reviewDecision,statusCheckRollup,additions,deletions,changedFiles,createdAt,updatedAt,url",
        ],
    )?;
    let prs_truncated = raw.len() >= 100;
    let mut open_heads = HashSet::new();
    let prs: Vec<PrRow> = raw
        .iter()
        .map(|p| {
            let checks = p.get("statusCheckRollup").and_then(Value::as_array).cloned().unwrap_or_default();
            let ci = ci_state(&checks);
            let review = field(p, "reviewDecision").filter(|r| !r.is_empty());
            let head = s(p, "headRefName");
            open_heads.insert(head.clone());
            PrRow {
                number: n(p, "number"),
                title: s(p, "title"),
                author: p
                    .get("author")
                    .and_then(|a| field(a, "login"))
                    .unwrap_or("inconnu")
                    .to_string(),
                head_ref: head,
                base_ref: s(p, "baseRefName"),
                url: s(p, "url"),
                group: pr_group(p.get("isDraft").and_then(Value::as_bool).unwrap_or(false), review, ci),
                ci,
                review_decision: review.map(String::from),
                additions: n(p, "additions"),
                deletions: n(p, "deletions"),
                changed_files: n(p, "changedFiles"),
                created_at: s(p, "createdAt"),
                updated_at: s(p, "updatedAt"),
            }
        })
        .collect();

    let mut merged: HashSet<String> = json_list(
        repo,
        &["pr", "list", "--state", "merged", "--limit", "100", "--json", "headRefName"],
    )?
    .iter()
    .map(|p| s(p, "headRefName"))
    .collect();

    let _ = run(repo, "git", &["fetch", "--prune", "origin"]);
    let strip = |l: &str| l.strip_prefix("origin/").map(String::from);
    let merge_arg = format!("--merged=origin/{default_branch}");
    if let Ok(out) = run(
        repo,
        "git",
        &["for-each-ref", "refs/remotes/origin", &merge_arg, "--format=%(refname:short)"],
    ) {
        merged.extend(out.lines().filter_map(strip));
    }
    let archived: HashSet<String> = read_archived(repo).into_iter().collect();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);

    let refs = run(
        repo,
        "git",
        &["for-each-ref", "refs/remotes/origin", "--format=%(refname:short)|%(committerdate:unix)|%(authorname)"],
    )?;
    let mut branches = Vec::new();
    for line in refs.lines() {
        let mut it = line.splitn(3, '|');
        let (Some(r), Some(ts), Some(author)) = (it.next(), it.next(), it.next()) else { continue };
        let Some(name) = strip(r) else { continue };
        if name == "HEAD" {
            continue;
        }
        let last_commit = ts.parse().unwrap_or(0);
        let ctx = BranchCtx {
            default_branch: &default_branch,
            current_branch: &current_branch,
            open_pr_heads: &open_heads,
            merged: &merged,
            archived: &archived,
            now,
            last_commit,
        };
        branches.push(BranchRow {
            group: branch_group(&name, &ctx),
            has_open_pr: open_heads.contains(&name),
            name,
            last_commit,
            author: author.to_string(),
        });
    }
    Ok(Overview { default_branch, current_branch, prs, branches, prs_truncated })
}

#[tauri::command(async)]
pub fn gh_overview(repo: String) -> Result<Overview, String> {
    build_overview(&repo)
}

#[derive(Serialize)]
pub struct CheckRow {
    pub name: String,
    pub state: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentRow {
    pub author: String,
    pub body: String,
    pub created_at: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewerRow {
    pub author: String,
    pub state: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrFileRow {
    pub path: String,
    pub additions: u32,
    pub deletions: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrDetail {
    pub body: String,
    pub mergeable: String,
    pub merge_state_status: String,
    pub review_decision: String,
    pub labels: Vec<String>,
    pub reviewers: Vec<ReviewerRow>,
    pub commits_count: u32,
    pub files: Vec<PrFileRow>,
    pub checks: Vec<CheckRow>,
    pub comments: Vec<CommentRow>,
}

fn collect_reviewers(reviews: &[Value], requests: &[Value]) -> Vec<ReviewerRow> {
    let mut order: Vec<String> = Vec::new();
    let mut states: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    for r in reviews {
        let Some(author) = r.get("author").and_then(|a| field(a, "login")).filter(|x| !x.is_empty()) else {
            continue;
        };
        let state = s(r, "state");
        if !states.contains_key(author) {
            order.push(author.to_string());
        }
        // Keep the most recent non-empty review state (gh returns reviews chronologically).
        if !state.is_empty() {
            states.insert(author.to_string(), state);
        }
    }
    for req in requests {
        let name = field(req, "login")
            .or_else(|| field(req, "name"))
            .or_else(|| field(req, "slug"));
        let Some(author) = name.filter(|x| !x.is_empty()) else {
            continue;
        };
        if !states.contains_key(author) {
            order.push(author.to_string());
            states.insert(author.to_string(), "PENDING".to_string());
        }
    }
    order
        .into_iter()
        .filter_map(|author| states.remove(&author).map(|state| ReviewerRow { author, state }))
        .collect()
}

#[tauri::command(async)]
pub fn gh_pr_detail(repo: String, number: u32) -> Result<PrDetail, String> {
    let out = run(
        &repo,
        "gh",
        &[
            "pr",
            "view",
            &number.to_string(),
            "--json",
            "body,statusCheckRollup,comments,mergeable,mergeStateStatus,reviewDecision,labels,reviews,reviewRequests,commits,files",
        ],
    )?;
    let v: Value = serde_json::from_str(&out).map_err(|_| "Réponse gh illisible".to_string())?;
    let arr = |k: &str| v.get(k).and_then(Value::as_array).cloned().unwrap_or_default();
    let reviews = arr("reviews");
    let requests = arr("reviewRequests");
    Ok(PrDetail {
        body: s(&v, "body"),
        mergeable: s(&v, "mergeable"),
        merge_state_status: s(&v, "mergeStateStatus"),
        review_decision: s(&v, "reviewDecision"),
        labels: arr("labels")
            .iter()
            .filter_map(|l| field(l, "name").map(str::to_string))
            .collect(),
        reviewers: collect_reviewers(&reviews, &requests),
        commits_count: arr("commits").len() as u32,
        files: arr("files")
            .iter()
            .map(|f| PrFileRow {
                path: s(f, "path"),
                additions: n(f, "additions"),
                deletions: n(f, "deletions"),
            })
            .collect(),
        checks: arr("statusCheckRollup")
            .iter()
            .map(|c| CheckRow {
                // CheckRun: name + conclusion/status ; StatusContext: context + state
                name: field(c, "name").or(field(c, "context")).unwrap_or("?").to_string(),
                state: ["conclusion", "state", "status"]
                    .iter()
                    .filter_map(|k| field(c, k).filter(|x| !x.is_empty()))
                    .next()
                    .unwrap_or("")
                    .to_string(),
            })
            .collect(),
        comments: arr("comments")
            .iter()
            .map(|c| CommentRow {
                author: c.get("author").and_then(|a| field(a, "login")).unwrap_or("inconnu").to_string(),
                body: s(c, "body"),
                created_at: s(c, "createdAt"),
            })
            .collect(),
    })
}

/// Ajoute ou retire `name` ; résultat trié, sans doublon.
pub fn toggle_archived(mut list: Vec<String>, name: &str, archived: bool) -> Vec<String> {
    list.retain(|b| b != name);
    if archived {
        list.push(name.to_string());
    }
    list.sort();
    list.dedup();
    list
}

#[tauri::command(async)]
pub fn gh_pr_action(repo: String, number: u32, action: String, delete_branch: Option<bool>) -> Result<(), String> {
    let n = number.to_string();
    let del = delete_branch.unwrap_or(true);
    let mut args: Vec<&str> = match action.as_str() {
        "ready" => vec!["pr", "ready", &n],
        "merge" => vec!["pr", "merge", &n, "--merge"],
        "squash" => vec!["pr", "merge", &n, "--squash"],
        "rebase" => vec!["pr", "merge", &n, "--rebase"],
        "close" => vec!["pr", "close", &n],
        _ => return Err("action inconnue".into()),
    };
    if del && matches!(action.as_str(), "merge" | "squash" | "rebase") {
        args.push("--delete-branch");
    }
    run(&repo, "gh", &args).map(|_| ())
}

/// Ouvre la PR dans le navigateur (`window.open` ne sort pas du webview Tauri).
#[tauri::command(async)]
pub fn gh_open_pr(repo: String, number: u32) -> Result<(), String> {
    run(&repo, "gh", &["pr", "view", &number.to_string(), "--web"]).map(|_| ())
}

/// Poste un commentaire sur la PR via `gh pr comment`.
#[tauri::command(async)]
pub fn gh_pr_comment(repo: String, number: u32, body: String) -> Result<(), String> {
    if body.trim().is_empty() {
        return Err("Commentaire vide".into());
    }
    run(&repo, "gh", &["pr", "comment", &number.to_string(), "--body", &body]).map(|_| ())
}

/// Garde commune suppression/archivage : recalcule le groupe côté Rust.
fn guard(repo: &str, name: &str) -> Result<(), String> {
    removable(name, BranchGroup::Active, false)?; // nom valide avant tout appel
    let ov = build_overview(repo)?;
    let b = ov
        .branches
        .iter()
        .find(|b| b.name == name)
        .ok_or_else(|| format!("Branche introuvable : « {name} »"))?;
    removable(name, b.group, b.has_open_pr)
}

#[tauri::command(async)]
pub fn gh_delete_branch(repo: String, name: String) -> Result<(), String> {
    guard(&repo, &name)?;
    let endpoint = format!("repos/{{owner}}/{{repo}}/git/refs/heads/{name}");
    run(&repo, "gh", &["api", "-X", "DELETE", &endpoint]).map(|_| ())
}

#[tauri::command(async)]
pub fn gh_archive_branch(repo: String, name: String, archived: bool) -> Result<(), String> {
    if archived {
        guard(&repo, &name)?;
    } else {
        removable(&name, BranchGroup::Active, false)?;
    }
    let path = archived_path(&repo);
    let list = toggle_archived(read_archived(&repo), &name, archived);
    let dir = path.parent().ok_or("Chemin invalide")?;
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let tmp = dir.join("archived-branches.json.tmp");
    let json = serde_json::to_string_pretty(&list).map_err(|e| e.to_string())?;
    std::fs::write(&tmp, json).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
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
    fn translate_error_maps_known_messages() {
        assert!(translate_error("", true).contains("brew install gh"));
        assert!(translate_error("To get started with GitHub CLI, please run:  gh auth login", false)
            .contains("gh auth login"));
        assert!(translate_error("fatal: not a git repository", false).contains("pas de dépôt GitHub"));
        assert!(translate_error("none of the git remotes point to a known GitHub host", false)
            .contains("pas de dépôt GitHub"));
        assert!(translate_error("no git remotes found", false).contains("pas de dépôt GitHub"));
        assert_eq!(translate_error("boom", false), "boom");
    }

    #[test]
    fn toggle_archived_adds_removes_and_dedups() {
        let l = toggle_archived(vec!["b".into()], "a", true);
        assert_eq!(l, vec!["a", "b"]);
        assert_eq!(toggle_archived(l.clone(), "a", true), vec!["a", "b"]);
        assert_eq!(toggle_archived(l.clone(), "zz", false), vec!["a", "b"]);
        assert_eq!(toggle_archived(l, "a", false), vec!["b"]);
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
