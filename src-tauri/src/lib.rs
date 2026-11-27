//! Backend PulseDeck.
//!
//! - Accès au vault Markdown (~/PulseDeck par défaut, surchargeable via PULSEDECK_VAULT).
//! - Lancement de sessions Claude Code (`claude -p --output-format stream-json`)
//!   dont la sortie est diffusée aux fenêtres via l'événement `session-event`.
//! - Appels IA ponctuels (`claude -p --output-format json`) pour proposer cycles et pulses.

use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};

// ---------------------------------------------------------------------------
// Vault
// ---------------------------------------------------------------------------

fn vault_root() -> PathBuf {
    if let Ok(v) = std::env::var("PULSEDECK_VAULT") {
        if !v.trim().is_empty() {
            return PathBuf::from(v);
        }
    }
    let home = std::env::var("HOME").unwrap_or_else(|_| ".".into());
    PathBuf::from(home).join("PulseDeck")
}

/// Résout un chemin relatif au vault en refusant toute sortie du vault.
fn resolve(rel: &str) -> Result<PathBuf, String> {
    let p = Path::new(rel);
    for c in p.components() {
        match c {
            Component::Normal(_) | Component::CurDir => {}
            _ => return Err(format!("chemin refusé : {rel}")),
        }
    }
    Ok(vault_root().join(p))
}

const VAULT_README: &str = "# PulseDeck — cerveau\n\n\
Ce dossier est un vault Obsidian géré par PulseDeck.\n\n\
- `projects/<projet>/` : un projet, ses features, cycles et pulses (un fichier Markdown par ticket).\n\
- `brain/` : notes de connaissance. Un `[[lien]]` vers une note depuis un ticket l'injecte dans la session Claude Code.\n\
- `brain/journal/` : journal automatique des sessions Claude Code.\n";

#[derive(Serialize)]
struct VaultInfo {
    root: String,
}

#[tauri::command]
fn vault_init() -> Result<VaultInfo, String> {
    let root = vault_root();
    for d in ["projects", "brain", "brain/journal", ".obsidian", ".pulsedeck"] {
        fs::create_dir_all(root.join(d)).map_err(|e| e.to_string())?;
    }
    let readme = root.join("README.md");
    if !readme.exists() {
        fs::write(&readme, VAULT_README).map_err(|e| e.to_string())?;
    }
    let app_json = root.join(".obsidian/app.json");
    if !app_json.exists() {
        fs::write(&app_json, "{\n  \"newFileLocation\": \"folder\",\n  \"newFileFolderPath\": \"brain\"\n}\n")
            .map_err(|e| e.to_string())?;
    }
    Ok(VaultInfo { root: root.to_string_lossy().into_owned() })
}

#[derive(Serialize)]
struct MdFile {
    path: String,
    content: String,
}

/// Liste les fichiers .md d'un dossier (récursif si demandé) avec leur contenu.
#[tauri::command]
fn list_md(dir: String, recursive: bool) -> Result<Vec<MdFile>, String> {
    let base = resolve(&dir)?;
    let mut out = Vec::new();
    if base.exists() {
        walk(&base, recursive, &mut out)?;
    }
    let root = vault_root();
    Ok(out
        .into_iter()
        .map(|(p, content)| MdFile {
            path: p.strip_prefix(&root).unwrap_or(&p).to_string_lossy().into_owned(),
            content,
        })
        .collect())
}

fn walk(dir: &Path, recursive: bool, out: &mut Vec<(PathBuf, String)>) -> Result<(), String> {
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        if path.is_dir() {
            if recursive {
                walk(&path, true, out)?;
            }
        } else if name.ends_with(".md") {
            let content = fs::read_to_string(&path).map_err(|e| e.to_string())?;
            out.push((path, content));
        }
    }
    Ok(())
}

#[tauri::command]
fn list_dirs(dir: String) -> Result<Vec<String>, String> {
    let base = resolve(&dir)?;
    let mut out = Vec::new();
    if base.exists() {
        for entry in fs::read_dir(&base).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if entry.path().is_dir() && !name.starts_with('.') {
                out.push(name);
            }
        }
    }
    out.sort();
    Ok(out)
}

#[tauri::command]
fn read_text(path: String) -> Result<Option<String>, String> {
    let p = resolve(&path)?;
    if !p.exists() {
        return Ok(None);
    }
    fs::read_to_string(p).map(Some).map_err(|e| e.to_string())
}

#[tauri::command]
fn write_text(path: String, content: String) -> Result<(), String> {
    let p = resolve(&path)?;
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(p, content).map_err(|e| e.to_string())
}

