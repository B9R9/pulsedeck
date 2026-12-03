use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Emitter, Manager, Monitor, PhysicalPosition, PhysicalSize, Position, Size,
    WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

#[derive(Serialize, Clone)]
pub struct WorkArea {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MonitorInfo {
    pub index: usize,
    pub name: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f64,
    pub is_primary: bool,
    pub work_area: WorkArea,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct OpenWindowInfo {
    pub label: String,
    pub title: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub monitor_index: usize,
    pub is_maximized: bool,
}

#[derive(Deserialize)]
pub struct WindowBounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

fn same_monitor(a: &Monitor, b: &Monitor) -> bool {
    a.position().x == b.position().x
        && a.position().y == b.position().y
        && a.size().width == b.size().width
        && a.size().height == b.size().height
}

fn find_monitor_index(monitors: &[Monitor], x: i32, y: i32, w: u32, h: u32) -> usize {
    if monitors.is_empty() {
        return 0;
    }
    let cx = x + (w as i32) / 2;
    let cy = y + (h as i32) / 2;
    for (i, m) in monitors.iter().enumerate() {
        let p = m.position();
        let s = m.size();
        if cx >= p.x && cx < p.x + s.width as i32 && cy >= p.y && cy < p.y + s.height as i32 {
            return i;
        }
    }
    // Fallback : écran avec le plus grand chevauchement
    let mut best_idx = 0;
    let mut best_area: i64 = -1;
    let x2 = x as i64 + w as i64;
    let y2 = y as i64 + h as i64;
    for (i, m) in monitors.iter().enumerate() {
        let mx1 = m.position().x as i64;
        let my1 = m.position().y as i64;
        let mx2 = mx1 + m.size().width as i64;
        let my2 = my1 + m.size().height as i64;
        let ox = (x2.min(mx2) - (x as i64).max(mx1)).max(0);
        let oy = (y2.min(my2) - (y as i64).max(my1)).max(0);
        let area = ox * oy;
        if area > best_area {
            best_area = area;
            best_idx = i;
        }
    }
    best_idx
}

fn place_window_on_monitor(w: &WebviewWindow, m: &Monitor, maximize: bool) {
    let wa = m.work_area();
    if maximize {
        let pos_x = wa.position.x + 20;
        let pos_y = wa.position.y + 20;
        let _ = w.set_position(Position::Physical(PhysicalPosition::new(pos_x, pos_y)));
        let _ = w.set_size(Size::Physical(PhysicalSize::new(
            wa.size.width.saturating_sub(40).max(600),
            wa.size.height.saturating_sub(40).max(400),
        )));
        let _ = w.maximize();
    } else {
        let _ = w.unmaximize();
        let target_w = ((wa.size.width as f64) * 0.84).round() as u32;
        let target_h = ((wa.size.height as f64) * 0.84).round() as u32;
        let target_w = target_w.max(640).min(wa.size.width);
        let target_h = target_h.max(460).min(wa.size.height);
        let target_x = wa.position.x + ((wa.size.width.saturating_sub(target_w)) / 2) as i32;
        let target_y = wa.position.y + ((wa.size.height.saturating_sub(target_h)) / 2) as i32;
        let _ = w.set_position(Position::Physical(PhysicalPosition::new(target_x, target_y)));
        let _ = w.set_size(Size::Physical(PhysicalSize::new(target_w, target_h)));
    }
}

#[tauri::command]
pub fn list_monitors(app: AppHandle) -> Result<Vec<MonitorInfo>, String> {
    let monitors = app.available_monitors().map_err(|e| e.to_string())?;
    let primary = app.primary_monitor().ok().flatten();
    Ok(monitors
        .into_iter()
        .enumerate()
        .map(|(index, m)| {
            let p = m.position();
            let s = m.size();
            let wa = m.work_area();
            let is_primary = primary.as_ref().map_or(index == 0, |pm| same_monitor(pm, &m));
            let name = m
                .name()
                .cloned()
                .unwrap_or_else(|| format!("Écran {}", index + 1));
            MonitorInfo {
                index,
                name,
                x: p.x,
                y: p.y,
                width: s.width,
                height: s.height,
                scale_factor: m.scale_factor(),
                is_primary,
                work_area: WorkArea {
                    x: wa.position.x,
                    y: wa.position.y,
                    width: wa.size.width,
                    height: wa.size.height,
                },
            }
        })
        .collect())
}

#[tauri::command]
pub fn list_open_windows(app: AppHandle) -> Result<Vec<OpenWindowInfo>, String> {
    let monitors = app.available_monitors().unwrap_or_default();
    let mut out = Vec::new();
    for (label, w) in app.webview_windows() {
        let pos = w.outer_position().unwrap_or(PhysicalPosition::new(0, 0));
        let size = w.outer_size().unwrap_or(PhysicalSize::new(0, 0));
        let monitor_index = find_monitor_index(&monitors, pos.x, pos.y, size.width, size.height);
        let title = w.title().unwrap_or_else(|_| label.clone());
        let is_maximized = w.is_maximized().unwrap_or(false);
        out.push(OpenWindowInfo {
            label,
            title,
            x: pos.x,
            y: pos.y,
            width: size.width,
            height: size.height,
            monitor_index,
            is_maximized,
        });
    }
    out.sort_by(|a, b| a.label.cmp(&b.label));
    Ok(out)
}

#[tauri::command]
pub fn open_panel_window(
    app: AppHandle,
    label: String,
    hash: String,
    title: String,
    monitor_index: Option<usize>,
    maximize: Option<bool>,
    bounds: Option<WindowBounds>,
) -> Result<(), String> {
    if label == "main" {
        return Err("Impossible de recréer la fenêtre principale".into());
    }
    let monitors = app.available_monitors().unwrap_or_default();
    let max_flag = maximize.unwrap_or(false);

    if let Some(w) = app.get_webview_window(&label) {
        if let Some(idx) = monitor_index {
            if let Some(m) = monitors.get(idx) {
                place_window_on_monitor(&w, m, max_flag);
            }
        }
        let _ = w.show();
        let res = w.set_focus().map_err(|e| e.to_string());
        let _ = app.emit("windows-changed", ());
        return res;
    }

    let url = format!("index.html{hash}");
    let w = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App(url.into()))
        .title(&title)
        .inner_size(1040.0, 760.0)
        .min_inner_size(480.0, 360.0)
        .build()
        .map_err(|e| e.to_string())?;

