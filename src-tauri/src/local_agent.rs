use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::process::Command;

const DEFAULT_ENDPOINT: &str = "http://localhost:11434/v1/chat/completions";
const DEFAULT_MODEL: &str = "qwen2.5-coder:7b";
const IGNORED_DIRS: &[&str] = &[".git", "node_modules", "target", "dist", ".next", ".claude"];

pub fn normalize_endpoint(url: &str) -> String {
    let u = url.trim();
    if u.is_empty() {
        DEFAULT_ENDPOINT.to_string()
    } else {
        u.to_string()
    }
}

pub fn normalize_model(model: &str) -> String {
    let m = model.trim();
    if m.is_empty() {
        DEFAULT_MODEL.to_string()
    } else {
        m.to_string()
    }
}

/// Résout un chemin relatif (ou inclus dans `root`) en bloquant toute sortie du workspace.
pub fn resolve_in_workspace(root: &Path, raw: &str) -> Result<PathBuf, String> {
    let canon_root = fs::canonicalize(root).map_err(|e| format!("Workspace invalide : {e}"))?;
    let trimmed = raw.trim();
    let candidate = if trimmed.is_empty() || trimmed == "." {
        return Ok(canon_root);
    } else {
        let p = Path::new(trimmed);
        if p.is_absolute() {
            p.to_path_buf()
        } else {
            canon_root.join(p)
        }
    };

    let mut normalized = PathBuf::new();
    for comp in candidate.components() {
        match comp {
            Component::Prefix(p) => normalized.push(p.as_os_str()),
            Component::RootDir => normalized.push(Component::RootDir.as_os_str()),
            Component::CurDir => {}
            Component::ParentDir => {
                if !normalized.pop() {
                    return Err(format!("Chemin hors workspace refusé : {raw}"));
                }
            }
            Component::Normal(c) => normalized.push(c),
        }
    }

    if !normalized.starts_with(&canon_root) {
        return Err(format!("Chemin hors workspace refusé : {raw}"));
    }
    Ok(normalized)
}

fn tool_schemas(read_only: bool) -> Vec<Value> {
    let mut tools = vec![
        json!({
            "type": "function",
            "function": {
                "name": "list_files",
                "description": "Liste les fichiers et dossiers du projet (ignore .git, node_modules, target, dist).",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Sous-dossier relatif (optionnel, défaut '.')" },
                        "max_depth": { "type": "integer", "description": "Profondeur max (optionnel, défaut 4)" }
                    }
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "read_file",
                "description": "Lit le contenu d'un fichier du projet (numéroté par ligne).",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Chemin relatif du fichier" },
                        "start_line": { "type": "integer", "description": "Ligne de début (1-based, optionnel)" },
                        "end_line": { "type": "integer", "description": "Ligne de fin (1-based, optionnel)" }
                    },
                    "required": ["path"]
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "grep_search",
                "description": "Recherche un motif texte dans les fichiers du projet.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "pattern": { "type": "string", "description": "Motif à rechercher" },
                        "path": { "type": "string", "description": "Sous-dossier ou fichier cible (optionnel, défaut '.')" }
                    },
                    "required": ["pattern"]
                }
            }
        }),
    ];

    if !read_only {
        tools.push(json!({
            "type": "function",
            "function": {
                "name": "write_file",
                "description": "Crée ou remplace entièrement un fichier du projet.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Chemin relatif du fichier" },
                        "content": { "type": "string", "description": "Contenu complet du fichier" }
                    },
                    "required": ["path", "content"]
                }
            }
        }));
        tools.push(json!({
            "type": "function",
            "function": {
                "name": "edit_file",
                "description": "Remplace une occurrence exacte dans un fichier existant.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Chemin relatif du fichier" },
                        "old_text": { "type": "string", "description": "Texte exact à remplacer" },
                        "new_text": { "type": "string", "description": "Nouveau texte" }
                    },
                    "required": ["path", "old_text", "new_text"]
                }
            }
        }));
        tools.push(json!({
            "type": "function",
            "function": {
                "name": "run_command",
                "description": "Exécute une commande shell dans le workspace (build, tests, git, etc.).",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "command": { "type": "string", "description": "Commande shell à exécuter" }
                    },
                    "required": ["command"]
                }
            }
        }));
    }

    tools
}