/// « Supprime » un fichier en le déplaçant dans la corbeille Obsidian (.trash).
#[tauri::command]
fn trash_file(path: String) -> Result<(), String> {
    let p = resolve(&path)?;
    let trash = vault_root().join(".trash");
    fs::create_dir_all(&trash).map_err(|e| e.to_string())?;
    let name = p.file_name().ok_or("nom de fichier invalide")?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let dest = trash.join(format!("{stamp}-{}", name.to_string_lossy()));
    fs::rename(p, dest).map_err(|e| e.to_string())
}

/// Ouvre le vault (ou une note) dans Obsidian.
#[tauri::command]
fn open_in_obsidian(path: Option<String>) -> Result<(), String> {
    let target = match path {
        Some(p) => resolve(&p)?,
        None => vault_root(),
    };
    let url = format!("obsidian://open?path={}", url_encode(&target.to_string_lossy()));
    open_url(&url)
}

fn url_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' | b'/' => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

fn open_url(url: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let cmd = "open";
    #[cfg(not(target_os = "macos"))]
    let cmd = "xdg-open";
    Command::new(cmd).arg(url).spawn().map(|_| ()).map_err(|e| e.to_string())
}

// ---------------------------------------------------------------------------
// Claude Code
// ---------------------------------------------------------------------------

fn shell_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

fn expand_home(p: &str) -> String {
    if let Some(rest) = p.strip_prefix("~/") {
        if let Ok(home) = std::env::var("HOME") {
            return format!("{home}/{rest}");
        }
    }
    p.to_string()
}

/// Les apps macOS lancées depuis le Finder n'héritent pas du PATH du shell :
/// on passe par un shell de login et on ajoute les emplacements courants de `claude`.
fn claude_command(claude_path: &str, args: &str, cwd: &str) -> Result<Command, String> {
    let cwd = expand_home(cwd);
    if !Path::new(&cwd).is_dir() {
        return Err(format!("dossier introuvable : {cwd}"));
    }
    let home = std::env::var("HOME").unwrap_or_default();
    let path = format!(
        "{home}/.local/bin:{home}/.claude/local:/opt/homebrew/bin:/usr/local/bin:{}",
        std::env::var("PATH").unwrap_or_default()
    );
    let bin = if claude_path.trim().is_empty() { "claude".to_string() } else { expand_home(claude_path.trim()) };
    let shell = if Path::new("/bin/zsh").exists() { "/bin/zsh" } else { "/bin/sh" };
    let mut cmd = Command::new(shell);
    cmd.arg("-lc")
        .arg(format!("export PATH={}; exec {} {}", shell_quote(&path), shell_quote(&bin), args))
        .current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    Ok(cmd)
}

fn check_permission_mode(mode: &str) -> Result<&str, String> {
    match mode {
        "default" | "acceptEdits" | "plan" | "bypassPermissions" => Ok(mode),
        _ => Err(format!("mode de permission inconnu : {mode}")),
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SessionMeta {
    session_id: String,
    ticket_id: String,
    project: String,
    title: String,
    cwd: String,
    started_at: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SessionRecord {
    meta: SessionMeta,
    lines: Vec<String>,
    running: bool,
    exit_code: Option<i32>,
}

#[derive(Default)]
struct Sessions {
    records: Mutex<HashMap<String, SessionRecord>>,
    children: Mutex<HashMap<String, Arc<Mutex<Child>>>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SessionEvent {
    session_id: String,
    line: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SessionExit {
    session_id: String,
    code: Option<i32>,
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn start_session(
    app: AppHandle,
    state: State<'_, Sessions>,
    session_id: String,
    ticket_id: String,
    project: String,
    title: String,
    cwd: String,
    prompt: String,
    permission_mode: String,
    claude_path: String,
) -> Result<(), String> {
    let mode = check_permission_mode(&permission_mode)?;
    let args = format!("-p --output-format stream-json --verbose --permission-mode {mode}");
    let mut child = claude_command(&claude_path, &args, &cwd)?
        .spawn()
        .map_err(|e| format!("impossible de lancer claude : {e}"))?;

    // Le ticket est passé par stdin : pas de limite de taille ni de souci d'échappement.
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(prompt.as_bytes()).map_err(|e| e.to_string())?;
    }
    let stdout = child.stdout.take().ok_or("stdout indisponible")?;
    let stderr = child.stderr.take().ok_or("stderr indisponible")?;

    let started_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let meta = SessionMeta { session_id: session_id.clone(), ticket_id, project, title, cwd, started_at };
    state.records.lock().unwrap().insert(
        session_id.clone(),
        SessionRecord { meta, lines: Vec::new(), running: true, exit_code: None },
    );
    let child = Arc::new(Mutex::new(child));
    state.children.lock().unwrap().insert(session_id.clone(), child.clone());
    let _ = app.emit("sessions-changed", ());

    // Lecture de stderr : chaque ligne devient un événement {"type":"stderr"}.
    {
        let app = app.clone();
        let sid = session_id.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                let json = serde_json::json!({ "type": "stderr", "text": line }).to_string();
                push_line(&app, &sid, json);
            }
        });
    }

    // Lecture de stdout (stream-json, une ligne JSON par événement), puis attente de fin.
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if !line.trim().is_empty() {
                push_line(&app, &session_id, line);
            }
        }
        let code = loop {
            let status = child.lock().unwrap().try_wait();
            match status {
                Ok(Some(s)) => break s.code(),
                Ok(None) => std::thread::sleep(std::time::Duration::from_millis(100)),
                Err(_) => break None,
            }
        };
        let st = app.state::<Sessions>();
        if let Some(rec) = st.records.lock().unwrap().get_mut(&session_id) {
            rec.running = false;
            rec.exit_code = code;
        }
        st.children.lock().unwrap().remove(&session_id);
        let _ = app.emit("session-exit", SessionExit { session_id, code });
        let _ = app.emit("sessions-changed", ());
    });
    Ok(())
}

