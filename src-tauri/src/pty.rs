//! Terminaux intégrés : un pseudo-terminal par session, affiché par xterm.js dans PulseDeck.

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::{Arc, Mutex, OnceLock};
use tauri::{AppHandle, Emitter};

/// Taille du tampon de relecture (réouverture de la vue, nouvelle fenêtre).
const KEEP: usize = 256 * 1024;

struct Pty {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    buf: Arc<Mutex<Vec<u8>>>,
}

fn ptys() -> &'static Mutex<HashMap<String, Pty>> {
    static M: OnceLock<Mutex<HashMap<String, Pty>>> = OnceLock::new();
    M.get_or_init(Default::default)
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PtyData {
    session_id: String,
    data: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PtyExit {
    session_id: String,
}

/// Lance `cmd` dans un shell de connexion interactif (même environnement que Terminal.app).
pub fn spawn(app: &AppHandle, session_id: &str, cwd: &str, cmd: &str) -> Result<(), String> {
    let pair = native_pty_system()
        .openpty(PtySize { rows: 30, cols: 110, pixel_width: 0, pixel_height: 0 })
        .map_err(|e| e.to_string())?;
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let mut c = CommandBuilder::new(shell);
    c.args(["-l", "-i", "-c", cmd]);
    c.cwd(cwd);
    c.env("TERM", "xterm-256color");
    c.env("COLORTERM", "truecolor");
    let mut child = pair.slave.spawn_command(c).map_err(|e| e.to_string())?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    let buf = Arc::new(Mutex::new(Vec::new()));
    ptys().lock().unwrap().insert(
        session_id.to_string(),
        Pty { master: pair.master, writer, killer: child.clone_killer(), buf: buf.clone() },
    );

    let (app2, sid) = (app.clone(), session_id.to_string());
    std::thread::spawn(move || {
        let mut chunk = [0u8; 8192];
        while let Ok(n) = reader.read(&mut chunk) {
            if n == 0 {
                break;
            }
            {
                let mut b = buf.lock().unwrap();
                b.extend_from_slice(&chunk[..n]);
                if b.len() > KEEP {
                    let cut = b.len() - KEEP;
                    b.drain(..cut);
                }
            }
            let _ = app2.emit("pty-data", PtyData { session_id: sid.clone(), data: B64.encode(&chunk[..n]) });
        }
        let _ = child.wait();
        let _ = app2.emit("pty-exit", PtyExit { session_id: sid });
    });
    let _ = app.emit("pty-opened", ());
    Ok(())
}

#[tauri::command]
pub fn pty_list() -> Vec<String> {
    ptys().lock().unwrap().keys().cloned().collect()
}

/// Sortie déjà produite (base64), pour rejouer l'écran à l'ouverture de la vue.
#[tauri::command]
pub fn pty_read(session_id: String) -> String {
    ptys()
        .lock()
        .unwrap()
        .get(&session_id)
        .map(|p| B64.encode(&*p.buf.lock().unwrap()))
        .unwrap_or_default()
}

#[tauri::command]
pub fn pty_write(session_id: String, data: String) -> Result<(), String> {
    let mut m = ptys().lock().unwrap();
    let p = m.get_mut(&session_id).ok_or("Terminal introuvable")?;
    p.writer.write_all(data.as_bytes()).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_resize(session_id: String, cols: u16, rows: u16) -> Result<(), String> {
    let m = ptys().lock().unwrap();
    let p = m.get(&session_id).ok_or("Terminal introuvable")?;
    p.master
        .resize(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 })
        .map_err(|e| e.to_string())
}

/// Tue le processus s'il tourne encore, puis oublie le terminal.
#[tauri::command]
pub fn pty_close(session_id: String) {
    if let Some(mut p) = ptys().lock().unwrap().remove(&session_id) {
        let _ = p.killer.kill();
    }
}
