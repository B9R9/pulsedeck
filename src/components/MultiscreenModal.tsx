import { useState } from "react";
import { api, type MonitorInfo } from "../lib/api";
import {
  PANELS,
  applyMultiscreenPreset,
  attachPanel,
  detachPanel,
  getPresetsForMonitorCount,
  loadSavedLayout,
  restoreSavedLayout,
  saveLayoutToStorage,
  useMultiscreen,
  type PanelId,
} from "../lib/multiscreen";

function normalizeMonitors(monitors: MonitorInfo[]) {
  const rects = (useLogical: boolean) =>
    monitors.map((m) => {
      const sf = useLogical ? m.scaleFactor || 1 : 1;
      return {
        m,
        x: m.x / sf,
        y: m.y / sf,
        w: m.width / sf,
        h: m.height / sf,
      };
    });

  const hasOverlap = (list: { x: number; y: number; w: number; h: number }[]) => {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        const overlapX = a.x < b.x + b.w - 2 && a.x + a.w > b.x + 2;
        const overlapY = a.y < b.y + b.h - 2 && a.y + a.h > b.y + 2;
        if (overlapX && overlapY) return true;
      }
    }
    return false;
  };

  const logical = rects(true);
  if (!hasOverlap(logical)) return logical;

  const raw = rects(false);
  if (!hasOverlap(raw)) return raw;

  const sorted = [...logical].sort((a, b) => a.x - b.x || a.m.index - b.m.index);
  let cursorX = 0;
  const gap = 80;
  return sorted.map((item) => {
    const placed = { ...item, x: cursorX, y: 0 };
    cursorX += item.w + gap;
    return placed;
  });
}