fn collect_files(
    root: &Path,
    dir: &Path,
    depth: usize,
    max_depth: usize,
    out: &mut Vec<String>,
) -> Result<(), String> {
    if depth > max_depth || out.len() >= 150 {
        return Ok(());
    }
    let mut entries: Vec<_> = fs::read_dir(dir)
        .map_err(|e| format!("Erreur lecture dossier {} : {e}", dir.display()))?
        .filter_map(|e| e.ok())
        .collect();
    entries.sort_by_key(|e| e.file_name());

    for entry in entries {
        if out.len() >= 150 {
            break;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if IGNORED_DIRS.contains(&name.as_str()) {
            continue;
        }
        let path = entry.path();
        let rel = path
            .strip_prefix(root)
            .unwrap_or(&path)
            .to_string_lossy()
            .to_string();
        if path.is_dir() {
            out.push(format!("{rel}/"));
            collect_files(root, &path, depth + 1, max_depth, out)?;
        } else {
            out.push(rel);
        }
    }
    Ok(())
}

fn tool_list_files(root: &Path, args: &Value) -> Result<String, String> {
    let rel = args["path"].as_str().unwrap_or(".");
    let max_depth = args["max_depth"].as_u64().unwrap_or(3).min(6) as usize;
    let canon_root = fs::canonicalize(root).map_err(|e| format!("Workspace invalide : {e}"))?;
    let target = resolve_in_workspace(&canon_root, rel)?;
    if !target.is_dir() {
        return Err(format!("Dossier introuvable : {rel}"));
    }
    let mut out = Vec::new();
    collect_files(&canon_root, &target, 0, max_depth, &mut out)?;
    if out.is_empty() {
        Ok("(dossier vide)".to_string())
    } else {
        Ok(out.join("\n"))
    }
}

fn tool_read_file(root: &Path, args: &Value) -> Result<String, String> {
    let rel = args["path"]
        .as_str()
        .ok_or_else(|| "Paramètre 'path' manquant.".to_string())?;
    let target = resolve_in_workspace(root, rel)?;
    let content = fs::read_to_string(&target)
        .map_err(|e| format!("Impossible de lire {rel} : {e}"))?;
    let lines: Vec<&str> = content.lines().collect();
    let total = lines.len();
    if total == 0 {
        return Ok("(fichier vide)".to_string());
    }
    let start = args["start_line"].as_u64().unwrap_or(1).max(1) as usize;
    let end = args["end_line"]
        .as_u64()
        .unwrap_or((start + 149) as u64)
        .min(total as u64) as usize;
    if start > total {
        return Ok(format!("(ligne de début {start} > {total} lignes)"));
    }
    let capped_end = end.min(start + 149).min(total);
    let mut out = Vec::with_capacity(capped_end - start + 3);
    out.push(format!("// {rel} (lignes {start}-{capped_end} sur {total})"));
    for idx in (start - 1)..capped_end {
        out.push(format!("{}: {}", idx + 1, truncate_output(lines[idx], 300)));
    }
    if capped_end < total {
        out.push(format!("// … suite disponible via start_line={}", capped_end + 1));
    }
    Ok(truncate_output(&out.join("\n"), 6000))
}

fn tool_grep_search(root: &Path, args: &Value) -> Result<String, String> {
    let pattern = args["pattern"]
        .as_str()
        .ok_or_else(|| "Paramètre 'pattern' manquant.".to_string())?;
    if pattern.trim().is_empty() {
        return Err("Motif 'pattern' vide.".to_string());
    }
    let rel = args["path"].as_str().unwrap_or(".");
    let target = resolve_in_workspace(root, rel)?;
    let mut cmd = Command::new("grep");
    cmd.args([
        "-rn",
        "-F",
        "--exclude-dir=.git",
        "--exclude-dir=node_modules",
        "--exclude-dir=target",
        "--exclude-dir=dist",
        "--exclude-dir=.next",
        pattern,
    ]);
    cmd.arg(&target);
    let out = cmd.output().map_err(|e| format!("Erreur grep : {e}"))?;
    let text = String::from_utf8_lossy(&out.stdout);
    let canon_root = fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    let prefix = format!("{}/", canon_root.display());
    let lines: Vec<String> = text
        .lines()
        .take(40)
        .map(|l| truncate_output(l.strip_prefix(&prefix).unwrap_or(l), 180))
        .collect();
    if lines.is_empty() {
        Ok("(aucun résultat)".to_string())
    } else {
        Ok(lines.join("\n"))
    }
}

fn tool_write_file(root: &Path, args: &Value) -> Result<String, String> {
    let rel = args["path"]
        .as_str()
        .ok_or_else(|| "Paramètre 'path' manquant.".to_string())?;
    let content = args["content"]
        .as_str()
        .ok_or_else(|| "Paramètre 'content' manquant.".to_string())?;
    let target = resolve_in_workspace(root, rel)?;
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Erreur création dossier : {e}"))?;
    }
    fs::write(&target, content).map_err(|e| format!("Erreur écriture {rel} : {e}"))?;
    Ok(format!("Écrit {rel} ({} octets)", content.len()))
}

