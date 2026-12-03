import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, type MonitorInfo, type OpenWindowInfo, type WindowBounds } from "./api";
import type { Project, Settings, Ticket } from "./types";
import type { RunState, RunnerCommand } from "./store";

export type PanelId = "flux" | "terminals" | "workflow" | "board" | "github" | "map" | "sessions";

export interface PanelDef {
  id: PanelId;
  label: string;
  windowLabel: string;
  hash: string;
  title: string;
  description: string;
}

export const PANELS: PanelDef[] = [
  {
    id: "flux",
    label: "Flux & Carnet",
    windowLabel: "panel-flux",
    hash: "#panel=flux",
    title: "PulseDeck — Flux & Carnet",
    description: "Flux d'exécution en direct et carnet de bord des agents",
  },
  {
    id: "terminals",
    label: "Terminaux",
    windowLabel: "panel-terminals",
    hash: "#panel=terminals",
    title: "PulseDeck — Terminaux",
    description: "Terminaux intégrés et shells actifs",
  },
  {
    id: "workflow",
    label: "Workflow",
    windowLabel: "panel-workflow",
    hash: "#panel=workflow",
    title: "PulseDeck — Workflow",
    description: "Carte du workflow et progression des agents",
  },
  {
    id: "board",
    label: "Tableau Tickets",
    windowLabel: "panel-board",
    hash: "#panel=board",
    title: "PulseDeck — Tableau Tickets",
    description: "Vue globale des tickets et de leurs statuts",
  },
  {
    id: "github",
    label: "GitHub",
    windowLabel: "panel-github",
    hash: "#panel=github",
    title: "PulseDeck — GitHub",
    description: "Pull Requests et branches du dépôt",
  },
  {
    id: "map",
    label: "Carte 3D",
    windowLabel: "panel-map",
    hash: "#panel=map",
    title: "PulseDeck — Carte 3D",
    description: "Exploration 3D du graphe de code",
  },
  {
    id: "sessions",
    label: "Sessions",
    windowLabel: "sessions",
    hash: "#sessions",
    title: "PulseDeck — Sessions",
    description: "Historique complet et logs bruts des sessions",
  },
];

export const PANEL_BY_ID: Record<PanelId, PanelDef> = Object.fromEntries(
  PANELS.map((p) => [p.id, p]),
) as Record<PanelId, PanelDef>;

export interface HudSyncPayload {
  project: Project | null;
  tickets: Ticket[];
  focus: string | null;
  settings: Settings;
  run: RunState;
  planning: string | null;
}

export type HudActionPayload =
  | { type: "runner-command"; command: RunnerCommand }
  | { type: "open-blank-terminal"; launch: "shell" | "claude" }
  | { type: "select-ticket"; ticketId: string }
  | { type: "focus-feature"; featureId: string }
  | { type: "reload-tickets" }
  | { type: "open-stage"; stage: "files" | "workflow" | "terminals" | "ticket" | "board" | "github" | "map" };

export interface SavedWindowLayout {
  label: string;
  panelId?: PanelId;
  monitorIndex: number;
  isMaximized: boolean;
  bounds: WindowBounds;
}

const LAYOUT_KEY = "pulsesdeck.multiscreen.layout.v1";

