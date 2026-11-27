//! Choix d'un dossier de projet dans le Finder et détection de ce qu'il contient.

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

fn pick_native(prompt: String, start: Option<String>, folder: bool) -> Result<Option<String>, String> {
    if cfg!(target_os = "macos") {
        let esc = |s: &str| s.replace('\\', "\\\\").replace('"', "\\\"");
        let kind = if folder { "folder" } else { "file" };
        let mut script = format!("choose {kind} with prompt \"{}\"", esc(&prompt));
        if let Some(s) = start {
            let expanded = crate::expand_home(&s);
            let p = Path::new(&expanded);
            let dir = if p.is_dir() {
                Some(p.to_path_buf())
            } else {
                p.parent().filter(|d| d.is_dir()).map(|d| d.to_path_buf())
            };
            if let Some(d) = dir {
                script.push_str(&format!(" default location POSIX file \"{}\"", esc(&d.to_string_lossy())));
            }
        }
        let out = Command::new("osascript")
            .arg("-e")
            .arg(format!("POSIX path of ({script})"))
            .output()
            .map_err(|e| format!("osascript indisponible : {e}"))?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr);
            if err.contains("-128") || err.to_lowercase().contains("cancel") {
                return Ok(None);
            }
            return Err(format!("Sélecteur : {err}"));
        }
        let p = String::from_utf8_lossy(&out.stdout).trim().trim_end_matches('/').to_string();
        Ok(if p.is_empty() { None } else { Some(p) })
    } else {
        let mut args = vec!["--file-selection", "--title", &prompt];
        if folder {
            args.push("--directory");
        }
        let out = Command::new("zenity")
            .args(args)
            .output()
            .map_err(|_| "Le sélecteur n'est disponible que sur macOS (ou avec zenity).".to_string())?;
        let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
        Ok(if out.status.success() && !p.is_empty() { Some(p) } else { None })
    }
}

/// Ouvre le sélecteur de dossier natif (Finder). `None` si l'utilisateur annule.
#[tauri::command]
pub async fn pick_folder(prompt: String, start: Option<String>) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || pick_native(prompt, start, true))
        .await
        .map_err(|e| e.to_string())?
}

/// Ouvre le sélecteur de fichier natif (Finder). `None` si l'utilisateur annule.
#[tauri::command]
pub async fn pick_file(prompt: String, start: Option<String>) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || pick_native(prompt, start, false))
        .await
        .map_err(|e| e.to_string())?
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInfo {
    pub path: String,
    pub name: String,
    pub prefix: String,
    pub is_git: bool,
    pub branch: Option<String>,
    pub remote: Option<String>,
    pub stack: Vec<String>,
    pub description: String,
    pub has_claude_md: bool,
    pub has_runs_dir: bool,
    /// Workflows /wf-* trouvés dans le projet (.claude) ou dans ~/.claude.
    pub workflows: Vec<String>,
}

pub fn make_prefix(name: &str) -> String {
    let words: Vec<&str> = name.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect();
    let p: String = if words.len() >= 2 {
        words.iter().take(3).filter_map(|w| w.chars().next()).collect()
    } else {
        words.first().map(|w| w.chars().take(3).collect()).unwrap_or_default()
    };
    let p = p.to_uppercase();
    if p.is_empty() { "PD".into() } else { p }
}

fn read(p: &Path) -> Option<String> {
    fs::read_to_string(p).ok()
}

fn wf_names(dir: &Path, out: &mut Vec<String>) {
    if let Ok(rd) = fs::read_dir(dir) {
        for e in rd.flatten() {
            let n = e.file_name().to_string_lossy().into_owned();
            let n = n.trim_end_matches(".md").to_string();
            if n.starts_with("wf-") && !out.contains(&n) {
                out.push(n);
            }
        }
    }
}

