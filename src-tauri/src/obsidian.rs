//! Liaison avec Obsidian.
//!
//! Obsidian n'ouvre par lien `obsidian://` que les vaults qu'il connaît (listés dans son fichier
//! `obsidian.json`). Un dossier créé par PulseDeck n'y figure pas tant qu'on ne l'a pas ouvert une fois
//! à la main (« Ouvrir un dossier comme vault ») : c'est la cause la plus probable d'un lien qui
//! « ne fonctionne pas ». On enregistre donc le vault nous-mêmes, puis on ouvre par identifiant.

use serde::Serialize;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

fn home() -> PathBuf {
    PathBuf::from(std::env::var("HOME").unwrap_or_else(|_| ".".into()))
}

/// Fichier de configuration d'Obsidian (liste des vaults).
pub fn config_path() -> PathBuf {
    if cfg!(target_os = "macos") {
        home().join("Library/Application Support/obsidian/obsidian.json")
    } else {
        home().join(".config/obsidian/obsidian.json")
    }
}

fn installed() -> bool {
    if cfg!(target_os = "macos") {
        Path::new("/Applications/Obsidian.app").exists() || home().join("Applications/Obsidian.app").exists()
    } else {
        config_path().parent().map(|p| p.exists()).unwrap_or(false)
    }
}

fn running() -> bool {
    Command::new("pgrep")
        .args(["-xi", "obsidian"])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

fn same_path(a: &str, b: &Path) -> bool {
    let norm = |p: &str| p.trim_end_matches('/').to_string();
    let a = fs::canonicalize(a).map(|p| p.to_string_lossy().into_owned()).unwrap_or_else(|_| norm(a));
    let b = fs::canonicalize(b).map(|p| p.to_string_lossy().into_owned()).unwrap_or_else(|_| norm(&b.to_string_lossy()));
    norm(&a) == norm(&b)
}

/// Identifiant Obsidian du vault, s'il est déjà enregistré.
pub fn find_vault_id(cfg: &Path, root: &Path) -> Option<String> {
    let v: Value = serde_json::from_str(&fs::read_to_string(cfg).ok()?).ok()?;
    v.get("vaults")?
        .as_object()?
        .iter()
        .find(|(_, e)| e.get("path").and_then(|p| p.as_str()).map(|p| same_path(p, root)).unwrap_or(false))
        .map(|(id, _)| id.clone())
}

/// Ajoute le vault à la configuration d'Obsidian. Retourne son identifiant.
pub fn register_vault(cfg: &Path, root: &Path) -> Result<String, String> {
    if let Some(id) = find_vault_id(cfg, root) {
        return Ok(id);
    }
    let mut v: Value = match fs::read_to_string(cfg) {
        Ok(t) if !t.trim().is_empty() => serde_json::from_str(&t).map_err(|e| format!("obsidian.json illisible : {e}"))?,
        _ => json!({}),
    };
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    // Identifiant de 16 caractères hexadécimaux, comme ceux qu'Obsidian génère.
    let mut h = std::collections::hash_map::DefaultHasher::new();
    std::hash::Hash::hash(&(root.to_string_lossy().into_owned(), ts), &mut h);
    let id = format!("{:016x}", std::hash::Hasher::finish(&h));
    let obj = v.as_object_mut().ok_or("obsidian.json inattendu")?;
    let vaults = obj.entry("vaults").or_insert_with(|| json!({}));
    vaults
        .as_object_mut()
        .ok_or("obsidian.json : « vaults » inattendu")?
        .insert(id.clone(), json!({ "path": root.to_string_lossy(), "ts": ts }));
    if let Some(parent) = cfg.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    // Sauvegarde puis écriture atomique : on ne casse jamais la config existante.
    if cfg.exists() {
        let _ = fs::copy(cfg, cfg.with_extension("json.pulsedeck-backup"));
    }
    let tmp = cfg.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_string(&v).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    fs::rename(&tmp, cfg).map_err(|e| e.to_string())?;
    Ok(id)
}

fn enc(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ObsidianStatus {
    vault: String,
    vault_exists: bool,
    note_count: usize,
    installed: bool,
    running: bool,
    registered: bool,
    config_path: String,
}

fn count_md(dir: &Path) -> usize {
    let mut n = 0;
    if let Ok(rd) = fs::read_dir(dir) {
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') {
                continue;
            }
            let p = e.path();
            if p.is_dir() {
                n += count_md(&p);
            } else if name.ends_with(".md") {
                n += 1;
            }
        }
    }
    n
}