fn tool_edit_file(root: &Path, args: &Value) -> Result<String, String> {
    let rel = args["path"]
        .as_str()
        .ok_or_else(|| "Paramètre 'path' manquant.".to_string())?;
    let old_text = args["old_text"]
        .as_str()
        .ok_or_else(|| "Paramètre 'old_text' manquant.".to_string())?;
    let new_text = args["new_text"]
        .as_str()
        .ok_or_else(|| "Paramètre 'new_text' manquant.".to_string())?;
    let target = resolve_in_workspace(root, rel)?;
    let current = fs::read_to_string(&target)
        .map_err(|e| format!("Impossible de lire {rel} : {e}"))?;
    if !current.contains(old_text) {
        return Err(format!("Texte cible introuvable dans {rel}."));
    }
    let updated = current.replacen(old_text, new_text, 1);
    fs::write(&target, &updated).map_err(|e| format!("Erreur écriture {rel} : {e}"))?;
    Ok(format!("Modifié {rel} avec succès."))
}

fn truncate_output(s: &str, max_bytes: usize) -> String {
    if s.len() <= max_bytes {
        return s.to_string();
    }
    let mut end = max_bytes;
    while end > 0 && !s.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}\n…(tronqué)", &s[..end])
}

fn tool_run_command(
    root: &Path,
    args: &Value,
    env: Option<&HashMap<String, String>>,
) -> Result<String, String> {
    let command = args["command"]
        .as_str()
        .ok_or_else(|| "Paramètre 'command' manquant.".to_string())?;
    if command.trim().is_empty() {
        return Err("Commande vide.".to_string());
    }
    let home = std::env::var("HOME").unwrap_or_default();
    let path = format!(
        "{home}/.local/bin:{home}/.nvm/current/bin:{home}/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:{}",
        std::env::var("PATH").unwrap_or_default()
    );
    let shell = if Path::new("/bin/zsh").exists() {
        "/bin/zsh"
    } else {
        "/bin/sh"
    };
    let mut cmd = Command::new(shell);
    cmd.args(["-lc", command]).current_dir(root).env("PATH", path);
    if let Some(extra) = env {
        cmd.envs(extra);
    }
    let out = cmd
        .output()
        .map_err(|e| format!("Erreur exécution commande : {e}"))?;
    let code = out.status.code().unwrap_or(-1);
    let stdout = truncate_output(&String::from_utf8_lossy(&out.stdout), 8000);
    let stderr = truncate_output(&String::from_utf8_lossy(&out.stderr), 4000);
    Ok(format!("exit_code: {code}\nstdout:\n{stdout}\nstderr:\n{stderr}"))
}

fn execute_tool(
    root: &Path,
    name: &str,
    args: &Value,
    read_only: bool,
    env: Option<&HashMap<String, String>>,
) -> Result<String, String> {
    match name {
        "list_files" => tool_list_files(root, args),
        "read_file" => tool_read_file(root, args),
        "grep_search" => tool_grep_search(root, args),
        "write_file" if !read_only => tool_write_file(root, args),
        "edit_file" if !read_only => tool_edit_file(root, args),
        "run_command" if !read_only => tool_run_command(root, args, env),
        "write_file" | "edit_file" | "run_command" => {
            Err(format!("Outil '{name}' interdit en mode lecture seule."))
        }
        _ => Err(format!("Outil inconnu : {name}")),
    }
}

