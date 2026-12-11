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
    env?: Record<string, string>;
    localAiUrl?: string;
    localAiModel?: string;
    resumeSessionId?: string;
    scriptedRunner?: boolean;
    runMode?: string;
    workflow?: string;
    maxParallel?: number;
    ticketsCsv?: string;
  }) =>
    invoke<void>("start_session", {
      ...a,
      resumeSessionId: a.resumeSessionId ?? null,
      scriptedRunner: a.scriptedRunner ?? null,
      runMode: a.runMode ?? null,
      workflow: a.workflow ?? null,
      maxParallel: a.maxParallel ?? null,
      ticketsCsv: a.ticketsCsv ?? null,
    }),
  stopSession: (sessionId: string) => invoke<void>("stop_session", { sessionId }),
  listSessions: () => invoke<SessionRecord[]>("list_sessions"),
  prepareCycleWorktree: (repoCwd: string, cycleId: string, cycleTitle: string) =>
    invoke<string>("prepare_cycle_worktree", { repoCwd, cycleId, cycleTitle }),
  cleanupCycleWorktree: (repoCwd: string, cycleId: string) =>
    invoke<boolean>("cleanup_cycle_worktree", { repoCwd, cycleId }),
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
    env?: Record<string, string>;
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
  localAiAsk: (url: string, model: string, prompt: string, cwd?: string, readOnly = true) =>
    invoke<string>("local_ai_ask", { url, model, prompt, cwd: cwd ?? null, readOnly }),
  listLocalModels: (url: string) => invoke<string[]>("list_local_models", { url }),
  forgejoOverview: (repo: string, url: string, token: string, targetRepo?: string) =>
    invoke<ForgejoOverview>("forgejo_overview", { repo, url, token, targetRepo: targetRepo ?? null }),
  forgejoPrDetail: (repo: string, url: string, token: string, number: number, targetRepo?: string) =>
    invoke<ForgejoPrDetail>("forgejo_pr_detail", { repo, url, token, number, targetRepo: targetRepo ?? null }),
  forgejoPrAction: (repo: string, url: string, token: string, number: number, action: "merge" | "squash" | "rebase" | "close", deleteBranch = false, targetRepo?: string) =>
    invoke<void>("forgejo_pr_action", { repo, url, token, number, action, deleteBranch, targetRepo: targetRepo ?? null }),
  forgejoPrComment: (repo: string, url: string, token: string, number: number, body: string, targetRepo?: string) =>
    invoke<void>("forgejo_pr_comment", { repo, url, token, number, body, targetRepo: targetRepo ?? null }),
  forgejoDeleteBranch: (repo: string, url: string, token: string, name: string, targetRepo?: string) =>
    invoke<void>("forgejo_delete_branch", { repo, url, token, name, targetRepo: targetRepo ?? null }),
  forgejoListRepos: (url: string, token: string) =>
    invoke<ForgejoRepoRow[]>("forgejo_list_repos", { url, token }),
  forgejoLinkRepo: (repoDir: string, cloneUrl: string, push: boolean) =>
    invoke<string>("forgejo_link_repo", { repoDir, cloneUrl, push }),
  forgejoCreateRepo: (a: {
    url: string;
    token: string;
    name: string;
    description: string;
    private: boolean;
    localRepoDir?: string;
    linkAndPush?: boolean;
  }) =>
    invoke<ForgejoRepoRow>("forgejo_create_repo", {
      url: a.url,
      token: a.token,
      name: a.name,
      description: a.description,
      private: a.private,
      localRepoDir: a.localRepoDir ?? null,
      linkAndPush: a.linkAndPush ?? false,
    }),
  forgejoDeleteRepo: (url: string, token: string, owner: string, name: string) =>
    invoke<void>("forgejo_delete_repo", { url, token, owner, name }),
  forgejoPublish: (a: {
    url: string;
    token: string;
    targetRepo: string;
    branch?: string;
    commitMessage: string;
    files: { path: string; content: string }[];
    deletePaths?: string[];
    prTitle?: string;
    prBody?: string;
  }) =>
    invoke<ForgejoPublishResult>("forgejo_publish", {
      url: a.url,
      token: a.token,
      targetRepo: a.targetRepo,
      branch: a.branch ?? null,
      commitMessage: a.commitMessage,
      files: a.files,
      deletePaths: a.deletePaths ?? null,
      prTitle: a.prTitle ?? null,
      prBody: a.prBody ?? null,
    }),
  runLocalShell: (cwd: string, command: string, workspaceRoot?: string) =>
    invoke<{ ok: boolean; code: number; stdout: string; stderr: string }>("run_local_shell", {
      cwd,
      command,
      ...(workspaceRoot !== undefined ? { workspaceRoot } : {}),
    }),
  runAgentScript: async (options: RunAgentScriptOptions): Promise<LocalShellResult> => {
    const workspaceRoot = normalizeWorkspacePath(options.workspaceRoot);
    const cwd = normalizeWorkspacePath(options.cwd);
    if (!workspaceRoot || !isPathWithinRoot(cwd, workspaceRoot)) {
      throw new Error(
        `Confinement workspaceRoot violé : "${options.cwd}" est hors de "${options.workspaceRoot}".`,
      );
    }
    const fullCommand = formatShellCommand(options.command, options.args);
    const res = await invoke<RawLocalShellResponse>("run_local_shell", {
      cwd,
      command: fullCommand,
      workspaceRoot,
    });
    return {
      ok: res.ok,
      exitCode: res.exitCode ?? res.code,
      stdout: res.stdout,
      stderr: res.stderr,
    };
  },
  llamaServerStatus: (port?: number) =>
    invoke<{ running: boolean; listening: boolean; managedPid: number | null; port: number }>("llama_server_status", {
      port: port ?? null,
    }),
  startLlamaServer: (modelPath: string, port?: number, extraArgs?: string) =>
    invoke<string>("start_llama_server", {
      modelPath,
      port: port ?? null,
      extraArgs: extraArgs ?? null,
    }),
  stopLlamaServer: () => invoke<string>("stop_llama_server"),
  listLlamaGgufModels: () => invoke<string[]>("list_llama_gguf_models"),
};