export function loadSavedLayout(): SavedWindowLayout[] {
  try {
    const raw = localStorage.getItem(LAYOUT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLayoutToStorage(windows: OpenWindowInfo[]): SavedWindowLayout[] {
  const panelByLabel = new Map(PANELS.map((p) => [p.windowLabel, p.id]));
  const items: SavedWindowLayout[] = windows.map((w) => ({
    label: w.label,
    panelId: panelByLabel.get(w.label),
    monitorIndex: w.monitorIndex,
    isMaximized: w.isMaximized,
    bounds: { x: w.x, y: w.y, width: w.width, height: w.height },
  }));
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(items));
  } catch {}
  return items;
}

export async function detachPanel(panelId: PanelId, monitorIndex?: number, maximize = false) {
  const def = PANEL_BY_ID[panelId];
  await api.openPanelWindow({
    label: def.windowLabel,
    hash: def.hash,
    title: def.title,
    monitorIndex,
    maximize,
  });
}

export async function attachPanel(panelId: PanelId) {
  const def = PANEL_BY_ID[panelId];
  await api.closePanelWindow(def.windowLabel);
}

export async function restoreSavedLayout(monitors: MonitorInfo[]) {
  const saved = loadSavedLayout();
  if (!saved.length) return;
  const maxIdx = Math.max(0, monitors.length - 1);
  for (const item of saved) {
    const targetMonitor = Math.min(item.monitorIndex, maxIdx);
    if (item.label === "main") {
      await api.moveWindowToMonitor("main", targetMonitor, item.isMaximized).catch(() => {});
      continue;
    }
    const def = item.panelId ? PANEL_BY_ID[item.panelId] : PANELS.find((p) => p.windowLabel === item.label);
    if (!def) continue;
    // Si le nombre d'écrans correspond, on restaure les bornes exactes ; sinon on place sur l'écran cible.
    const useBounds = item.monitorIndex < monitors.length ? item.bounds : undefined;
    await api.openPanelWindow({
      label: def.windowLabel,
      hash: def.hash,
      title: def.title,
      monitorIndex: targetMonitor,
      maximize: item.isMaximized,
      bounds: useBounds,
    });
  }
}

export type MultiscreenPreset =
  | "solo"
  | "dual-flux"
  | "dual-terminals"
  | "dual-workflow"
  | "dual-map"
  | "dual-board"
  | "trio-dev"
  | "trio-workflow"
  | "trio-explore"
  | "mission-control";

export interface PresetDef {
  id: MultiscreenPreset;
  label: string;
  hint: string;
  minMonitors: number;
}

export function getPresetsForMonitorCount(count: number): PresetDef[] {
  if (count <= 1) {
    return [
      { id: "solo", label: "Mono-écran", hint: "Tout intégré dans le HUD principal", minMonitors: 1 },
      { id: "dual-flux", label: "HUD + Flux & Carnet", hint: "Ouvre Flux & Carnet en fenêtre séparée", minMonitors: 1 },
      { id: "dual-terminals", label: "HUD + Terminaux", hint: "Ouvre Terminaux en fenêtre séparée", minMonitors: 1 },
    ];
  }
  const presets: PresetDef[] = [
    { id: "solo", label: "Mono-écran", hint: "Tout rassembler sur un seul écran", minMonitors: 1 },
    { id: "dual-flux", label: "Dual · Flux & Carnet", hint: "HUD + Flux & Carnet sur l'écran 2", minMonitors: 2 },
    { id: "dual-terminals", label: "Dual · Terminaux", hint: "HUD + Terminaux sur l'écran 2", minMonitors: 2 },
    { id: "dual-workflow", label: "Dual · Workflow", hint: "HUD + Workflow sur l'écran 2", minMonitors: 2 },
    { id: "dual-map", label: "Dual · Carte 3D", hint: "HUD + Carte 3D sur l'écran 2", minMonitors: 2 },
    { id: "dual-board", label: "Dual · Tickets", hint: "HUD + Tableau Tickets sur l'écran 2", minMonitors: 2 },
  ];
  if (count >= 3) {
    presets.push(
      { id: "trio-dev", label: "Trio · Dev", hint: "HUD + Flux & Carnet (E2) + Terminaux (E3)", minMonitors: 3 },
      { id: "trio-workflow", label: "Trio · Pilotage", hint: "HUD + Workflow (E2) + Tickets (E3)", minMonitors: 3 },
      { id: "trio-explore", label: "Trio · Exploration", hint: "HUD + Carte 3D (E2) + Flux & Carnet (E3)", minMonitors: 3 },
      {
        id: "mission-control",
        label: `Mission Control (${count} écrans)`,
        hint: "Répartit automatiquement les panneaux sur tous les écrans",
        minMonitors: 3,
      },
    );
  }
  return presets;
}

export async function applyMultiscreenPreset(
  preset: MultiscreenPreset,
  monitors: MonitorInfo[],
  mainMonitorIndex: number,
) {
  if (preset === "solo") {
    await api.recallAllWindows();
    return;
  }
  const otherMonitors = monitors.filter((m) => m.index !== mainMonitorIndex).map((m) => m.index);
  const secondary = otherMonitors[0] ?? mainMonitorIndex;
  const tertiary = otherMonitors[1] ?? secondary;
  const maximizeSecondary = otherMonitors.length >= 1;

  await api.recallAllWindows();

  if (preset === "dual-flux") {
    await detachPanel("flux", secondary, maximizeSecondary);
  } else if (preset === "dual-terminals") {
    await detachPanel("terminals", secondary, maximizeSecondary);
  } else if (preset === "dual-workflow") {
    await detachPanel("workflow", secondary, maximizeSecondary);
  } else if (preset === "dual-map") {
    await detachPanel("map", secondary, maximizeSecondary);
  } else if (preset === "dual-board") {
    await detachPanel("board", secondary, maximizeSecondary);
  } else if (preset === "trio-dev") {
    await detachPanel("flux", secondary, true);
    await detachPanel("terminals", tertiary, true);
  } else if (preset === "trio-workflow") {
    await detachPanel("workflow", secondary, true);
    await detachPanel("board", tertiary, true);
  } else if (preset === "trio-explore") {
    await detachPanel("map", secondary, true);
    await detachPanel("flux", tertiary, true);
  } else if (preset === "mission-control") {
    const extraPanels: PanelId[] = ["flux", "terminals", "workflow", "map", "board", "github"];
    if (otherMonitors.length <= 1) {
      await detachPanel("flux", secondary, false);
      await detachPanel("board", secondary, false);
    } else {
      for (let i = 0; i < otherMonitors.length && i < extraPanels.length; i++) {
        await detachPanel(extraPanels[i], otherMonitors[i], true);
      }
    }
  }
}

export function useMultiscreen(pollMonitors = false) {
  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);
  const [windows, setWindows] = useState<OpenWindowInfo[]>([]);

  const refresh = useCallback(async () => {
    try {
      const [m, w] = await Promise.all([api.listMonitors(), api.listOpenWindows()]);
      setMonitors(m);
      setWindows(w);
    } catch {
      /* ignore hors Tauri */
    }
  }, []);

  useEffect(() => {
    refresh();
    const un = listen("windows-changed", refresh);
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    const timer = pollMonitors ? setInterval(refresh, 4000) : null;
    return () => {
      un.then((f) => f());
      window.removeEventListener("focus", onFocus);
      if (timer) clearInterval(timer);
    };
  }, [refresh, pollMonitors]);

  const openPanelLabels = new Set(windows.map((w) => w.label));
  const isDetached = (panelId: PanelId) => openPanelLabels.has(PANEL_BY_ID[panelId].windowLabel);
  const mainWindow = windows.find((w) => w.label === "main");
  const mainMonitorIndex = mainWindow?.monitorIndex ?? 0;

  return {
    monitors,
    windows,
    refresh,
    isDetached,
    mainMonitorIndex,
    detachedCount: windows.filter((w) => w.label !== "main").length,
  };
}