    if let Some(b) = bounds {
        let _ = w.set_position(Position::Physical(PhysicalPosition::new(b.x, b.y)));
        let _ = w.set_size(Size::Physical(PhysicalSize::new(
            b.width.max(480),
            b.height.max(360),
        )));
        if max_flag {
            let _ = w.maximize();
        }
    } else if let Some(idx) = monitor_index {
        if let Some(m) = monitors.get(idx) {
            place_window_on_monitor(&w, m, max_flag);
        }
    } else if monitors.len() > 1 {
        // Par défaut en multi-écran, place la fenêtre détachée sur un autre écran que `main`.
        let main_idx = app
            .get_webview_window("main")
            .and_then(|mw| {
                let p = mw.outer_position().ok()?;
                let s = mw.outer_size().ok()?;
                Some(find_monitor_index(&monitors, p.x, p.y, s.width, s.height))
            })
            .unwrap_or(0);
        let target_idx = monitors
            .iter()
            .enumerate()
            .find(|(i, _)| *i != main_idx)
            .map(|(i, _)| i)
            .unwrap_or(0);
        if let Some(m) = monitors.get(target_idx) {
            place_window_on_monitor(&w, m, max_flag);
        }
    }

    let _ = app.emit("windows-changed", ());
    Ok(())
}

#[tauri::command]
pub fn move_window_to_monitor(
    app: AppHandle,
    label: String,
    monitor_index: usize,
    maximize: Option<bool>,
) -> Result<(), String> {
    let monitors = app.available_monitors().map_err(|e| e.to_string())?;
    let m = monitors
        .get(monitor_index)
        .ok_or_else(|| format!("Écran {monitor_index} introuvable"))?;
    let w = app
        .get_webview_window(&label)
        .ok_or_else(|| format!("Fenêtre {label} introuvable"))?;
    place_window_on_monitor(&w, m, maximize.unwrap_or(false));
    let _ = w.show();
    let _ = w.set_focus();
    let _ = app.emit("windows-changed", ());
    Ok(())
}

#[tauri::command]
pub fn close_panel_window(app: AppHandle, label: String) -> Result<(), String> {
    if label == "main" {
        return Err("Impossible de fermer la fenêtre principale via close_panel_window".into());
    }
    if let Some(w) = app.get_webview_window(&label) {
        w.close().map_err(|e| e.to_string())?;
    }
    let _ = app.emit("windows-changed", ());
    Ok(())
}

#[tauri::command]
pub fn recall_all_windows(app: AppHandle) -> Result<(), String> {
    for (label, w) in app.webview_windows() {
        if label != "main" {
            let _ = w.close();
        }
    }
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.show();
        let _ = main.set_focus();
    }
    let _ = app.emit("windows-changed", ());
    Ok(())
}
