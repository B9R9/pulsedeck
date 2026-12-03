import { invoke } from "@tauri-apps/api/core";
import type { SessionRecord } from "./types";

// Fines enveloppes autour des commandes Rust (src-tauri/src/lib.rs).

export interface VaultStatus {
  vault: string;
  vaultExists: boolean;
  noteCount: number;
  installed: boolean;
  running: boolean;
  registered: boolean;
  configPath: string;
}

export interface DetectedProject {
  path: string;
  name: string;
  prefix: string;
  isGit: boolean;
  branch: string | null;
  remote: string | null;
  stack: string[];
  description: string;
  hasClaudeMd: boolean;
  hasRunsDir: boolean;
  workflows: string[];
}

export interface MdFile {
  path: string;
  content: string;
}

export interface PathCheck {
  resolved: string;
  exists: boolean;
  isDir: boolean;
  isFile: boolean;
  readable: boolean;
  writable: boolean;
}

export interface CliCheck {
  bin: string;
  found: boolean;
  resolvedPath: string | null;
}

export type GhCi = "none" | "pending" | "passing" | "failing";
export type GhPrGroup = "draft" | "changesRequested" | "ciFailed" | "approved" | "ready";
export type GhBranchGroup = "protected" | "merged" | "stale" | "active" | "archived";

export interface GhPrRow {
  number: number;
  title: string;
  author: string;
  headRef: string;
  baseRef: string;
  url: string;
  group: GhPrGroup;
  ci: GhCi;
  reviewDecision: string | null;
  additions: number;
  deletions: number;
  changedFiles: number;
  createdAt: string;
  updatedAt: string;
}

export interface GhBranchRow {
  name: string;
  group: GhBranchGroup;
  lastCommit: number;
  author: string;
  hasOpenPr: boolean;
}

export interface GhOverview {
  defaultBranch: string;
  currentBranch: string;
  prs: GhPrRow[];
  branches: GhBranchRow[];
  prsTruncated: boolean;
}

export interface GhPrDetail {
  body: string;
  mergeable: string;
  mergeStateStatus: string;
  reviewDecision: string;
  labels: string[];
  reviewers: { author: string; state: string }[];
  commitsCount: number;
  files: { path: string; additions: number; deletions: number }[];
  checks: { name: string; state: string }[];
  comments: { author: string; body: string; createdAt: string }[];
}

export type GhPrAction = "ready" | "merge" | "squash" | "rebase" | "close";

export interface MonitorWorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MonitorInfo {
  index: number;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  scaleFactor: number;
  isPrimary: boolean;
  workArea: MonitorWorkArea;
}