/// Diagnostic : où est le vault, Obsidian le connaît-il, est-il installé / ouvert ?
#[tauri::command]
pub fn vault_status() -> ObsidianStatus {
    let root = crate::vault_root();
    let cfg = config_path();
    ObsidianStatus {
        vault: root.to_string_lossy().into_owned(),
        vault_exists: root.is_dir(),
        note_count: count_md(&root),
        installed: installed(),
        running: running(),
        registered: find_vault_id(&cfg, &root).is_some(),
        config_path: cfg.to_string_lossy().into_owned(),
    }
}

/// Ouvre le vault (ou une note, chemin relatif au vault) dans Obsidian. Retourne un message à afficher.
#[tauri::command]
pub fn open_in_obsidian(path: Option<String>) -> Result<String, String> {
    let root = crate::vault_root();
    if !root.is_dir() {
        return Err(format!("Le vault n'existe pas : {}", root.display()));
    }
    if !installed() {
        return Err("Obsidian ne semble pas installé (cherché dans /Applications). Télécharge-le sur obsidian.md.".into());
    }
    let cfg = config_path();
    let was_registered = find_vault_id(&cfg, &root).is_some();
    // Obsidian ne relit pas obsidian.json en cours de route et le réécrit en quittant : si le vault
    // est nouveau, on ferme Obsidian proprement AVANT d'écrire, puis on le rouvre sur le vault.
    let mut restarted = false;
    if !was_registered && running() {
        if cfg!(target_os = "macos") {
            let _ = Command::new("osascript").args(["-e", "tell application \"Obsidian\" to quit"]).output();
        }
        for _ in 0..40 {
            if !running() { break; }
            std::thread::sleep(std::time::Duration::from_millis(250));
        }
        if running() {
            return Err("Obsidian est ouvert et ne se ferme pas : quitte-le (⌘Q) puis clique à nouveau.".into());
        }
        restarted = true;
    }
    let id = register_vault(&cfg, &root)?;
    let mut url = format!("obsidian://open?vault={}", id);
    if let Some(p) = path {
        crate::resolve(&p)?; // refuse toute sortie du vault
        let rel = p.trim_end_matches(".md");
        url.push_str(&format!("&file={}", enc(rel)));
    }
    if restarted {
        std::thread::sleep(std::time::Duration::from_millis(500));
    }
    open_url(&url)?;
    Ok(match (was_registered, restarted) {
        (true, _) => "Ouverture dans Obsidian…".into(),
        (false, false) => "Vault ajouté à Obsidian, ouverture…".into(),
        (false, true) => "Vault ajouté : Obsidian a été redémarré pour le prendre en compte.".into(),
    })
}

fn open_url(url: &str) -> Result<(), String> {
    let cmd = if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    Command::new(cmd).arg(url).spawn().map(|_| ()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("pulsedeck-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn registers_vault_and_keeps_existing_entries() {
        let d = tmp("obs");
        let cfg = d.join("obsidian.json");
        fs::write(&cfg, r#"{"vaults":{"abc":{"path":"/autre","ts":1,"open":true}},"cli":true}"#).unwrap();
        let vault = d.join("PulseDeck");
        fs::create_dir_all(&vault).unwrap();
        assert!(find_vault_id(&cfg, &vault).is_none());
        let id = register_vault(&cfg, &vault).unwrap();
        assert_eq!(id.len(), 16);
        assert_eq!(find_vault_id(&cfg, &vault), Some(id.clone()));
        // idempotent
        assert_eq!(register_vault(&cfg, &vault).unwrap(), id);
        let v: Value = serde_json::from_str(&fs::read_to_string(&cfg).unwrap()).unwrap();
        assert_eq!(v["vaults"]["abc"]["path"], "/autre");
        assert_eq!(v["cli"], true);
        assert_eq!(v["vaults"].as_object().unwrap().len(), 2);
    }

    #[test]
    fn registers_when_config_missing() {
        let d = tmp("obs2");
        let cfg = d.join("sub/obsidian.json");
        let vault = d.join("V");
        fs::create_dir_all(&vault).unwrap();
        let id = register_vault(&cfg, &vault).unwrap();
        assert_eq!(find_vault_id(&cfg, &vault), Some(id));
    }

    #[test]
    fn encodes_paths() {
        assert_eq!(enc("projects/afterlife/features/AFT-1"), "projects%2Fafterlife%2Ffeatures%2FAFT-1");
        assert_eq!(enc("é b"), "%C3%A9%20b");
    }
}