export interface ForgejoRepoRow {
  id: number;
  owner: string;
  name: string;
  fullName: string;
  private: boolean;
  description: string;
  htmlUrl: string;
  cloneUrl: string;
  defaultBranch: string;
  openPrsCount: number;
  updatedAt: string;
}

export interface ForgejoPrRow {
  number: number;
  title: string;
  author: string;
  url: string;
  headRef: string;
  baseRef: string;
  isDraft: boolean;
  group: string;
  ci: GhCi;
  updatedAt: string;
}

export interface ForgejoBranchRow {
  name: string;
  group: string;
  lastCommitAt: string;
  lastAuthor: string;
  openPr: number | null;
  isCurrent: boolean;
  isDefault: boolean;
}

export interface ForgejoCommitRow {
  sha: string;
  shortSha: string;
  message: string;
  author: string;
  date: string;
  url: string;
}

export interface ForgejoOverview {
  owner: string;
  repoName: string;
  defaultBranch: string;
  currentBranch: string;
  htmlUrl: string;
  prs: ForgejoPrRow[];
  branches: ForgejoBranchRow[];
  commits: ForgejoCommitRow[];
}

export interface ForgejoPublishResult {
  repo: string;
  branch: string;
  commitSha: string;
  changed: boolean;
  prUrl: string | null;
  message: string;
}

export interface ForgejoComment {
  author: string;
  body: string;
  createdAt: string;
}

export interface LocalShellResult {
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface RunAgentScriptOptions {
  cwd: string;
  workspaceRoot: string;
  command: string;
  args?: string[];
}

interface RawLocalShellResponse {
  ok: boolean;
  code: number;
  exitCode?: number;
  stdout: string;
  stderr: string;
}

function normalizeWorkspacePath(rawPath: string): string {
  const cleaned = rawPath.trim().replace(/\\/g, "/");
  if (!cleaned) return "";
  const isAbs = cleaned.startsWith("/");
  const parts: string[] = [];
  for (const seg of cleaned.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (parts.length > 0 && parts[parts.length - 1] !== "..") {
        parts.pop();
      } else if (!isAbs) {
        parts.push("..");
      }
    } else {
      parts.push(seg);
    }
  }
  return isAbs ? `/${parts.join("/")}` : parts.join("/");
}

function isPathWithinRoot(targetPath: string, rootPath: string): boolean {
  if (!targetPath || !rootPath) return false;
  if (targetPath === rootPath) return true;
  const prefix = rootPath === "/" ? "/" : `${rootPath}/`;
  return targetPath.startsWith(prefix);
}

function formatShellCommand(command: string, args?: string[]): string {
  const base = command.trim();
  if (!base) {
    throw new Error("Commande agent-script vide.");
  }
  if (!args || args.length === 0) return base;
  const escapedArgs = args.map((arg) =>
    /^[A-Za-z0-9_./:=+-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`,
  );
  return `${base} ${escapedArgs.join(" ")}`;
}

export interface ForgejoPrDetail {
  number: number;
  title: string;
  body: string;
  author: string;
  url: string;
  headRef: string;
  baseRef: string;
  mergeable: boolean;
  ci: GhCi;
  diff: string;
  comments: ForgejoComment[];
}