fn push_line(app: &AppHandle, sid: &str, line: String) {
    let st = app.state::<Sessions>();
    if let Some(rec) = st.records.lock().unwrap().get_mut(sid) {
        rec.lines.push(line.clone());
    }
    let _ = app.emit("session-event", SessionEvent { session_id: sid.to_string(), line });
}

#[tauri::command]
fn stop_session(state: State<'_, Sessions>, session_id: String) -> Result<(), String> {
    let child = state.children.lock().unwrap().get(&session_id).cloned();
    if let Some(child) = child {
        child.lock().unwrap().kill().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn list_sessions(state: State<'_, Sessions>) -> Vec<SessionRecord> {
    let mut v: Vec<SessionRecord> = state.records.lock().unwrap().values().cloned().collect();
    v.sort_by_key(|r| r.meta.started_at);
    v
}

/// Appel IA ponctuel (propositions de cycles / pulses). Retourne le texte de la réponse.
#[tauri::command]
async fn ai_ask(cwd: String, prompt: String, claude_path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut child = claude_command(&claude_path, "-p --output-format json", &cwd)?
            .spawn()
            .map_err(|e| format!("impossible de lancer claude : {e}"))?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin.write_all(prompt.as_bytes()).map_err(|e| e.to_string())?;
        }
        let out = child.wait_with_output().map_err(|e| e.to_string())?;
        let stdout = String::from_utf8_lossy(&out.stdout).to_string();
        if !out.status.success() && stdout.trim().is_empty() {
            return Err(format!("claude a échoué : {}", String::from_utf8_lossy(&out.stderr)));
        }
        let v: serde_json::Value =
            serde_json::from_str(stdout.trim()).map_err(|e| format!("réponse illisible ({e}) : {stdout}"))?;
        if v.get("is_error").and_then(|b| b.as_bool()).unwrap_or(false) {
            return Err(format!("claude a renvoyé une erreur : {}", v.get("result").cloned().unwrap_or_default()));
        }
        Ok(v.get("result").and_then(|r| r.as_str()).unwrap_or_default().to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Ouvre un nouvel onglet Terminal avec une session Claude Code interactive sur le ticket.
#[tauri::command]
fn open_in_terminal(cwd: String, prompt: String, claude_path: String) -> Result<(), String> {
    let cwd = expand_home(&cwd);
    let dir = vault_root().join(".pulsedeck/prompts");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let file = dir.join(format!("{stamp}.md"));
    fs::write(&file, prompt).map_err(|e| e.to_string())?;
    let bin = if claude_path.trim().is_empty() { "claude".to_string() } else { claude_path.trim().to_string() };
    let shell_cmd = format!(
        "cd {} && {} \"$(cat {})\"",
        shell_quote(&cwd),
        shell_quote(&expand_home(&bin)),
        shell_quote(&file.to_string_lossy())
    );
    let escaped = shell_cmd.replace('\\', "\\\\").replace('"', "\\\"");
    let script = format!("tell application \"Terminal\"\n activate\n do script \"{escaped}\"\nend tell");
    Command::new("osascript").arg("-e").arg(script).spawn().map(|_| ()).map_err(|e| e.to_string())
}

#[tauri::command]
fn open_sessions_window(app: AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("sessions") {
        let _ = w.show();
        return w.set_focus().map_err(|e| e.to_string());
    }
    WebviewWindowBuilder::new(&app, "sessions", WebviewUrl::App("index.html#sessions".into()))
        .title("PulseDeck — Sessions")
        .inner_size(1000.0, 800.0)
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(Sessions::default())
        .invoke_handler(tauri::generate_handler![
            vault_init,
            list_md,
            list_dirs,
            read_text,
            write_text,
            trash_file,
            open_in_obsidian,
            start_session,
            stop_session,
            list_sessions,
            ai_ask,
            open_in_terminal,
            open_sessions_window
        ])
        .run(tauri::generate_context!())
        .expect("erreur au démarrage de PulseDeck");
}
