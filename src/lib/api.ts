import { invoke } from "@tauri-apps/api/core";
import type { SessionRecord } from "./types";

// Fines enveloppes autour des commandes Rust (src-tauri/src/lib.rs).

export interface MdFile {
  path: string;
  content: string;
}

export const api = {
  vaultInit: () => invoke<{ root: string }>("vault_init"),
  listMd: (dir: string, recursive = false) => invoke<MdFile[]>("list_md", { dir, recursive }),
  listDirs: (dir: string) => invoke<string[]>("list_dirs", { dir }),
  readText: (path: string) => invoke<string | null>("read_text", { path }),
  writeText: (path: string, content: string) => invoke<void>("write_text", { path, content }),
  readAbs: (path: string, maxBytes?: number) => invoke<string | null>("read_abs", { path, maxBytes: maxBytes ?? null }),
  latestFile: (dir: string, prefix: string, suffix: string) =>
    invoke<[string, number] | null>("latest_file", { dir, prefix, suffix }),
  trashFile: (path: string) => invoke<void>("trash_file", { path }),
  openInObsidian: (path?: string) => invoke<void>("open_in_obsidian", { path: path ?? null }),
  startSession: (a: {
    sessionId: string;
    ticketId: string;
    project: string;
    title: string;
    cwd: string;
    prompt: string;
    permissionMode: string;
    claudePath: string;
  }) => invoke<void>("start_session", a),
  stopSession: (sessionId: string) => invoke<void>("stop_session", { sessionId }),
  listSessions: () => invoke<SessionRecord[]>("list_sessions"),
  aiAsk: (cwd: string, prompt: string, claudePath: string) =>
    invoke<string>("ai_ask", { cwd, prompt, claudePath }),
  openInTerminal: (a: {
    sessionId: string;
    ticketId: string;
    project: string;
    title: string;
    cwd: string;
    prompt: string;
    claudePath: string;
  }) => invoke<void>("open_in_terminal", a),
  openSessionsWindow: () => invoke<void>("open_sessions_window"),
};