pub fn chat_completion(
    endpoint: &str,
    model: &str,
    messages: &[Value],
    tools: Option<&[Value]>,
) -> Result<Value, String> {
    let mut body = json!({
        "model": model,
        "messages": messages,
        "temperature": 0.2
    });
    if let Some(t) = tools {
        body["tools"] = Value::Array(t.to_vec());
    }

    let payload = body.to_string();
    let out = Command::new("curl")
        .args([
            "-sS",
            "-X",
            "POST",
            endpoint,
            "-H",
            "Content-Type: application/json",
            "-d",
            &payload,
        ])
        .output()
        .map_err(|e| format!("Erreur curl vers agent local : {e}"))?;

    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(format!("Agent local inaccessible ({endpoint}) : {err}"));
    }

    let raw = String::from_utf8_lossy(&out.stdout).to_string();
    let val: Value = serde_json::from_str(&raw)
        .map_err(|e| format!("Réponse JSON agent local invalide : {e}"))?;
    if let Some(err_msg) = val["error"]["message"].as_str() {
        return Err(format!("Erreur agent local : {err_msg}"));
    }
    Ok(val)
}

fn parse_tool_args(raw: &Value) -> Value {
    if let Some(s) = raw.as_str() {
        serde_json::from_str(s).unwrap_or_else(|_| json!({}))
    } else if raw.is_object() {
        raw.clone()
    } else {
        json!({})
    }
}

fn compact_tool_history(messages: &mut [Value], max_total_bytes: usize) {
    let total: usize = messages.iter().map(|m| m.to_string().len()).sum();
    if total <= max_total_bytes {
        return;
    }
    let tool_indices: Vec<usize> = messages
        .iter()
        .enumerate()
        .filter_map(|(i, m)| (m["role"] == "tool").then_some(i))
        .collect();
    let keep_recent = tool_indices.len().saturating_sub(4);
    for idx in tool_indices.into_iter().take(keep_recent) {
        if let Some(content) = messages[idx]["content"].as_str() {
            if content.len() > 260 {
                messages[idx]["content"] = Value::String(truncate_output(content, 240));
            }
        }
    }
}