function MonitorMap({
  monitors,
  windows,
  selectedMonitor,
  onSelectMonitor,
}: {
  monitors: MonitorInfo[];
  windows: { label: string; title: string; monitorIndex: number }[];
  selectedMonitor: number;
  onSelectMonitor: (idx: number) => void;
}) {
  if (!monitors.length) {
    return <div className="faint">Détection des écrans…</div>;
  }

  const placed = normalizeMonitors(monitors);
  const minX = Math.min(...placed.map((p) => p.x));
  const minY = Math.min(...placed.map((p) => p.y));
  const maxX = Math.max(...placed.map((p) => p.x + p.w));
  const maxY = Math.max(...placed.map((p) => p.y + p.h));
  const totalW = Math.max(1, maxX - minX);
  const totalH = Math.max(1, maxY - minY);
  const maxCanvasWidth = Math.max(320, Math.round((220 * totalW) / totalH));

  const labelFor = (winLabel: string) => {
    if (winLabel === "main") return "HUD Principal";
    const found = PANELS.find((p) => p.windowLabel === winLabel);
    return found ? found.label : winLabel;
  };

  return (
    <div className="ms-map-stage">
      <div
        className="ms-map-canvas"
        style={{ aspectRatio: `${totalW} / ${totalH}`, maxWidth: `${maxCanvasWidth}px` }}
      >
        {placed.map(({ m, x, y, w, h }) => {
          const left = ((x - minX) / totalW) * 100;
          const top = ((y - minY) / totalH) * 100;
          const width = (w / totalW) * 100;
          const height = (h / totalH) * 100;
          const onThis = windows.filter((win) => win.monitorIndex === m.index);
          const isTarget = selectedMonitor === m.index;
          return (
            <div
              key={m.index}
              className={`ms-monitor-box ${isTarget ? "target" : ""} ${m.isPrimary ? "primary" : ""}`}
              style={{
                left: `calc(${left}% + 3px)`,
                top: `calc(${top}% + 3px)`,
                width: `calc(${width}% - 6px)`,
                height: `calc(${height}% - 6px)`,
              }}
              onClick={() => onSelectMonitor(m.index)}
              title={`${m.name} — ${m.width}×${m.height} (cliquer pour cibler cet écran)`}
            >
              <div className="ms-monitor-head">
                <span className="ms-monitor-num">Écran {m.index + 1}</span>
                {m.isPrimary && <span className="ms-badge primary">PRINCIPAL</span>}
                <span className="ms-monitor-res">
                  {m.width}×{m.height}
                  {m.scaleFactor > 1 ? ` @${m.scaleFactor}x` : ""}
                </span>
              </div>
              <div className="ms-monitor-name" title={m.name}>
                {m.name}
              </div>
              <div className="ms-monitor-wins">
                {onThis.map((win) => (
                  <span key={win.label} className={`ms-win-chip ${win.label === "main" ? "main" : ""}`}>
                    {labelFor(win.label)}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function MultiscreenModal({ onClose }: { onClose: () => void }) {
  const { monitors, windows, mainMonitorIndex, refresh } = useMultiscreen(true);
  const secondaryDefault = monitors.find((m) => m.index !== mainMonitorIndex)?.index ?? mainMonitorIndex;
  const [targetByPanel, setTargetByPanel] = useState<Partial<Record<PanelId, number>>>({});
  const [selectedMonitor, setSelectedMonitor] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [hasSaved, setHasSaved] = useState(() => loadSavedLayout().length > 0);

  const effectiveMonitor = selectedMonitor ?? secondaryDefault;

  const targetFor = (id: PanelId) => targetByPanel[id] ?? effectiveMonitor;

  const runAction = async (fn: () => Promise<void>, msg?: string) => {
    setBusy(true);
    setStatusMsg(null);
    try {
      await fn();
      await refresh();
      if (msg) setStatusMsg(msg);
    } catch (e) {
      setStatusMsg(String(e));
    } finally {
      setBusy(false);
    }
  };

  const presets = getPresetsForMonitorCount(monitors.length);

  return (
    <div className="overlay ms-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal ms-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Gestion Multi-Écran</h2>
          <span className="ms-count-pill">
            {monitors.length} {monitors.length > 1 ? "écrans détectés" : "écran détecté"} · {windows.length}{" "}
            {windows.length > 1 ? "fenêtres" : "fenêtre"}
          </span>
          <button className="hud-btn" onClick={() => refresh()} disabled={busy} title="Actualiser les écrans">
            ↻
          </button>
          <button className="hud-btn" onClick={onClose}>
            ✕
          </button>
        </div>

        <MonitorMap
          monitors={monitors}
          windows={windows}
          selectedMonitor={effectiveMonitor}
          onSelectMonitor={(idx) => setSelectedMonitor(idx)}
        />

        <div className="ms-section">
          <div className="ms-section-head">
            <span>
              Dispositions rapides · {monitors.length > 1 ? `${monitors.length} écrans` : "1 écran"}
            </span>
            <div className="ms-layout-actions">
              <button
                className="hud-btn"
                disabled={busy}
                onClick={() => {
                  saveLayoutToStorage(windows);
                  setHasSaved(true);
                  setStatusMsg("Disposition mémorisée.");
                }}
              >
                Mémoriser
              </button>
              {hasSaved && (
                <button
                  className="hud-btn primary"
                  disabled={busy}
                  onClick={() => runAction(() => restoreSavedLayout(monitors), "Disposition restaurée.")}
                >
                  Restaurer
                </button>
              )}
              {windows.length > 1 && (
                <button
                  className="hud-btn danger"
                  disabled={busy}
                  onClick={() => runAction(() => api.recallAllWindows(), "Toutes les fenêtres ont été rassemblées.")}
                >
                  Tout rassembler
                </button>
              )}
            </div>
          </div>
          <div className="ms-presets">
            {presets.map((p) => (
              <button
                key={p.id}
                className="ms-preset-btn"
                disabled={busy}
                title={p.hint}
                onClick={() => runAction(() => applyMultiscreenPreset(p.id, monitors, mainMonitorIndex))}
              >
                <span className="ms-preset-label">{p.label}</span>
                <span className="ms-preset-hint">{p.hint}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="ms-section">
          <div className="ms-section-head">
            <span>Panneaux détachables</span>
            {monitors.length > 1 && (
              <button
                className="hud-btn"
                disabled={busy}
                onClick={() =>
                  runAction(() => api.moveWindowToMonitor("main", effectiveMonitor, false), `HUD principal déplacé vers Écran ${effectiveMonitor + 1}.`)
                }
              >
                Déplacer HUD principal → Écran {effectiveMonitor + 1}
              </button>
            )}
          </div>
          <div className="ms-panels-list">
            {PANELS.map((p) => {
              const openWin = windows.find((w) => w.label === p.windowLabel);
              const openMonitor = openWin ? monitors.find((m) => m.index === openWin.monitorIndex) : undefined;
              const target = targetFor(p.id);
              return (
                <div key={p.id} className={`ms-panel-row ${openWin ? "open" : ""}`}>
                  <div className="ms-panel-info">
                    <div className="ms-panel-title">
                      <strong>{p.label}</strong>
                      {openWin ? (
                        <span className="ms-badge active">
                          Écran {openWin.monitorIndex + 1}
                          {openMonitor?.name ? ` · ${openMonitor.name}` : ""}
                        </span>
                      ) : (
                        <span className="ms-badge">Intégré</span>
                      )}
                    </div>
                    <div className="ms-panel-desc faint">{p.description}</div>
                  </div>
                  <div className="ms-panel-controls">
                    {monitors.length > 1 && (
                      <select
                        value={openWin ? openWin.monitorIndex : target}
                        disabled={busy}
                        onChange={(e) => {
                          const idx = Number(e.target.value);
                          setTargetByPanel((prev) => ({ ...prev, [p.id]: idx }));
                          if (openWin) {
                            runAction(() => api.moveWindowToMonitor(p.windowLabel, idx, openWin.isMaximized));
                          }
                        }}
                      >
                        {monitors.map((m) => (
                          <option key={m.index} value={m.index}>
                            Écran {m.index + 1} · {m.name}
                          </option>
                        ))}
                      </select>
                    )}
                    {openWin ? (
                      <>
                        <button
                          className="hud-btn"
                          disabled={busy}
                          onClick={() =>
                            runAction(() => api.moveWindowToMonitor(p.windowLabel, openWin.monitorIndex, !openWin.isMaximized))
                          }
                        >
                          {openWin.isMaximized ? "⊡ Restaurer" : "⊞ Plein écran"}
                        </button>
                        <button
                          className="hud-btn danger"
                          disabled={busy}
                          onClick={() => runAction(() => attachPanel(p.id))}
                        >
                          ↩ Rattacher
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          className="hud-btn primary"
                          disabled={busy}
                          onClick={() => runAction(() => detachPanel(p.id, target, false))}
                        >
                          ↗ Détacher
                        </button>
                        <button
                          className="hud-btn"
                          disabled={busy}
                          title="Détacher et maximiser sur l'écran cible"
                          onClick={() => runAction(() => detachPanel(p.id, target, true))}
                        >
                          ⊞
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {statusMsg && <div className="ms-status">{statusMsg}</div>}
      </div>
    </div>
  );
}