export interface OpenWindowInfo {
  label: string;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  monitorIndex: number;
  isMaximized: boolean;
}

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const api = {
  ghOverview: (repo: string) => invoke<GhOverview>("gh_overview", { repo }),
  ghPrDetail: (repo: string, number: number) => invoke<GhPrDetail>("gh_pr_detail", { repo, number }),
  ghPrAction: (repo: string, number: number, action: GhPrAction, deleteBranch = true) =>
    invoke<void>("gh_pr_action", { repo, number, action, deleteBranch }),
  ghPrComment: (repo: string, number: number, body: string) =>
    invoke<void>("gh_pr_comment", { repo, number, body }),
  ghOpenPr: (repo: string, number: number) => invoke<void>("gh_open_pr", { repo, number }),
  ghDeleteBranch: (repo: string, name: string) => invoke<void>("gh_delete_branch", { repo, name }),
  ghArchiveBranch: (repo: string, name: string, archived: boolean) =>
    invoke<void>("gh_archive_branch", { repo, name, archived }),
  vaultInit: () => invoke<{ root: string }>("vault_init"),
  listMd: (dir: string, recursive = false) => invoke<MdFile[]>("list_md", { dir, recursive }),
  listDirs: (dir: string) => invoke<string[]>("list_dirs", { dir }),
  readText: (path: string) => invoke<string | null>("read_text", { path }),
  writeText: (path: string, content: string) => invoke<void>("write_text", { path, content }),
  readAbs: (path: string, maxBytes?: number) => invoke<string | null>("read_abs", { path, maxBytes: maxBytes ?? null }),
  writeAbs: (path: string, content: string) => invoke<void>("write_abs", { path, content }),
  latestFile: (dir: string, prefix: string, suffix: string) =>
    invoke<[string, number] | null>("latest_file", { dir, prefix, suffix }),
  checkPath: (path: string) => invoke<PathCheck>("check_path", { path }),
  checkCli: (binPath: string, defaultBin: string) => invoke<CliCheck>("check_cli", { binPath, defaultBin }),
  trashFile: (path: string) => invoke<void>("trash_file", { path }),
  openInObsidian: (path?: string) => invoke<string>("open_in_obsidian", { path: path ?? null }),
  vaultStatus: () => invoke<VaultStatus>("vault_status"),
  setVault: (path: string) => invoke<void>("set_vault", { path }),
  pickFolder: (prompt: string, start?: string) => invoke<string | null>("pick_folder", { prompt, start: start ?? null }),
  pickFile: (prompt: string, start?: string) => invoke<string | null>("pick_file", { prompt, start: start ?? null }),
  detectProject: (path: string) => invoke<DetectedProject>("detect_project", { path }),
  startSession: (a: {
    sessionId: string;
    ticketId: string;
    project: string;
    title: string;
    cwd: string;
    prompt: string;
    permissionMode: string;
    claudePath: string;
    engine: string;
  }) => invoke<void>("start_session", a),
  stopSession: (sessionId: string) => invoke<void>("stop_session", { sessionId }),
  listSessions: () => invoke<SessionRecord[]>("list_sessions"),
  aiAsk: (cwd: string, prompt: string, claudePath: string, engine: string) =>
    invoke<string>("ai_ask", { cwd, prompt, claudePath, engine }),
  openInTerminal: (a: {
    sessionId: string;
    ticketId: string;
    project: string;
    title: string;
    cwd: string;
    prompt: string;
    claudePath: string;
    engine: string;
    terminalApp: string;
    terminalGroup: string;
    terminalFocus: boolean;
    /** "shell" = terminal nu, "claude" = moteur sans prompt, absent = moteur + prompt du ticket. */
    launch?: "shell" | "claude";
  }) => invoke<void>("open_in_terminal", a),
  focusTerminal: (sessionId: string) => invoke<void>("focus_terminal", { sessionId }),
  closeTerminal: (sessionId: string) => invoke<void>("close_terminal", { sessionId }),
  ptyList: () => invoke<string[]>("pty_list"),
  ptyRead: (sessionId: string) => invoke<string>("pty_read", { sessionId }),
  ptyWrite: (sessionId: string, data: string) => invoke<void>("pty_write", { sessionId, data }),
  ptyResize: (sessionId: string, cols: number, rows: number) => invoke<void>("pty_resize", { sessionId, cols, rows }),
  ptyClose: (sessionId: string) => invoke<void>("pty_close", { sessionId }),
  openSessionsWindow: () => invoke<void>("open_sessions_window"),
  listMonitors: () => invoke<MonitorInfo[]>("list_monitors"),
  listOpenWindows: () => invoke<OpenWindowInfo[]>("list_open_windows"),
  openPanelWindow: (a: {
    label: string;
    hash: string;
    title: string;
    monitorIndex?: number;
    maximize?: boolean;
    bounds?: WindowBounds;
  }) =>
    invoke<void>("open_panel_window", {
      label: a.label,
      hash: a.hash,
      title: a.title,
      monitorIndex: a.monitorIndex ?? null,
      maximize: a.maximize ?? null,
      bounds: a.bounds ?? null,
    }),
  moveWindowToMonitor: (label: string, monitorIndex: number, maximize = false) =>
    invoke<void>("move_window_to_monitor", { label, monitorIndex, maximize }),
  closePanelWindow: (label: string) => invoke<void>("close_panel_window", { label }),
  recallAllWindows: () => invoke<void>("recall_all_windows"),
  runCodeGraph: (cwd: string, full = false) => invoke<string>("run_code_graph", { cwd, full }),
};
