//! Connecteur Forgejo (Docker local ou instance distante) via API REST v1.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Component, Path, PathBuf};
use std::process::Command;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ForgejoCi {
    Passing,
    Failing,
    Pending,
    None,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ForgejoComment {
    pub author: String,
    pub body: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ForgejoPrRow {
    pub number: u32,
    pub title: String,
    pub author: String,
    pub url: String,
    pub head_ref: String,
    pub base_ref: String,
    pub is_draft: bool,
    pub group: String,
    pub ci: ForgejoCi,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ForgejoBranchRow {
    pub name: String,
    pub group: String,
    pub last_commit_at: String,
    pub last_author: String,
    pub open_pr: Option<u32>,
    pub is_current: bool,
    pub is_default: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ForgejoCommitRow {
    pub sha: String,
    pub short_sha: String,
    pub message: String,
    pub author: String,
    pub date: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ForgejoOverview {
    pub owner: String,
    pub repo_name: String,
    pub default_branch: String,
    pub current_branch: String,
    pub html_url: String,
    pub prs: Vec<ForgejoPrRow>,
    pub branches: Vec<ForgejoBranchRow>,
    pub commits: Vec<ForgejoCommitRow>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ForgejoRepoRow {
    pub id: u64,
    pub owner: String,
    pub name: String,
    pub full_name: String,
    pub private: bool,
    pub description: String,
    pub html_url: String,
    pub clone_url: String,
    pub default_branch: String,
    pub open_prs_count: u64,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ForgejoPrDetail {
    pub number: u32,
    pub title: String,
    pub body: String,
    pub author: String,
    pub url: String,
    pub head_ref: String,
    pub base_ref: String,
    pub mergeable: bool,
    pub ci: ForgejoCi,
    pub diff: String,
    pub comments: Vec<ForgejoComment>,
}

fn git_out(repo: &str, args: &[&str]) -> Option<String> {
    let out = Command::new("git").args(args).current_dir(repo).output().ok()?;
    if out.status.success() {
        Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
    } else {
        None
    }
}

/// Extrait (owner, repo) uniquement depuis un remote pointant vers `forgejo_url` ou nommé `forgejo`.
/// Ne retombe jamais sur un remote GitHub (`origin` github.com) pour éviter de mélanger les deux forges.
fn parse_owner_repo(repo_dir: &str, forgejo_url: &str) -> Result<(String, String), String> {
    if repo_dir.trim().is_empty() {
        return Err("Aucun dossier de code configuré pour ce projet.".into());
    }
    let host = base_url(forgejo_url)
        .trim_start_matches("https://")
        .trim_start_matches("http://")
        .split('/')
        .next()
        .unwrap_or("")
        .to_string();

    let remotes_raw = git_out(repo_dir, &["remote", "-v"]).unwrap_or_default();
    let mut matched_remote: Option<String> = None;
    for line in remotes_raw.lines() {
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.len() >= 2 {
            let name = parts[0];
            let r_url = parts[1];
            if (!host.is_empty() && r_url.contains(&host)) || name == "forgejo" {
                matched_remote = Some(r_url.to_string());
                break;
            }
        }
    }

    let remote = matched_remote.ok_or_else(|| {
        format!(
            "NO_FORGEJO_REMOTE: Ce projet n'est pas encore lié à Forgejo ({}).",
            base_url(forgejo_url)
        )
    })?;
    let trimmed = remote.trim().trim_end_matches('/').trim_end_matches(".git");

    // Format SSH : git@host:owner/repo
    if let Some(after_colon) = trimmed.split_once(':').map(|x| x.1) {
        if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") && !trimmed.starts_with("ssh://") {
            let parts: Vec<&str> = after_colon.split('/').filter(|s| !s.is_empty()).collect();
            if parts.len() >= 2 {
                return Ok((parts[parts.len() - 2].to_string(), parts[parts.len() - 1].to_string()));
            }
        }
    }

    // Format HTTP(S) / ssh://host/owner/repo
    let parts: Vec<&str> = trimmed.split('/').filter(|s| !s.is_empty()).collect();
    if parts.len() >= 2 {
        return Ok((parts[parts.len() - 2].to_string(), parts[parts.len() - 1].to_string()));
    }
    Err(format!("Impossible d'extraire owner/repo depuis le remote : {remote}"))
}

fn resolve_owner_repo(
    repo_dir: &str,
    forgejo_url: &str,
    target_repo: Option<&str>,
) -> Result<(String, String), String> {
    if let Some(tr) = target_repo.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some((owner, name)) = tr.split_once('/') {
            let owner = owner.trim();
            let name = name.trim().trim_end_matches(".git");
            if !owner.is_empty() && !name.is_empty() {
                return Ok((owner.to_string(), name.to_string()));
            }
        }
        return Err(format!("Format de dépôt Forgejo invalide : « {tr} » (attendu : owner/repo)."));
    }
    parse_owner_repo(repo_dir, forgejo_url)
}

fn base_url(url: &str) -> String {
    let u = url.trim().trim_end_matches('/');
    if u.is_empty() {
        "http://localhost:3000".into()
    } else {
        u.to_string()
    }
}

fn fj_curl(url: &str, token: &str, method: &str, path: &str, body: Option<&str>) -> Result<String, String> {
    let full = format!("{}{}", base_url(url), path);
    let mut cmd = Command::new("curl");
    cmd.args(["-sS", "-w", "\n%{http_code}", "-X", method, &full]);
    if !token.trim().is_empty() {
        cmd.arg("-H").arg(format!("Authorization: token {}", token.trim()));
    }
    if let Some(b) = body {
        cmd.arg("-H").arg("Content-Type: application/json");
        cmd.arg("-d").arg(b);
    }

    let out = cmd.output().map_err(|e| format!("Erreur curl : {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if err.is_empty() {
            format!("Impossible de joindre Forgejo sur {}", base_url(url))
        } else {
            format!("Forgejo inaccessible ({}) : {err}", base_url(url))
        });
    }

    let raw = String::from_utf8_lossy(&out.stdout).to_string();
    let (resp_body, code_str) = raw.rsplit_once('\n').unwrap_or((&raw, "0"));
    let code: u16 = code_str.trim().parse().unwrap_or(0);
    if code >= 400 || code == 0 {
        let msg = serde_json::from_str::<Value>(resp_body)
            .ok()
            .and_then(|v| v["message"].as_str().map(str::to_string))
            .unwrap_or_else(|| resp_body.trim().to_string());
        return Err(format!("Forgejo HTTP {code} : {msg}"));
    }
    Ok(resp_body.to_string())
}

fn fj_json(url: &str, token: &str, method: &str, path: &str, body: Option<&str>) -> Result<Value, String> {
    let raw = fj_curl(url, token, method, path, body)?;
    if raw.trim().is_empty() {
        return Ok(Value::Null);
    }
    serde_json::from_str(&raw).map_err(|e| format!("Réponse JSON Forgejo invalide : {e}"))
}

fn map_ci(state: &str) -> ForgejoCi {
    match state {
        "success" => ForgejoCi::Passing,
        "failure" | "error" => ForgejoCi::Failing,
        "pending" | "running" => ForgejoCi::Pending,
        _ => ForgejoCi::None,
    }
}

#[tauri::command]
pub fn forgejo_overview(
    repo: String,
    url: String,
    token: String,
    target_repo: Option<String>,
) -> Result<ForgejoOverview, String> {
    let (owner, repo_name) = resolve_owner_repo(&repo, &url, target_repo.as_deref())?;
    let prefix = format!("/api/v1/repos/{owner}/{repo_name}");
    let same_local_repo = match parse_owner_repo(&repo, &url) {
        Ok((lo, lr)) => lo == owner && lr == repo_name,
        Err(_) => false,
    };
    let current_branch = if same_local_repo {
        git_out(&repo, &["rev-parse", "--abbrev-ref", "HEAD"]).unwrap_or_default()
    } else {
        String::new()
    };

    let repo_info = fj_json(&url, &token, "GET", &prefix, None).map_err(|e| {
        if e.contains("404") {
            format!("Dépôt « {owner}/{repo_name} » introuvable sur {} ({e}). Ajoute un remote : git remote add forgejo {}/<ton-user>/<ton-repo>.git", base_url(&url), base_url(&url))
        } else {
            e
        }
    })?;
    let default_branch = repo_info["default_branch"].as_str().unwrap_or("main").to_string();
    let html_url = repo_info["html_url"].as_str().unwrap_or("").to_string();

    let pulls_val = fj_json(&url, &token, "GET", &format!("{prefix}/pulls?state=open&limit=30"), None)
        .or_else(|e| if e.contains("HTTP 404") { Ok(Value::Array(vec![])) } else { Err(e) })?;
    let mut prs = Vec::new();
    let mut pr_by_branch = std::collections::HashMap::<String, u32>::new();

    if let Some(arr) = pulls_val.as_array() {
        for p in arr {
            let number = p["number"].as_u64().unwrap_or(0) as u32;
            let title = p["title"].as_str().unwrap_or("").to_string();
            let author = p["user"]["login"].as_str().unwrap_or("").to_string();
            let pr_url = p["html_url"].as_str().unwrap_or("").to_string();
            let head_ref = p["head"]["ref"].as_str().unwrap_or("").to_string();
            let base_ref = p["base"]["ref"].as_str().unwrap_or("").to_string();
            let is_draft = p["draft"].as_bool().unwrap_or(false) || title.starts_with("[WIP]");
            let updated_at = p["updated_at"].as_str().unwrap_or("").to_string();
            let head_sha = p["head"]["sha"].as_str().unwrap_or("");

            let ci = if !head_sha.is_empty() {
                fj_json(&url, &token, "GET", &format!("{prefix}/commits/{head_sha}/status"), None)
                    .ok()
                    .and_then(|s| s["state"].as_str().map(map_ci))
                    .unwrap_or(ForgejoCi::None)
            } else {
                ForgejoCi::None
            };

            let group = if is_draft {
                "draft".to_string()
            } else if ci == ForgejoCi::Failing {
                "failing".to_string()
            } else {
                "ready".to_string()
            };

            if !head_ref.is_empty() {
                pr_by_branch.insert(head_ref.clone(), number);
            }

            prs.push(ForgejoPrRow {
                number,
                title,
                author,
                url: pr_url,
                head_ref,
                base_ref,
                is_draft,
                group,
                ci,
                updated_at,
            });
        }
    }

    let branches_val = fj_json(&url, &token, "GET", &format!("{prefix}/branches?limit=50"), None)
        .or_else(|e| if e.contains("HTTP 404") { Ok(Value::Array(vec![])) } else { Err(e) })?;
    let mut branches = Vec::new();
    if let Some(arr) = branches_val.as_array() {
        for b in arr {
            let name = b["name"].as_str().unwrap_or("").to_string();
            if name.is_empty() {
                continue;
            }
            let is_default = name == default_branch;
            let is_current = name == current_branch;
            let open_pr = pr_by_branch.get(&name).copied();
            let last_commit_at = b["commit"]["timestamp"].as_str().unwrap_or("").to_string();
            let last_author = b["commit"]["author"]["name"].as_str().unwrap_or("").to_string();

            let group = if is_default || is_current || open_pr.is_some() {
                "active".to_string()
            } else {
                "inactive".to_string()
            };

            branches.push(ForgejoBranchRow {
                name,
                group,
                last_commit_at,
                last_author,
                open_pr,
                is_current,
                is_default,
            });
        }
    }

    let mut commits = Vec::new();
    if !branches.is_empty() {
        let target_branch = if branches.iter().any(|b| b.name == default_branch) {
            default_branch.as_str()
        } else if branches.iter().any(|b| b.name == current_branch) {
            current_branch.as_str()
        } else {
            branches[0].name.as_str()
        };
        let encoded_sha = target_branch
            .replace('%', "%25")
            .replace('#', "%23")
            .replace('&', "%26")
            .replace('?', "%3F")
            .replace(' ', "%20");
        let commits_val = fj_json(
            &url,
            &token,
            "GET",
            &format!("{prefix}/commits?sha={encoded_sha}&limit=15"),
            None,
        )
        .or_else(|e| if e.contains("HTTP 404") { Ok(Value::Array(vec![])) } else { Err(e) })?;
        if let Some(arr) = commits_val.as_array() {
            for c in arr {
                let sha = c["sha"].as_str().unwrap_or("").to_string();
                let short_sha = sha.chars().take(7).collect();
                let message = c["commit"]["message"]
                    .as_str()
                    .unwrap_or("")
                    .lines()
                    .next()
                    .unwrap_or("")
                    .to_string();
                let author = c["commit"]["author"]["name"].as_str().unwrap_or("").to_string();
                let date = c["commit"]["author"]["date"].as_str().unwrap_or("").to_string();
                let c_url = c["html_url"].as_str().unwrap_or("").to_string();
                commits.push(ForgejoCommitRow {
                    sha,
                    short_sha,
                    message,
                    author,
                    date,
                    url: c_url,
                });
            }
        }
    }

    Ok(ForgejoOverview {
        owner,
        repo_name,
        default_branch,
        current_branch,
        html_url,
        prs,
        branches,
        commits,
    })
}

#[tauri::command]
pub fn forgejo_pr_detail(
    repo: String,
    url: String,
    token: String,
    number: u32,
    target_repo: Option<String>,
) -> Result<ForgejoPrDetail, String> {
    let (owner, repo_name) = resolve_owner_repo(&repo, &url, target_repo.as_deref())?;
    let prefix = format!("/api/v1/repos/{owner}/{repo_name}");

    let p = fj_json(&url, &token, "GET", &format!("{prefix}/pulls/{number}"), None)?;
    let diff = fj_curl(&url, &token, "GET", &format!("{prefix}/pulls/{number}.diff"), None).unwrap_or_default();
    let comments_val = fj_json(&url, &token, "GET", &format!("{prefix}/issues/{number}/comments"), None)
        .unwrap_or(Value::Array(vec![]));

    let head_sha = p["head"]["sha"].as_str().unwrap_or("");
    let ci = if !head_sha.is_empty() {
        fj_json(&url, &token, "GET", &format!("{prefix}/commits/{head_sha}/status"), None)
            .ok()
            .and_then(|s| s["state"].as_str().map(map_ci))
            .unwrap_or(ForgejoCi::None)
    } else {
        ForgejoCi::None
    };

    let mut comments = Vec::new();
    if let Some(arr) = comments_val.as_array() {
        for c in arr {
            comments.push(ForgejoComment {
                author: c["user"]["login"].as_str().unwrap_or("").to_string(),
                body: c["body"].as_str().unwrap_or("").to_string(),
                created_at: c["created_at"].as_str().unwrap_or("").to_string(),
            });
        }
    }

    Ok(ForgejoPrDetail {
        number,
        title: p["title"].as_str().unwrap_or("").to_string(),
        body: p["body"].as_str().unwrap_or("").to_string(),
        author: p["user"]["login"].as_str().unwrap_or("").to_string(),
        url: p["html_url"].as_str().unwrap_or("").to_string(),
        head_ref: p["head"]["ref"].as_str().unwrap_or("").to_string(),
        base_ref: p["base"]["ref"].as_str().unwrap_or("").to_string(),
        mergeable: p["mergeable"].as_bool().unwrap_or(false),
        ci,
        diff,
        comments,
    })
}

#[tauri::command]
pub fn forgejo_pr_action(
    repo: String,
    url: String,
    token: String,
    number: u32,
    action: String,
    delete_branch: Option<bool>,
    target_repo: Option<String>,
) -> Result<(), String> {
    let (owner, repo_name) = resolve_owner_repo(&repo, &url, target_repo.as_deref())?;
    let prefix = format!("/api/v1/repos/{owner}/{repo_name}");

    match action.as_str() {
        "merge" | "squash" | "rebase" => {
            let body = json!({
                "Do": action,
                "delete_branch_after_merge": delete_branch.unwrap_or(false),
            })
            .to_string();
            fj_curl(&url, &token, "POST", &format!("{prefix}/pulls/{number}/merge"), Some(&body))?;
        }
        "close" => {
            let body = json!({ "state": "closed" }).to_string();
            fj_curl(&url, &token, "PATCH", &format!("{prefix}/pulls/{number}"), Some(&body))?;
        }
        other => return Err(format!("Action Forgejo inconnue : {other}")),
    }
    Ok(())
}

#[tauri::command]
pub fn forgejo_pr_comment(
    repo: String,
    url: String,
    token: String,
    number: u32,
    body: String,
    target_repo: Option<String>,
) -> Result<(), String> {
    let (owner, repo_name) = resolve_owner_repo(&repo, &url, target_repo.as_deref())?;
    let payload = json!({ "body": body }).to_string();
    fj_curl(
        &url,
        &token,
        "POST",
        &format!("/api/v1/repos/{owner}/{repo_name}/issues/{number}/comments"),
        Some(&payload),
    )?;
    Ok(())
}

#[tauri::command]
pub fn forgejo_delete_branch(
    repo: String,
    url: String,
    token: String,
    name: String,
    target_repo: Option<String>,
) -> Result<(), String> {
    let ov = forgejo_overview(repo.clone(), url.clone(), token.clone(), target_repo)?;
    let b = ov
        .branches
        .iter()
        .find(|x| x.name == name)
        .ok_or_else(|| format!("Branche introuvable sur Forgejo : {name}"))?;
    if b.is_default || b.is_current || b.open_pr.is_some() {
        return Err(format!("La branche « {name} » est protégée (défaut, courante ou PR ouverte)."));
    }
    fj_curl(
        &url,
        &token,
        "DELETE",
        &format!("/api/v1/repos/{}/{}/branches/{name}", ov.owner, ov.repo_name),
        None,
    )?;
    Ok(())
}

#[tauri::command]
pub fn forgejo_list_repos(url: String, token: String) -> Result<Vec<ForgejoRepoRow>, String> {
    let val = fj_json(&url, &token, "GET", "/api/v1/user/repos?limit=50", None)?;
    let mut repos = Vec::new();
    if let Some(arr) = val.as_array() {
        for r in arr {
            repos.push(ForgejoRepoRow {
                id: r["id"].as_u64().unwrap_or(0),
                owner: r["owner"]["login"].as_str().unwrap_or("").to_string(),
                name: r["name"].as_str().unwrap_or("").to_string(),
                full_name: r["full_name"].as_str().unwrap_or("").to_string(),
                private: r["private"].as_bool().unwrap_or(false),
                description: r["description"].as_str().unwrap_or("").to_string(),
                html_url: r["html_url"].as_str().unwrap_or("").to_string(),
                clone_url: r["clone_url"].as_str().unwrap_or("").to_string(),
                default_branch: r["default_branch"].as_str().unwrap_or("main").to_string(),
                open_prs_count: r["open_pr_counter"].as_u64().unwrap_or(0),
                updated_at: r["updated_at"].as_str().unwrap_or("").to_string(),
            });
        }
    }
    Ok(repos)
}

#[tauri::command]
pub fn forgejo_link_repo(repo_dir: String, clone_url: String, push: bool) -> Result<String, String> {
    if repo_dir.trim().is_empty() {
        return Err("Aucun dossier local configuré pour ce projet.".into());
    }
    let has_fj = git_out(&repo_dir, &["remote", "get-url", "forgejo"]).is_some();
    let remote_args = if has_fj {
        vec!["remote", "set-url", "forgejo", &clone_url]
    } else {
        vec!["remote", "add", "forgejo", &clone_url]
    };
    let out = Command::new("git")
        .args(&remote_args)
        .current_dir(&repo_dir)
        .output()
        .map_err(|e| format!("Erreur git remote : {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }

    if push {
        let branch = git_out(&repo_dir, &["rev-parse", "--abbrev-ref", "HEAD"]).unwrap_or_else(|| "main".into());
        let p_out = Command::new("git")
            .args(["push", "-u", "forgejo", &branch])
            .current_dir(&repo_dir)
            .output()
            .map_err(|e| format!("Erreur git push : {e}"))?;
        if !p_out.status.success() {
            return Err(format!(
                "Remote ajouté, mais échec du push : {}",
                String::from_utf8_lossy(&p_out.stderr).trim()
            ));
        }
        return Ok(format!("Remote 'forgejo' lié et branche '{branch}' poussée."));
    }
    Ok("Remote 'forgejo' lié.".into())
}

#[tauri::command]
pub fn forgejo_create_repo(
    url: String,
    token: String,
    name: String,
    description: String,
    private: bool,
    local_repo_dir: Option<String>,
    link_and_push: Option<bool>,
) -> Result<ForgejoRepoRow, String> {
    let payload = json!({
        "name": name.trim(),
        "description": description.trim(),
        "private": private,
        "auto_init": false
    })
    .to_string();
    let r = fj_json(&url, &token, "POST", "/api/v1/user/repos", Some(&payload))?;
    let row = ForgejoRepoRow {
        id: r["id"].as_u64().unwrap_or(0),
        owner: r["owner"]["login"].as_str().unwrap_or("").to_string(),
        name: r["name"].as_str().unwrap_or("").to_string(),
        full_name: r["full_name"].as_str().unwrap_or("").to_string(),
        private: r["private"].as_bool().unwrap_or(false),
        description: r["description"].as_str().unwrap_or("").to_string(),
        html_url: r["html_url"].as_str().unwrap_or("").to_string(),
        clone_url: r["clone_url"].as_str().unwrap_or("").to_string(),
        default_branch: r["default_branch"].as_str().unwrap_or("main").to_string(),
        open_prs_count: r["open_pr_counter"].as_u64().unwrap_or(0),
        updated_at: r["updated_at"].as_str().unwrap_or("").to_string(),
    };

    if link_and_push.unwrap_or(false) {
        if let Some(dir) = local_repo_dir.filter(|d| !d.trim().is_empty()) {
            let _ = forgejo_link_repo(dir, row.clone_url.clone(), true)?;
        }
    }
    Ok(row)
}

#[tauri::command]
pub fn forgejo_delete_repo(url: String, token: String, owner: String, name: String) -> Result<(), String> {
    fj_curl(&url, &token, "DELETE", &format!("/api/v1/repos/{owner}/{name}"), None)?;
    Ok(())
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ForgejoPublishFile {
    pub path: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ForgejoPublishResult {
    pub repo: String,
    pub branch: String,
    pub commit_sha: String,
    pub changed: bool,
    pub pr_url: Option<String>,
    pub message: String,
}

fn sanitize_rel_path(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim().trim_start_matches('/');
    if trimmed.is_empty() {
        return Err("Chemin de fichier vide.".into());
    }
    let p = Path::new(trimmed);
    let mut clean = PathBuf::new();
    for comp in p.components() {
        match comp {
            Component::Normal(s) => {
                if s == ".git" && clean.as_os_str().is_empty() {
                    return Err("Modification du dossier .git interdite.".into());
                }
                clean.push(s);
            }
            Component::CurDir => {}
            _ => return Err(format!("Chemin relatif invalide : « {raw} »")),
        }
    }
    if clean.as_os_str().is_empty() {
        return Err(format!("Chemin relatif invalide : « {raw} »"));
    }
    Ok(clean)
}

fn git_run_with_auth(cwd: Option<&Path>, token: &str, args: &[&str]) -> Result<String, String> {
    let mut cmd = Command::new("git");
    if !token.trim().is_empty() {
        cmd.arg("-c")
            .arg(format!("http.extraHeader=Authorization: token {}", token.trim()));
    }
    cmd.args(args);
    if let Some(dir) = cwd {
        cmd.current_dir(dir);
    }
    let out = cmd.output().map_err(|e| format!("Erreur git : {e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
        return Err(if !stderr.is_empty() { stderr } else { stdout });
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

#[tauri::command]
pub fn forgejo_publish(
    url: String,
    token: String,
    target_repo: String,
    branch: Option<String>,
    commit_message: String,
    files: Vec<ForgejoPublishFile>,
    delete_paths: Option<Vec<String>>,
    pr_title: Option<String>,
    pr_body: Option<String>,
) -> Result<ForgejoPublishResult, String> {
    let (owner, repo_name) = resolve_owner_repo("", &url, Some(&target_repo))?;
    let full_repo = format!("{owner}/{repo_name}");
    let msg = commit_message.trim();
    if msg.is_empty() {
        return Err("Le message de commit est requis.".into());
    }
    let deletes = delete_paths.unwrap_or_default();
    if files.is_empty() && deletes.is_empty() {
        return Err("Aucun fichier à publier ou supprimer.".into());
    }

    let mut parsed_files = Vec::with_capacity(files.len());
    for f in &files {
        parsed_files.push((sanitize_rel_path(&f.path)?, f.content.as_str()));
    }
    let mut parsed_deletes = Vec::with_capacity(deletes.len());
    for d in &deletes {
        parsed_deletes.push(sanitize_rel_path(d)?);
    }

    let prefix = format!("/api/v1/repos/{owner}/{repo_name}");
    let repo_info = fj_json(&url, &token, "GET", &prefix, None).map_err(|e| {
        if e.contains("404") {
            format!("Dépôt « {full_repo} » introuvable sur {}.", base_url(&url))
        } else {
            e
        }
    })?;
    let default_branch = repo_info["default_branch"].as_str().unwrap_or("main").to_string();
    let clone_url = repo_info["clone_url"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| format!("{}/{full_repo}.git", base_url(&url)));

    let target_branch = branch
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&default_branch)
        .to_string();

    let home = std::env::var("HOME").unwrap_or_else(|_| "/tmp".into());
    let cache_dir = PathBuf::from(home)
        .join(".pulsesdeck")
        .join("repos")
        .join(&owner)
        .join(&repo_name);

    if !cache_dir.join(".git").is_dir() {
        if let Some(parent) = cache_dir.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("Création cache repo impossible : {e}"))?;
        }
        let cache_str = cache_dir.to_string_lossy().to_string();
        git_run_with_auth(None, &token, &["clone", &clone_url, &cache_str])?;
    } else {
        git_run_with_auth(Some(&cache_dir), &token, &["remote", "set-url", "origin", &clone_url])?;
        git_run_with_auth(Some(&cache_dir), &token, &["fetch", "origin", "--prune"])?;
    }

    let remote_target = format!("origin/{target_branch}");
    let remote_default = format!("origin/{default_branch}");
    if git_run_with_auth(Some(&cache_dir), "", &["rev-parse", "--verify", &remote_target]).is_ok() {
        git_run_with_auth(Some(&cache_dir), "", &["checkout", "-B", &target_branch, &remote_target])?;
    } else if git_run_with_auth(Some(&cache_dir), "", &["rev-parse", "--verify", &remote_default]).is_ok() {
        git_run_with_auth(Some(&cache_dir), "", &["checkout", "-B", &target_branch, &remote_default])?;
    } else {
        git_run_with_auth(Some(&cache_dir), "", &["checkout", "-B", &target_branch])?;
    }

    for (rel, content) in parsed_files {
        let dest = cache_dir.join(rel);
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("Création dossier impossible : {e}"))?;
        }
        std::fs::write(&dest, content).map_err(|e| format!("Écriture fichier impossible : {e}"))?;
    }
    for rel in parsed_deletes {
        let dest = cache_dir.join(rel);
        if dest.exists() {
            let _ = std::fs::remove_file(&dest);
        }
    }

    if git_run_with_auth(Some(&cache_dir), "", &["config", "user.name"]).is_err() {
        let _ = git_run_with_auth(Some(&cache_dir), "", &["config", "user.name", "PulsesDeck Agent"]);
    }
    if git_run_with_auth(Some(&cache_dir), "", &["config", "user.email"]).is_err() {
        let _ = git_run_with_auth(Some(&cache_dir), "", &["config", "user.email", "agent@pulsesdeck.local"]);
    }

    git_run_with_auth(Some(&cache_dir), "", &["add", "-A"])?;
    let status = git_run_with_auth(Some(&cache_dir), "", &["status", "--porcelain"])?;
    if status.is_empty() {
        let sha = git_run_with_auth(Some(&cache_dir), "", &["rev-parse", "HEAD"]).unwrap_or_default();
        return Ok(ForgejoPublishResult {
            repo: full_repo,
            branch: target_branch,
            commit_sha: sha,
            changed: false,
            pr_url: None,
            message: "Aucun changement à publier.".into(),
        });
    }

    git_run_with_auth(Some(&cache_dir), "", &["commit", "-m", msg])?;
    git_run_with_auth(Some(&cache_dir), &token, &["push", "-u", "origin", &target_branch])?;
    let commit_sha = git_run_with_auth(Some(&cache_dir), "", &["rev-parse", "HEAD"]).unwrap_or_default();

    let mut pr_url = None;
    if let Some(title) = pr_title.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if target_branch != default_branch {
            let payload = json!({
                "title": title,
                "body": pr_body.unwrap_or_default(),
                "head": target_branch,
                "base": default_branch,
            })
            .to_string();
            if let Ok(pr) = fj_json(&url, &token, "POST", &format!("{prefix}/pulls"), Some(&payload)) {
                pr_url = pr["html_url"].as_str().map(str::to_string);
            }
        }
    }

    Ok(ForgejoPublishResult {
        repo: full_repo.clone(),
        branch: target_branch.clone(),
        commit_sha,
        changed: true,
        pr_url,
        message: format!("Publié sur {full_repo} ({target_branch})."),
    })
}