pub fn run_agent_loop<F, C>(
    url: &str,
    model: &str,
    cwd: &Path,
    prompt: &str,
    read_only: bool,
    env: Option<&HashMap<String, String>>,
    max_turns: usize,
    is_cancelled: C,
    on_event: F,
) -> Result<String, String>
where
    F: Fn(String),
    C: Fn() -> bool,
{
    let endpoint = normalize_endpoint(url);
    let mdl = normalize_model(model);
    let tools = tool_schemas(read_only);

    on_event(
        json!({
            "type": "system",
            "subtype": "init",
            "model": mdl,
            "cwd": cwd.display().to_string()
        })
        .to_string(),
    );

    let mode_desc = if read_only {
        "Tu es en mode lecture seule : explore de façon économique (list_files avec max_depth=2, grep_search, puis read_file ciblé sur les plages utiles) avant de répondre. N'invente aucun chemin ni script."
    } else {
        "Tu es un agent de développement autonome dans le workspace : explore de façon ciblée (list_files, grep_search, read_file par plages), applique tes modifications avec write_file/edit_file et vérifie avec run_command."
    };

    let mut messages = vec![
        json!({
            "role": "system",
            "content": format!("Workspace : {}\n{mode_desc}", cwd.display())
        }),
        json!({
            "role": "user",
            "content": prompt
        }),
    ];

    let mut use_tools = true;
    for turn in 0..max_turns {
        if is_cancelled() {
            on_event(
                json!({
                    "type": "result",
                    "is_error": true,
                    "num_turns": turn,
                    "result": "Session interrompue par l'utilisateur."
                })
                .to_string(),
            );
            return Err("Session interrompue.".to_string());
        }

        compact_tool_history(&mut messages, 48_000);
        let resp = match chat_completion(
            &endpoint,
            &mdl,
            &messages,
            if use_tools { Some(&tools) } else { None },
        ) {
            Ok(v) => v,
            Err(e) if use_tools && turn == 0 && (e.contains("tool") || e.contains("function")) => {
                // Fallback automatique si le serveur/modèle local ne supporte pas `tools`.
                use_tools = false;
                chat_completion(&endpoint, &mdl, &messages, None)?
            }
            Err(e) => return Err(e),
        };

        let msg = &resp["choices"][0]["message"];
        let text = msg["content"].as_str().unwrap_or("").trim().to_string();
        let tool_calls = msg["tool_calls"].as_array().cloned().unwrap_or_default();

        let mut assistant_parts = Vec::new();
        if !text.is_empty() {
            assistant_parts.push(json!({ "type": "text", "text": text }));
        }
        for tc in &tool_calls {
            let name = tc["function"]["name"].as_str().unwrap_or("unknown");
            let input = parse_tool_args(&tc["function"]["arguments"]);
            assistant_parts.push(json!({ "type": "tool_use", "name": name, "input": input }));
        }
        if !assistant_parts.is_empty() {
            on_event(
                json!({
                    "type": "assistant",
                    "message": { "content": assistant_parts }
                })
                .to_string(),
            );
        }

        if tool_calls.is_empty() {
            let final_text = if text.is_empty() {
                return Err("Réponse vide de l'agent local.".to_string());
            } else {
                text
            };
            on_event(
                json!({
                    "type": "result",
                    "is_error": false,
                    "num_turns": turn + 1,
                    "result": final_text
                })
                .to_string(),
            );
            return Ok(final_text);
        }

        messages.push(msg.clone());
        for tc in &tool_calls {
            let call_id = tc["id"].as_str().unwrap_or("call_0");
            let name = tc["function"]["name"].as_str().unwrap_or("");
            let args = parse_tool_args(&tc["function"]["arguments"]);
            let result = execute_tool(cwd, name, &args, read_only, env);
            let (tool_content, is_err) = match result {
                Ok(out) => (out, false),
                Err(err) => {
                    on_event(
                        json!({
                            "type": "user",
                            "message": {
                                "content": [{ "type": "tool_result", "is_error": true, "content": err }]
                            }
                        })
                        .to_string(),
                    );
                    (format!("Erreur : {err}"), true)
                }
            };
            let _ = is_err;
            messages.push(json!({
                "role": "tool",
                "tool_call_id": call_id,
                "content": tool_content
            }));
        }
    }

    let msg = format!("Limite de {max_turns} tours atteinte sans réponse finale.");
    on_event(
        json!({
            "type": "result",
            "is_error": true,
            "num_turns": max_turns,
            "result": msg
        })
        .to_string(),
    );
    Err(msg)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("pulsedeck_test_{name}_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn blocks_path_traversal() {
        let root = temp_dir("traversal");
        assert!(resolve_in_workspace(&root, "../etc/passwd").is_err());
        assert!(resolve_in_workspace(&root, "src/../../outside.txt").is_err());
        assert!(resolve_in_workspace(&root, "src/lib/test.ts").is_ok());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn write_read_edit_and_grep_work() {
        let root = temp_dir("tools");
        assert!(tool_write_file(&root, &json!({"path": "src/a.txt", "content": "hello\nworld"})).is_ok());
        let read = tool_read_file(&root, &json!({"path": "src/a.txt"})).unwrap();
        assert!(read.contains("1: hello"));
        assert!(tool_edit_file(&root, &json!({"path": "src/a.txt", "old_text": "world", "new_text": "pulse"})).is_ok());
        let grep = tool_grep_search(&root, &json!({"pattern": "pulse"})).unwrap();
        assert!(grep.contains("src/a.txt:2:pulse"));
        let files = tool_list_files(&root, &json!({})).unwrap();
        assert!(files.contains("src/a.txt"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn read_only_blocks_write_tools() {
        let root = temp_dir("ro");
        let res = execute_tool(&root, "write_file", &json!({"path": "a.txt", "content": "x"}), true, None);
        assert!(res.is_err());
        let _ = fs::remove_dir_all(&root);
    }
}