pub fn detect(root: &Path) -> ProjectInfo {
    let mut info = ProjectInfo { path: root.to_string_lossy().into_owned(), ..Default::default() };
    info.name = root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "projet".into());
    info.prefix = make_prefix(&info.name);

    // Git (lecture directe de .git, sans lancer git).
    let git = root.join(".git");
    info.is_git = git.exists();
    if git.is_dir() {
        if let Some(head) = read(&git.join("HEAD")) {
            info.branch = head.trim().strip_prefix("ref: refs/heads/").map(|b| b.to_string());
        }
        if let Some(cfg) = read(&git.join("config")) {
            info.remote = cfg
                .lines()
                .find_map(|l| l.trim().strip_prefix("url = ").map(|u| u.trim().to_string()));
        }
    }

    // Pile technique.
    let has = |f: &str| root.join(f).exists();
    let mut stack: Vec<String> = Vec::new();
    let mut push = |s: &str| {
        if !stack.iter().any(|x| x == s) {
            stack.push(s.to_string());
        }
    };
    let mut desc = String::new();
    if let Some(pj) = read(&root.join("package.json")) {
        push("Node");
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&pj) {
            if let Some(d) = v.get("description").and_then(|d| d.as_str()) {
                desc = d.to_string();
            }
            let mut deps = String::new();
            for k in ["dependencies", "devDependencies"] {
                if let Some(o) = v.get(k).and_then(|o| o.as_object()) {
                    for key in o.keys() {
                        deps.push_str(key);
                        deps.push(' ');
                    }
                }
            }
            for (needle, label) in [
                ("next", "Next.js"), ("react", "React"), ("vue", "Vue"), ("svelte", "Svelte"), ("astro", "Astro"),
                ("vite", "Vite"), ("express", "Express"), ("@nestjs/core", "NestJS"), ("electron", "Electron"),
                ("@tauri-apps/api", "Tauri"), ("tailwindcss", "Tailwind"), ("prisma", "Prisma"), ("@supabase/supabase-js", "Supabase"),
                ("phaser", "Phaser"), ("three", "Three.js"), ("expo", "Expo"),
            ] {
                if deps.split(' ').any(|d| d == needle) {
                    push(label);
                }
            }
        }
    }
    if has("tsconfig.json") { push("TypeScript"); }
    if has("Cargo.toml") || has("src-tauri/Cargo.toml") { push("Rust"); }
    if has("src-tauri") { push("Tauri"); }
    if has("pyproject.toml") || has("requirements.txt") || has("setup.py") { push("Python"); }
    if has("go.mod") { push("Go"); }
    if has("Gemfile") { push("Ruby"); }
    if has("pom.xml") || has("build.gradle") || has("build.gradle.kts") { push("Java/Kotlin"); }
    if has("Package.swift") { push("Swift"); }
    if has("composer.json") { push("PHP"); }
    if has("pubspec.yaml") { push("Flutter"); }
    if has("project.godot") { push("Godot"); }
    if has("ProjectSettings") && has("Assets") { push("Unity"); }
    if has("Dockerfile") || has("docker-compose.yml") { push("Docker"); }
    if let Ok(rd) = fs::read_dir(root) {
        for e in rd.flatten() {
            let n = e.file_name().to_string_lossy().into_owned();
            if n.ends_with(".xcodeproj") { push("Xcode"); }
            if n.ends_with(".csproj") || n.ends_with(".sln") { push(".NET"); }
        }
    }
    info.stack = stack;

    // Description : README, sinon package.json.
    if let Some(r) = read(&root.join("README.md")).or_else(|| read(&root.join("readme.md"))) {
        let para: Vec<&str> = r
            .lines()
            .map(|l| l.trim())
            .skip_while(|l| l.is_empty() || l.starts_with('#') || l.starts_with("![") || l.starts_with("[!") || l.starts_with('<'))
            .take_while(|l| !l.is_empty())
            .collect();
        let p = para.join(" ");
        if !p.is_empty() {
            desc = p;
        }
    }
    if desc.chars().count() > 300 {
        desc = desc.chars().take(297).collect::<String>() + "…";
    }
    info.description = desc;

    info.has_claude_md = has("CLAUDE.md") || has(".claude/CLAUDE.md");
    info.has_runs_dir = has("docs/runs");

    // Workflows : dans le projet puis dans le dossier de l'utilisateur.
    let mut wfs = Vec::new();
    wf_names(&root.join(".claude/skills"), &mut wfs);
    wf_names(&root.join(".claude/agents"), &mut wfs);
    let home = PathBuf::from(std::env::var("HOME").unwrap_or_default());
    wf_names(&home.join(".claude/skills"), &mut wfs);
    wfs.sort();
    info.workflows = wfs;
    info
}

#[tauri::command]
pub fn detect_project(path: String) -> Result<ProjectInfo, String> {
    let root = PathBuf::from(crate::expand_home(&path));
    if !root.is_dir() {
        return Err(format!("Ce n'est pas un dossier : {}", root.display()));
    }
    Ok(detect(&root))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prefixes() {
        assert_eq!(make_prefix("afterlife"), "AFT");
        assert_eq!(make_prefix("my-cool-app"), "MCA");
        assert_eq!(make_prefix("Talle Digital"), "TD");
        assert_eq!(make_prefix("---"), "PD");
    }

    #[test]
    fn detects_stack_git_and_readme() {
        let d = std::env::temp_dir().join(format!("pulsedeck-detect-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(d.join(".git")).unwrap();
        fs::create_dir_all(d.join("docs/runs")).unwrap();
        fs::write(d.join(".git/HEAD"), "ref: refs/heads/develop\n").unwrap();
        fs::write(d.join(".git/config"), "[remote \"origin\"]\n\turl = git@github.com:x/y.git\n").unwrap();
        fs::write(d.join("package.json"), r#"{"dependencies":{"next":"1","react":"1"},"devDependencies":{"typescript":"5"}}"#).unwrap();
        fs::write(d.join("tsconfig.json"), "{}").unwrap();
        fs::write(d.join("README.md"), "# Titre\n\nUn jeu de rôle\nen ligne.\n\nSuite").unwrap();
        let i = detect(&d);
        assert!(i.is_git && i.branch.as_deref() == Some("develop"));
        assert_eq!(i.remote.as_deref(), Some("git@github.com:x/y.git"));
        assert!(i.stack.contains(&"Next.js".to_string()) && i.stack.contains(&"TypeScript".to_string()));
        assert_eq!(i.description, "Un jeu de rôle en ligne.");
        assert!(i.has_runs_dir);
    }
}
