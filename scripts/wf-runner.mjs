#!/usr/bin/env node
/**
 * Runner déterministe pour `/wf-pulse` et `/wf-cycle` (avec ordonnanceur parallèle P1).
 *
 * Exécute en code toutes les étapes mécaniques à 0 token (pre-scout, calcul des vagues parallèles,
 * model-router, verify-fast, format-fix, guard, verify-tests, audit-static, run-metrics,
 * ticket-status, commits intermédiaires et ship) et n'invoque l'IA (AGY ou Claude Code) QUE pour
 * le code (`coder`) et la revue (`neon_reviewer`).
 *
 * Émet sur stdout un flux NDJSON `stream-json` 100 % compatible avec PulseDeck (SessionLog,
 * WorkflowMap, Graph, aiTelemetry), avec agrégation exacte des tokens de tous les sous-appels IA.
 */

import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function parseArgs(argv) {
  const opts = {
    workflow: "wf-pulse",
    ticket: "",
    engine: "agy",
    bin: "",
    permissionMode: "acceptEdits",
    runMode: "human",
    promptFile: "",
    ticketsCsv: ".pulsesdeck/tickets/tickets.csv",
    cwd: process.cwd(),
    maxParallel: 2,
    maxRetries: 2,
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i] ?? "";
    if (a === "--workflow") opts.workflow = next();
    else if (a === "--ticket") opts.ticket = next();
    else if (a === "--engine") opts.engine = next();
    else if (a === "--bin") opts.bin = next();
    else if (a === "--permission-mode") opts.permissionMode = next();
    else if (a === "--run-mode") opts.runMode = next();
    else if (a === "--prompt-file") opts.promptFile = next();
    else if (a === "--tickets-csv") opts.ticketsCsv = next();
    else if (a === "--cwd") opts.cwd = next();
    else if (a === "--max-parallel") opts.maxParallel = Math.max(1, Math.min(8, Number(next()) || 2));
    else if (a === "--max-retries") opts.maxRetries = Math.max(0, Number(next()) || 2);
    else if (a === "--dry-run") opts.dryRun = true;
  }
  return opts;
}

// ---------- Parseur CSV & Ordonnanceur parallèle par fichiers P1 ----------

export function parseTicketsCsv(raw) {
  const text = String(raw ?? "");
  if (!text.trim()) return [];
  const rows = [];
  let row = [];
  let field = "";
  let inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') {
        inQ = false;
      } else {
        field += c;
      }
    } else if (c === '"') {
      inQ = true;
    } else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((v) => v.trim() !== "")) rows.push(row);
      row = [];
    } else {
      field += c;
    }
  }
  if (field || row.length) {
    row.push(field);
    if (row.some((v) => v.trim() !== "")) rows.push(row);
  }
  if (rows.length < 2) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  return rows.slice(1).map((cols) => {
    const obj = {};
    header.forEach((h, idx) => {
      obj[h] = cols[idx] ?? "";
    });
    return obj;
  });
}

function normRelPath(p) {
  return String(p ?? "")
    .trim()
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "")
    .split("#")[0]
    .split(":")[0];
}

/** Extrait la liste normalisée des fichiers P1 touchés par une pulse (contrat + description). */
export function extractPulseP1Files(row) {
  const files = new Set();
  const add = (candidate) => {
    const clean = normRelPath(candidate);
    if (!clean || clean.includes(" ") || !clean.includes(".") && !clean.includes("/")) return;
    if (/\*\(/.test(clean)) return;
    files.add(clean);
  };

  if (row.pulse_contract) {
    try {
      const c = JSON.parse(row.pulse_contract);
      if (Array.isArray(c?.contextFiles)) c.contextFiles.forEach(add);
    } catch {
      /* ignore */
    }
  }

  const desc = String(row.description ?? "");
  // 1. Bloc P1 explicite
  const p1Block = desc.match(/\*\*P1[^*\n]*\*\*\s*:\s*([^\n]+|\n(?:\s*-\s*[^\n]+\n?)+)/i);
  if (p1Block) {
    for (const m of p1Block[0].matchAll(/`([^`\n]+)`/g)) add(m[1]);
  }
  // 2. Fallback : chemins de fichiers explicites en backticks dans la description
  if (files.size === 0) {
    for (const m of desc.matchAll(/`((?:src|scripts|src-tauri|docs|app|lib|packages|tests?)\/[a-zA-Z0-9_./-]+)`/g)) {
      add(m[1]);
    }
    for (const m of desc.matchAll(/`([a-zA-Z0-9_-]+\.(?:tsx?|jsx?|mjs|cjs|rs|py|go|css|json|md))`/g)) {
      add(m[1]);
    }
  }
  return [...files].sort();
}

function pathsCollide(a, b) {
  if (a === b) return true;
  // Si seul un basename a été capturé (ex. `ai.ts` vs `src/lib/ai.ts`), on considère qu'il y a collision par prudence.
  const baseA = a.split("/").pop();
  const baseB = b.split("/").pop();
  if ((!a.includes("/") || !b.includes("/")) && baseA && baseA === baseB) return true;
  return false;
}

const FINAL_PHASE_RE = /\b(recette|v[ée]rif(?:ier|ication)\s+(?:finale?|compl[èe]te|globale)|audit\s+final|doc(?:umentation)?\s+finale?)\b/i;

/**
 * Ordonnance les pulses d'un cycle en vagues parallèles garanties sans collision :
 * - respecte `dependsOn` ;
 * - force la série (`max=1`) si la description du cycle impose « exécution en série » ;
 * - place automatiquement les pulses de recette / vérification finale en fin de cycle si `dependsOn` manque ;
 * - n'associe dans une même vague que des pulses dont les fichiers P1 sont connus et strictement disjoints ;
 * - plafonne chaque vague à `maxParallel`.
 */
export function planParallelWaves(pulses, maxParallel = 2, cycleDescription = "") {
  const forceSerial = /ex[ée]cution\s+en\s+s[ée]rie/i.test(String(cycleDescription ?? ""));
  const cap = forceSerial ? 1 : Math.max(1, Math.floor(maxParallel) || 1);

  const rawPending = pulses.map((p, idx) => ({
    ...p,
    order: Number(p.order) || idx + 1,
    dependsOn: Array.isArray(p.dependsOn) ? [...p.dependsOn] : [],
    p1Files: Array.isArray(p.p1Files) ? p.p1Files : [],
    isFinalPhase: FINAL_PHASE_RE.test(String(p.title ?? "")),
  }));
  const implIds = rawPending.filter((p) => !p.isFinalPhase).map((p) => p.id);
  for (const p of rawPending) {
    if (p.isFinalPhase && p.dependsOn.length === 0 && implIds.length > 0) {
      p.dependsOn = implIds;
    }
  }
  const pending = rawPending.sort((a, b) => a.order - b.order);

  const pendingIds = new Set(pending.map((p) => p.id));
  const completed = new Set();
  const waves = [];

  while (completed.size < pending.length) {
    const ready = pending.filter(
      (p) =>
        !completed.has(p.id) &&
        p.dependsOn.every((dep) => !pendingIds.has(dep) || completed.has(dep)),
    );

    // Deadlock (cycle de dépendances) : débloque la première pulse restante seule.
    if (ready.length === 0) {
      const next = pending.find((p) => !completed.has(p.id));
      if (!next) break;
      waves.push([next]);
      completed.add(next.id);
      continue;
    }

    const wave = [];
    const reservedFiles = [];

    for (const cand of ready) {
      if (wave.length >= cap) break;
      // Sans périmètre P1 identifié, la pulse passe seule par sécurité anti-collision.
      if (cand.p1Files.length === 0) {
        if (wave.length === 0) {
          wave.push(cand);
          break;
        }
        continue;
      }
      const conflict = cand.p1Files.some((f) => reservedFiles.some((rf) => pathsCollide(f, rf)));
      if (!conflict) {
        wave.push(cand);
        reservedFiles.push(...cand.p1Files);
      }
    }

    if (wave.length === 0) wave.push(ready[0]);
    for (const p of wave) completed.add(p.id);
    waves.push(wave);
  }

  return waves;
}

// ---------- Construction des prompts ciblés ----------

/** Retire le préfixe `/wf-*` et ajoute la consigne stricte du runner déterministe. */
export function buildCoderPrompt(rawPrompt, retryFeedback = "") {
  const stripped = String(rawPrompt ?? "").replace(/^\s*\/wf-[a-z0-9_-]+\s+/i, "").trim();
  const parts = [
    stripped,
    [
      "## Mode Runner Scripté (OBLIGATOIRE)",
      "L'orchestration du workflow (`docs/runs/`, `wf-log.sh`, `wf-decision.sh`, `ticket-status.sh`, `verify-fast.sh`, `format-fix.sh`, `guard.sh`, `verify-tests.sh`, `run-metrics.sh`, `ship.sh`, commit et PR) est exécutée automatiquement par le runner déterministe APRÈS ton intervention.",
      "- NE LANCE AUCUN script `~/.claude/wf/scripts/*`, ni `git commit`, ni `git push`, ni `npx tsc` / `npm run build` (le runner exécute `verify-fast.sh` à 0 token juste après ton passage).",
      "- Utilise `grep -rn` (pas `rg`) si tu dois chercher un symbole ; ne lis pas `.pulsesdeck/tickets/tickets.csv` en entier.",
      "- Lis uniquement les plages utiles des fichiers P1/P2 en parallèle (en un seul tour), applique les modifications demandées, puis résume en 3 à 5 lignes.",
    ].join("\n"),
  ];
  if (retryFeedback.trim()) {
    parts.push(
      [
        "## Correction requise (échec de vérification automatique)",
        "Corrige précisément l'erreur ci-dessous sans élargir le périmètre :",
        "```",
        retryFeedback.trim().slice(0, 3500),
        "```",
      ].join("\n"),
    );
  }
  return parts.join("\n\n") + "\n";
}

/** Prompt isolé pour une pulse exécutée au sein d'une vague parallèle de `wf-cycle`. */
export function buildCyclePulsePrompt(rawCyclePrompt, pulse, peerPulses = []) {
  const strippedCycle = String(rawCyclePrompt ?? "").replace(/^\s*\/wf-[a-z0-9_-]+\s+/i, "").trim();
  const peerFiles = peerPulses.flatMap((p) => p.p1Files);
  const parts = [
    `Tu implémentes UNIQUEMENT la pulse atomique \`${pulse.id}\` — « ${pulse.title} » au sein du cycle.`,
    "### Description & Contrat de ta Pulse",
    pulse.description || "(aucune description)",
    pulse.p1Files.length
      ? `### Fichiers P1 autorisés pour \`${pulse.id}\`\n${pulse.p1Files.map((f) => `- \`${f}\``).join("\n")}`
      : "",
    peerFiles.length
      ? `### INTERDICTION STRICTE (vague parallèle en cours)\nUne autre pulse tourne en parallèle sur ces fichiers — NE LES MODIFIE SOUS AUCUN PRÉTEXTE :\n${peerFiles.map((f) => `- \`${f}\``).join("\n")}`
      : "",
    "### Contexte du Cycle parent (référence)",
    strippedCycle.slice(0, 3200),
    [
      "## Mode Runner Scripté Parallèle (OBLIGATOIRE)",
      "- NE LANCE AUCUN script `~/.claude/wf/scripts/*`, ni `npx tsc` / `npm run build`, ni `git add/commit/push`, ni édition de `.pulsesdeck/tickets/tickets.csv` (le runner centralise la vérification et le commit atomique dès que la vague parallèle se termine).",
      "- Utilise `grep -rn` (pas `rg`) et lis les plages utiles en un seul tour.",
      "- Modifie uniquement les fichiers de ta pulse, puis résume tes changements en 3 lignes.",
    ].join("\n"),
  ].filter(Boolean);
  return parts.join("\n\n") + "\n";
}

/** Construit le prompt minimal de revue de code. */
export function buildReviewerPrompt(rawPrompt, diffText) {
  const stripped = String(rawPrompt ?? "").replace(/^\s*\/wf-[a-z0-9_-]+\s+/i, "").trim();
  return [
    "Tu es `wf-neon-reviewer` en mode lecture seule stricte.",
    "INTERDICTION de modifier un fichier, de lancer `npm run build`, `npm test`, `tsc` ou tout script `wf-*` (la compilation et les tests viennent déjà d'être validés par le runner).",
    "Vérifie uniquement les bugs réels, régressions de typage/logique ou violations des contraintes du ticket à partir du diff ci-dessous (sans relire tout le dépôt).",
    "",
    "### Contexte du ticket",
    stripped.slice(0, 2500),
    "",
    "### Diff à relire",
    "```diff",
    diffText.slice(0, 14000),
    "```",
    "",
    "Termine obligatoirement ta réponse par `VERDICT: OK` si le diff est livrable, ou `VERDICT: FAIL` suivi des points précis à corriger.",
  ].join("\n");
}

/** Détecte si le prompt fournit déjà un périmètre P1 explicite (auquel cas `code_scout` est sauté à 0 token). */
export function hasExplicitP1Scope(rawPrompt) {
  const text = String(rawPrompt ?? "");
  if (/### \[3\. Minimal Context — Fichiers autorisés\]\s*\n+\s*-\s*`[^`]+`/.test(text)) return true;
  const m = text.match(/\*\*P1[^*\n]*\*\*\s*:\s*\n([\s\S]{0,600})/);
  if (m && /-\s*`[^`]+`/.test(m[1]) && !/\*\(à compléter/.test(m[1])) return true;
  if (/\*\*P1\*\*\s*:\s*`[^`]+`/.test(text)) return true;
  return false;
}

/** Additionne les compteurs de tokens d'une ligne `result` (AGY ou Claude) dans un accumulateur. */
export function accumulateResultUsage(acc, jsonObj) {
  if (!jsonObj || typeof jsonObj !== "object") return false;
  if (jsonObj.event === "result" && jsonObj.result && typeof jsonObj.result === "object") {
    const r = jsonObj.result;
    const u = r.usage ?? {};
    acc.inputTokens += Number(u.input_tokens) || 0;
    acc.outputTokens += Number(u.output_tokens) || 0;
    acc.thinkingTokens += Number(u.thinking_tokens) || 0;
    acc.cacheReadTokens += Number(u.cache_read_tokens) || 0;
    acc.turns += Number(r.num_turns) || 1;
    if (typeof r.model === "string" && r.model) acc.model = r.model;
    acc.lastResponse = typeof r.response === "string" ? r.response : acc.lastResponse;
    acc.lastFailed = r.status !== "SUCCESS";
    if (acc.lastFailed && typeof r.error === "string") acc.lastError = r.error;
    return true;
  }
  if (jsonObj.type === "result") {
    const u = jsonObj.usage ?? {};
    acc.inputTokens += Number(u.input_tokens) || 0;
    acc.outputTokens += Number(u.output_tokens) || 0;
    acc.cacheReadTokens += Number(u.cache_read_input_tokens) || 0;
    acc.cacheCreationTokens += Number(u.cache_creation_input_tokens) || 0;
    acc.turns += Number(jsonObj.num_turns) || 1;
    if (typeof jsonObj.total_cost_usd === "number") acc.costUsd += jsonObj.total_cost_usd;
    acc.lastResponse = typeof jsonObj.result === "string" ? jsonObj.result : acc.lastResponse;
    acc.lastFailed = Boolean(jsonObj.is_error);
    if (acc.lastFailed) acc.lastError = String(jsonObj.result ?? "Erreur Claude");
    return true;
  }
  return false;
}

export function agyModeArgs(permissionMode) {
  if (permissionMode === "bypassPermissions") return ["--mode", "auto", "--dangerously-skip-permissions"];
  if (permissionMode === "acceptEdits") return ["--mode", "accept-edits"];
  if (permissionMode === "plan") return ["--mode", "plan"];
  return [];
}

export function claudePermissionMode(permissionMode) {
  if (["acceptEdits", "bypassPermissions", "plan", "default"].includes(permissionMode)) return permissionMode;
  return "acceptEdits";
}

// ---------- Helpers système & Harnais d'exécution parallèle-safe ----------

function shellPath() {
  const home = os.homedir();
  return `${home}/.local/bin:${home}/.claude/local:/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? ""}`;
}

function wfScriptPath(cwd, name) {
  const local = path.join(cwd, "scripts", name);
  if (fs.existsSync(local)) return local;
  return path.join(os.homedir(), ".claude", "wf", "scripts", name);
}

function runBashScript(cwd, scriptPath, args = []) {
  if (!fs.existsSync(scriptPath)) {
    return { status: 0, stdout: "", stderr: "", skipped: true };
  }
  const res = spawnSync("bash", [scriptPath, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, PATH: shellPath() },
    maxBuffer: 8 * 1024 * 1024,
  });
  return {
    status: res.status ?? 1,
    stdout: String(res.stdout ?? ""),
    stderr: String(res.stderr ?? ""),
    skipped: false,
  };
}

function runShellCmd(cwd, cmd) {
  const res = spawnSync("bash", ["-lc", cmd], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, PATH: shellPath() },
    maxBuffer: 8 * 1024 * 1024,
  });
  return {
    status: res.status ?? 1,
    stdout: String(res.stdout ?? ""),
    stderr: String(res.stderr ?? ""),
  };
}

function runProjectTests(cwd, wfDir) {
  let vt = runBashScript(cwd, wfScriptPath(cwd, "verify-tests.sh"));
  if (vt.status === 0 && /NOTHING_VERIFIED/.test(vt.stdout)) {
    const scriptsDir = path.join(cwd, "scripts");
    if (fs.existsSync(scriptsDir) && fs.readdirSync(scriptsDir).some((f) => f.endsWith(".test.mjs"))) {
      vt = runShellCmd(cwd, "node --test scripts/*.test.mjs");
    }
  }
  return vt;
}

function createRunnerHarness(opts) {
  const startMs = Date.now();
  const convId = crypto.randomUUID();
  let stepIdx = 0;
  const activeChildren = new Set();

  const cleanup = () => {
    for (const child of activeChildren) {
      if (!child.killed) {
        try {
          child.kill("SIGTERM");
        } catch {
          /* ignore */
        }
      }
    }
  };
  process.once("SIGTERM", () => {
    cleanup();
    process.exit(143);
  });
  process.once("SIGINT", () => {
    cleanup();
    process.exit(130);
  });

  const emitJson = (obj) => {
    process.stdout.write(JSON.stringify(obj) + "\n");
  };

  const emitStepNote = (text) => {
    if (opts.engine === "agy") {
      emitJson({
        event: "step_update",
        step_update: {
          conversation_id: convId,
          step_index: ++stepIdx,
          state: "DONE",
          step_type: "agent_response",
          text_delta: text.endsWith("\n") ? text : `${text}\n`,
        },
      });
    } else {
      emitJson({
        type: "assistant",
        message: { content: [{ type: "text", text }] },
      });
    }
  };

  const rawPrompt =
    opts.promptFile && fs.existsSync(opts.promptFile) ? fs.readFileSync(opts.promptFile, "utf8") : "";

  const acc = {
    inputTokens: 0,
    outputTokens: 0,
    thinkingTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    costUsd: 0,
    turns: 0,
    model: undefined,
  };

  if (opts.engine === "agy") {
    emitJson({
      event: "init",
      conversation_id: convId,
      init: { cwd: opts.cwd, runner: "wf-runner", workflow: opts.workflow },
    });
  } else {
    emitJson({
      type: "system",
      subtype: "init",
      session_id: convId,
      cwd: opts.cwd,
    });
  }

  const wfDir = path.join(os.homedir(), ".claude", "wf", "scripts");
  const wfLog = (runLog, node, status, note) => {
    if (!runLog || opts.dryRun) return;
    runBashScript(opts.cwd, path.join(wfDir, "wf-log.sh"), [runLog, node, status, note]);
  };
  const csvAbs = path.isAbsolute(opts.ticketsCsv) ? opts.ticketsCsv : path.join(opts.cwd, opts.ticketsCsv);
  const setTicketStatus = (ticketId, status) => {
    if (!ticketId || opts.dryRun) return;
    runBashScript(opts.cwd, path.join(wfDir, "ticket-status.sh"), [ticketId, status, csvAbs]);
  };

  /** Invocation IA isolée et sûre en parallèle (`Promise.all`) : chaque appel possède son accumulateur local. */
  const invokeAi = async (promptText, roleLabel, overridePermMode) => {
    if (opts.dryRun) {
      acc.inputTokens += 1200;
      acc.outputTokens += 350;
      acc.turns += 1;
      const resp = `[DRY-RUN ${roleLabel}] OK\nVERDICT: OK`;
      return { ok: true, response: resp, error: "" };
    }

    const localAcc = {
      inputTokens: 0,
      outputTokens: 0,
      thinkingTokens: 0,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      costUsd: 0,
      turns: 0,
      model: undefined,
      lastResponse: "",
      lastFailed: false,
      lastError: "",
    };

    const env = { ...process.env, PATH: shellPath() };
    let cmdBin;
    let cmdArgs;
    let useStdin = false;

    const effPerm = overridePermMode ?? opts.permissionMode;
    if (opts.engine === "agy") {
      cmdBin = opts.bin?.trim() || "agy";
      cmdArgs = [
        "--output-format",
        "stream-json",
        "--disable-slash-commands",
        ...agyModeArgs(effPerm),
        `-p=${promptText}`,
      ];
    } else {
      cmdBin = opts.bin?.trim() || "claude";
      cmdArgs = [
        "-p",
        "--output-format",
        "stream-json",
        "--verbose",
        "--permission-mode",
        claudePermissionMode(effPerm),
      ];
      useStdin = true;
    }

    return await new Promise((resolve) => {
      const child = spawn(cmdBin, cmdArgs, {
        cwd: opts.cwd,
        env,
        stdio: ["pipe", "pipe", "pipe"],
      });
      activeChildren.add(child);

      if (useStdin) {
        child.stdin.write(promptText);
      }
      child.stdin.end();

      let stdoutBuf = "";
      let stderrBuf = "";

      child.stdout.on("data", (chunk) => {
        stdoutBuf += chunk.toString("utf8");
        let nl;
        while ((nl = stdoutBuf.indexOf("\n")) >= 0) {
          const line = stdoutBuf.slice(0, nl).trim();
          stdoutBuf = stdoutBuf.slice(nl + 1);
          if (!line) continue;
          let parsed = null;
          try {
            parsed = JSON.parse(line);
          } catch {
            continue;
          }
          if (parsed?.event === "init" || (parsed?.type === "system" && parsed?.subtype === "init")) {
            if (typeof parsed?.model === "string") localAcc.model = parsed.model;
            continue;
          }
          if (accumulateResultUsage(localAcc, parsed)) {
            continue;
          }
          process.stdout.write(line + "\n");
        }
      });

      child.stderr.on("data", (chunk) => {
        const txt = chunk.toString("utf8");
        stderrBuf += txt;
        for (const l of txt.split("\n").map((s) => s.trim()).filter(Boolean)) {
          emitJson({ type: "stderr", text: l });
        }
      });

      child.on("close", (code) => {
        activeChildren.delete(child);
        acc.inputTokens += localAcc.inputTokens;
        acc.outputTokens += localAcc.outputTokens;
        acc.thinkingTokens += localAcc.thinkingTokens;
        acc.cacheReadTokens += localAcc.cacheReadTokens;
        acc.cacheCreationTokens += localAcc.cacheCreationTokens;
        acc.costUsd += localAcc.costUsd;
        acc.turns += localAcc.turns;
        if (localAcc.model) acc.model = localAcc.model;

        const autoDenied = /jetski: no output produced|auto-denied/i.test(stderrBuf);
        const ok = code === 0 && !localAcc.lastFailed && !autoDenied;
        const err = !ok
          ? localAcc.lastError || (autoDenied ? stderrBuf.trim().slice(0, 280) : `Code de sortie ${code ?? "inconnu"}`)
          : "";
        resolve({ ok, response: localAcc.lastResponse, error: err });
      });
    });
  };

  const emitFinalResult = (finalOk, finalReport, stopError) => {
    const durSec = Math.max(1, (Date.now() - startMs) / 1000);
    if (opts.engine === "agy") {
      emitJson({
        event: "result",
        result: {
          conversation_id: convId,
          status: finalOk ? "SUCCESS" : "ERROR",
          ...(finalOk ? {} : { error: stopError || "Échec du workflow scripté" }),
          response: finalReport,
          duration_seconds: durSec,
          num_turns: Math.max(1, acc.turns),
          ...(acc.model ? { model: acc.model } : {}),
          usage: {
            input_tokens: acc.inputTokens,
            output_tokens: acc.outputTokens,
            thinking_tokens: acc.thinkingTokens,
            cache_read_tokens: acc.cacheReadTokens,
            total_tokens: acc.inputTokens + acc.outputTokens,
          },
        },
      });
    } else {
      emitJson({
        type: "result",
        subtype: finalOk ? "success" : "error",
        session_id: convId,
        is_error: !finalOk,
        result: finalOk ? finalReport : stopError || finalReport,
        duration_ms: Math.round(durSec * 1000),
        num_turns: Math.max(1, acc.turns),
        total_cost_usd: acc.costUsd,
        usage: {
          input_tokens: acc.inputTokens,
          output_tokens: acc.outputTokens,
          cache_read_input_tokens: acc.cacheReadTokens,
          cache_creation_input_tokens: acc.cacheCreationTokens,
        },
      });
    }
  };

  return { rawPrompt, acc, wfDir, emitStepNote, wfLog, setTicketStatus, invokeAi, emitFinalResult };
}

// ---------- Exécution déterministe de `/wf-pulse` ----------

export async function runWfPulse(opts) {
  const h = createRunnerHarness(opts);
  const { rawPrompt, acc, wfDir, emitStepNote, wfLog, setTicketStatus, invokeAi, emitFinalResult } = h;

  let runLog = "";
  if (!opts.dryRun) {
    const pre = runBashScript(opts.cwd, wfScriptPath(opts.cwd, "pre-scout.sh"), [opts.ticket, "pulse"]);
    const m = pre.stdout.match(/RUN_LOG:\s*(\S+)/);
    if (m?.[1]) runLog = m[1].trim();
    if (runLog) {
      const ticketFile = runLog.replace(/\.md$/, ".ticket");
      if (opts.ticket && !fs.existsSync(path.join(opts.cwd, ticketFile))) {
        fs.writeFileSync(path.join(opts.cwd, ticketFile), `${opts.ticket}\n`);
      }
      const firstLine = rawPrompt.split("\n").find((l) => l.trim()) ?? opts.ticket;
      runBashScript(opts.cwd, path.join(wfDir, "wf-decision.sh"), [runLog, "PROMPT", firstLine.slice(0, 220)]);
      wfLog(runLog, "pre_scout", "OK", `Carnet initialisé (${runLog}) par wf-runner à 0 token.`);
    }
  } else {
    runLog = "docs/runs/run-dry.md";
  }
  emitStepNote(`⚙ [Runner 0 token] pre_scout terminé (${runLog || "sans carnet"}).`);

  const skipScout = hasExplicitP1Scope(rawPrompt);
  if (skipScout) {
    wfLog(runLog, "code_scout", "SKIP", "Périmètre P1 fourni dans le prompt (proximité graphe) — exploration sautée (0 token).");
    emitStepNote("⏭ [Runner 0 token] code_scout sauté (fichiers P1 déjà injectés).");
  } else {
    wfLog(runLog, "code_scout", "SKIP", "Exploration intégrée directement dans la passe codeur pour éviter un tour complet.");
  }

  if (!opts.dryRun) {
    const mr = runBashScript(opts.cwd, path.join(wfDir, "model-router.sh"), [
      "--workflow",
      "pulse",
      "--signals-from-git",
      "--prompt",
      opts.ticket || "pulse",
    ]);
    const tierMatch = mr.stdout.match(/TIER=(\S+)/);
    wfLog(runLog, "model_router", "OK", `Routage déterministe (${tierMatch?.[1] ?? "standard"}) à 0 token.`);
  }

  let attempt = 0;
  let retryFeedback = "";
  let finalOk = false;
  let stopError = "";
  let coderSummary = "";

  while (attempt <= opts.maxRetries) {
    attempt++;
    wfLog(runLog, "coder_hydrogen", "START", `Passe d'implémentation #${attempt} (${opts.engine}).`);
    emitStepNote(`🤖 [Runner → ${opts.engine.toUpperCase()}] coder_hydrogen (essai ${attempt}/${opts.maxRetries + 1})…`);

    const coderRes = await invokeAi(buildCoderPrompt(rawPrompt, retryFeedback), "coder_hydrogen");
    if (!coderRes.ok) {
      wfLog(runLog, "coder_hydrogen", "FAIL", `Échec moteur IA : ${coderRes.error}`);
      stopError = `Échec coder_hydrogen : ${coderRes.error}`;
      break;
    }
    coderSummary = coderRes.response.trim();
    wfLog(runLog, "coder_hydrogen", "OK", `Code appliqué (essai ${attempt}).`);

    if (opts.dryRun) {
      finalOk = true;
      break;
    }

    const vf = runBashScript(opts.cwd, wfScriptPath(opts.cwd, "verify-fast.sh"));
    if (vf.status !== 0) {
      const errOut = `${vf.stdout}\n${vf.stderr}`.trim().slice(-2500);
      wfLog(runLog, "check_fast", "FAIL", "Échec typecheck / lint.");
      emitStepNote(`❌ [Runner 0 token] check_fast en échec (essai ${attempt}).`);
      if (attempt <= opts.maxRetries) {
        retryFeedback = `verify-fast.sh a échoué :\n${errOut}`;
        continue;
      }
      stopError = `verify-fast.sh en échec après ${attempt} essai(s) :\n${errOut.slice(0, 400)}`;
      break;
    }
    wfLog(runLog, "check_fast", "OK", "Typecheck et vérifications rapides au vert (0 token).");
    emitStepNote("✅ [Runner 0 token] check_fast OK.");

    runBashScript(opts.cwd, wfScriptPath(opts.cwd, "format-fix.sh"));
    wfLog(runLog, "format_fix", "OK", "Formatage vérifié (0 token).");

    const gd = runBashScript(opts.cwd, path.join(wfDir, "guard.sh"), ["pulse"]);
    if (gd.status === 2) {
      const msg = `${gd.stdout}\n${gd.stderr}`.trim();
      wfLog(runLog, "guard", "BLOCK", "Périmètre pulse dépassé (>3 fichiers, >120 lignes ou zone sensible).");
      stopError = `Garde-fou périmètre dépassé (guard rc=2) — relancer en /wf-cycle :\n${msg.slice(0, 350)}`;
      break;
    }
    if (gd.status !== 0) {
      const msg = `${gd.stdout}\n${gd.stderr}`.trim();
      wfLog(runLog, "guard", "FAIL", "Violation garde-fou corrigible.");
      if (attempt <= opts.maxRetries) {
        retryFeedback = `guard.sh pulse a échoué :\n${msg}`;
        continue;
      }
      stopError = `guard.sh en échec après ${attempt} essai(s) :\n${msg.slice(0, 350)}`;
      break;
    }
    wfLog(runLog, "guard", "OK", "Périmètre et garde-fous respectés (0 token).");
    const reviewerRequired = /wf-neon-reviewer requis/i.test(gd.stdout);

    const vt = runProjectTests(opts.cwd, wfDir);
    if (vt.status !== 0) {
      const errOut = `${vt.stdout}\n${vt.stderr}`.trim().slice(-2500);
      wfLog(runLog, "run_tests", "FAIL", "Échec des tests automatisés.");
      emitStepNote(`❌ [Runner 0 token] run_tests en échec (essai ${attempt}).`);
      if (attempt <= opts.maxRetries) {
        retryFeedback = `Les tests ont échoué :\n${errOut}`;
        continue;
      }
      stopError = `Tests en échec après ${attempt} essai(s) :\n${errOut.slice(0, 400)}`;
      break;
    }
    wfLog(runLog, "run_tests", "OK", "Tests automatisés au vert (0 token).");
    emitStepNote("✅ [Runner 0 token] guard & run_tests OK.");

    if (reviewerRequired) {
      const diff = runShellCmd(opts.cwd, "git diff HEAD").stdout;
      wfLog(runLog, "neon_reviewer", "START", "Revue ciblée requise par guard (>60 lignes ou API).");
      emitStepNote("🔍 [Runner] Revue de code ciblée (exigée par guard)…");
      const rev = await invokeAi(buildReviewerPrompt(rawPrompt, diff), "neon_reviewer", "plan");
      if (rev.ok && /VERDICT:\s*FAIL/i.test(rev.response)) {
        wfLog(runLog, "neon_reviewer", "FAIL", "Défaut signalé par la revue.");
        if (attempt <= opts.maxRetries) {
          retryFeedback = `La revue de code a refusé le diff :\n${rev.response}`;
          continue;
        }
        stopError = `Revue de code en échec :\n${rev.response.slice(0, 400)}`;
        break;
      }
      wfLog(runLog, "neon_reviewer", "OK", "Diff validé par la revue.");
    } else {
      wfLog(runLog, "neon_reviewer", "SKIP", "Diff compact sans changement d'API (0 token).");
    }

    finalOk = true;
    break;
  }

  let metricsTable = "";
  let shipNote = "";
  if (!opts.dryRun && runLog) {
    const met = runBashScript(opts.cwd, path.join(wfDir, "run-metrics.sh"), [runLog, "pulse", "--drift", "0"]);
    metricsTable = met.stdout.trim();
    wfLog(runLog, "metrics", "OK", "Métriques calculées à 0 token.");
  }

  if (!finalOk) {
    setTicketStatus(opts.ticket, "failed");
  } else {
    setTicketStatus(opts.ticket, "review");
    if (!opts.dryRun && opts.runMode === "auto" && runLog) {
      const ship = runBashScript(opts.cwd, path.join(wfDir, "ship.sh"), [runLog, "--auto"]);
      if (ship.status === 0) {
        shipNote = ship.stdout.trim() || "Livraison automatique effectuée (`ship.sh --auto`).";
      } else {
        shipNote = "Livraison auto suspendue par garde-fou — en attente de validation humaine.";
      }
    } else {
      wfLog(runLog, "validation_finale", "START", "En attente de validation humaine dans PulseDeck.");
      shipNote = "En attente de validation humaine dans PulseDeck (✓ VALIDER).";
    }
  }

  const diffStat = opts.dryRun ? "(dry-run)" : runShellCmd(opts.cwd, "git status --short").stdout.trim();
  const finalReport = [
    `### Pulse Runner Scripté — \`${opts.ticket || "pulse"}\` (${finalOk ? "✅ Succès" : "❌ Échec"})`,
    runLog ? `- **Carnet :** \`${runLog}\`` : "",
    `- **Appels IA :** ${acc.turns} passe(s) ciblée(s) · **Plomberie :** exécutée en code à **0 token**`,
    shipNote ? `- **Livraison :** ${shipNote}` : "",
    coderSummary ? `\n#### Changements appliqués\n${coderSummary}` : "",
    diffStat ? `\n#### État Git\n\`\`\`\n${diffStat}\n\`\`\`` : "",
    metricsTable ? `\n#### Qualité du run\n${metricsTable}` : "",
    stopError ? `\n#### Erreur\n${stopError}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  emitFinalResult(finalOk, finalReport, stopError);
  return { ok: finalOk, exitCode: finalOk ? 0 : 1, report: finalReport, usage: acc };
}

// ---------- Exécution déterministe de `/wf-cycle` (avec vagues parallèles P1) ----------

function ensureCycleBranch(cwd, cycleId, cycleTitle) {
  const cur = runShellCmd(cwd, "git branch --show-current").stdout.trim();
  if (!["main", "master", "develop", ""].includes(cur)) return cur;
  const slug =
    String(cycleTitle || cycleId)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 38) || "cycle";
  const branch = `feat/${String(cycleId || "cycle").toLowerCase()}-${slug}`;
  const sw = runShellCmd(cwd, `git switch -c ${branch} 2>/dev/null || git switch ${branch}`);
  return sw.status === 0 ? branch : cur;
}

function commitWaveChanges(cwd, baseFilesSet, wave, runLog) {
  const statusRes = runShellCmd(
    cwd,
    "(git diff --name-only HEAD; git ls-files --others --exclude-standard) | sort -u",
  );
  const changed = statusRes.stdout
    .split("\n")
    .map((s) => s.trim())
    .filter((f) => f && !f.startsWith("docs/runs/") && !f.startsWith(".pulsesdeck/") && !baseFilesSet.has(f));
  if (changed.length === 0) return null;

  const quoted = changed.map((f) => `'${f.replace(/'/g, "'\\''")}'`).join(" ");
  runShellCmd(cwd, `git add -- ${quoted}`);
  const diffCached = runShellCmd(cwd, "git diff --cached --quiet");
  if (diffCached.status === 0) return null;

  const ids = wave.map((p) => p.id).join("+");
  const titles = wave.map((p) => p.title).join(" & ").slice(0, 72);
  const subj = `feat(${ids}): ${titles}`.replace(/'/g, "'\\''");
  const cRes = runShellCmd(cwd, `git commit -q -m '${subj}' -m 'Run: ${runLog}'`);
  if (cRes.status !== 0) return null;
  return runShellCmd(cwd, "git rev-parse --short HEAD").stdout.trim();
}

export async function runWfCycle(opts) {
  const h = createRunnerHarness(opts);
  const { rawPrompt, acc, wfDir, emitStepNote, wfLog, setTicketStatus, invokeAi, emitFinalResult } = h;

  const csvAbs = path.isAbsolute(opts.ticketsCsv) ? opts.ticketsCsv : path.join(opts.cwd, opts.ticketsCsv);
  const csvRows = fs.existsSync(csvAbs) ? parseTicketsCsv(fs.readFileSync(csvAbs, "utf8")) : [];
  const cycleRow = csvRows.find((r) => (r.id ?? "").trim() === opts.ticket);
  const childRows = csvRows.filter(
    (r) =>
      (r.parent ?? "").trim() === opts.ticket &&
      ["pulse", "bug"].includes((r.type ?? "pulse").trim().toLowerCase()),
  );

  // Cas cycle sans pulses enfants : passe de découpe uniquement, puis arrêt pour validation du plan.
  if (childRows.length === 0) {
    emitStepNote(`📋 [Runner Cycle] Aucune pulse enfant pour ${opts.ticket} — lancement de la passe de découpe…`);
    const planRes = await invokeAi(rawPrompt.replace(/^\s*\/wf-[a-z0-9_-]+\s+/i, ""), "planner_neon");
    const report = planRes.ok
      ? `### Cycle Runner — Planification \`${opts.ticket}\`\n\n${planRes.response}`
      : `### Cycle Runner — Échec planification \`${opts.ticket}\`\n\n${planRes.error}`;
    emitFinalResult(planRes.ok, report, planRes.error);
    return { ok: planRes.ok, exitCode: planRes.ok ? 0 : 1, report, usage: acc };
  }

  const todoPulses = childRows
    .filter((r) => (r.status ?? "").trim().toLowerCase() !== "done")
    .map((r, idx) => {
      const deps = String(r.links ?? "")
        .split(";")
        .map((s) => s.trim())
        .filter((s) => s.startsWith("depends_on:"))
        .map((s) => s.slice("depends_on:".length).trim())
        .filter(Boolean);
      return {
        id: r.id.trim(),
        title: (r.title ?? "").trim(),
        description: r.description ?? "",
        order: Number(r.order) || idx + 1,
        dependsOn: deps,
        p1Files: extractPulseP1Files(r),
      };
    });

  const cycleDesc = `${cycleRow?.description ?? ""}\n${rawPrompt}`;
  const waves = planParallelWaves(todoPulses, opts.maxParallel, cycleDesc);

  let runLog = "";
  const baseFilesSet = new Set();
  let cycleBranch = "(dry-run)";
  let startSha = "HEAD";

  if (!opts.dryRun) {
    cycleBranch = ensureCycleBranch(opts.cwd, opts.ticket, cycleRow?.title ?? opts.ticket);
    startSha = runShellCmd(opts.cwd, "git rev-parse HEAD").stdout.trim() || "HEAD";
    const pre = runBashScript(opts.cwd, wfScriptPath(opts.cwd, "pre-scout.sh"), [opts.ticket, "cycle"]);
    const m = pre.stdout.match(/RUN_LOG:\s*(\S+)/);
    if (m?.[1]) runLog = m[1].trim();
    if (runLog) {
      const ticketFile = runLog.replace(/\.md$/, ".ticket");
      if (opts.ticket && !fs.existsSync(path.join(opts.cwd, ticketFile))) {
        fs.writeFileSync(path.join(opts.cwd, ticketFile), `${opts.ticket}\n`);
      }
      const baseFile = path.join(opts.cwd, runLog.replace(/\.md$/, ".base"));
      if (fs.existsSync(baseFile)) {
        for (const l of fs.readFileSync(baseFile, "utf8").split("\n").map((s) => s.trim()).filter(Boolean)) {
          baseFilesSet.add(l);
        }
      }
      const firstLine = rawPrompt.split("\n").find((l) => l.trim()) ?? opts.ticket;
      runBashScript(opts.cwd, path.join(wfDir, "wf-decision.sh"), [runLog, "PROMPT", firstLine.slice(0, 220)]);
      wfLog(runLog, "pre_scout", "OK", `Cycle sur branche ${cycleBranch} (${runLog}) à 0 token.`);
    }
  } else {
    runLog = "docs/runs/run-cycle-dry.md";
  }

  const wavePlanStr = waves
    .map((w, i) => `Vague ${i + 1}: [${w.map((p) => p.id).join(" ∥ ")}]`)
    .join(" → ");
  wfLog(runLog, "code_scout", "SKIP", "Proximité P1 extraite des pulses enfants à 0 token.");
  wfLog(runLog, "arch_gate", "OK", `Ordonnanceur anti-collision P1 (max=${opts.maxParallel}) : ${wavePlanStr}`);
  emitStepNote(`⚡ [Runner Cycle 0 token] ${todoPulses.length} pulse(s) planifiée(s) en ${waves.length} vague(s) : ${wavePlanStr}`);

  let finalOk = true;
  let stopError = "";
  const waveReports = [];

  for (let wi = 0; wi < waves.length; wi++) {
    const wave = waves[wi];
    const waveLabel = wave.map((p) => p.id).join(" + ");
    for (const p of wave) setTicketStatus(p.id, "running");
    wfLog(runLog, "coder1", "START", `Vague ${wi + 1}/${waves.length} (${waveLabel}) — ${wave.length > 1 ? "PARALLÈLE" : "série"}.`);
    emitStepNote(
      `🚀 [Vague ${wi + 1}/${waves.length}] Lancement ${wave.length > 1 ? `en PARALLÈLE (${wave.length} agents)` : "en série"} : ${waveLabel}…`,
    );

    const results = await Promise.all(
      wave.map((p) => {
        const peers = wave.filter((other) => other.id !== p.id);
        return invokeAi(buildCyclePulsePrompt(rawPrompt, p, peers), p.id);
      }),
    );

    const failedIdx = results.findIndex((r) => !r.ok);
    if (failedIdx >= 0) {
      const badPulse = wave[failedIdx];
      const badRes = results[failedIdx];
      setTicketStatus(badPulse.id, "failed");
      wfLog(runLog, "coder1", "FAIL", `Échec sur ${badPulse.id} : ${badRes.error}`);
      stopError = `Échec de ${badPulse.id} dans la vague ${wi + 1} : ${badRes.error}`;
      finalOk = false;
      break;
    }

    // Vérification & boucle de réparation bornée sur la vague (0 token si vert du premier coup)
    if (!opts.dryRun) {
      let waveVerified = false;
      let fixAttempt = 0;
      while (fixAttempt <= opts.maxRetries) {
        const vf = runBashScript(opts.cwd, wfScriptPath(opts.cwd, "verify-fast.sh"));
        if (vf.status !== 0) {
          const errOut = `${vf.stdout}\n${vf.stderr}`.trim().slice(-2500);
          wfLog(runLog, "check1", "FAIL", `Vague ${wi + 1} : échec verify-fast.`);
          if (fixAttempt < opts.maxRetries) {
            fixAttempt++;
            emitStepNote(`🔧 [Vague ${wi + 1}] Correction automatique typecheck/lint (essai ${fixAttempt}/${opts.maxRetries})…`);
            const fixRes = await invokeAi(
              buildCoderPrompt(`Corrige les erreurs de compilation introduites par la vague (${waveLabel}).`, errOut),
              `fix-wave-${wi + 1}`,
            );
            if (!fixRes.ok) break;
            continue;
          }
          stopError = `verify-fast en échec sur la vague ${wi + 1} (${waveLabel}) :\n${errOut.slice(0, 400)}`;
          break;
        }

        runBashScript(opts.cwd, wfScriptPath(opts.cwd, "format-fix.sh"));
        const vt = runProjectTests(opts.cwd, wfDir);
        if (vt.status !== 0) {
          const errOut = `${vt.stdout}\n${vt.stderr}`.trim().slice(-2500);
          wfLog(runLog, "run_tests", "FAIL", `Vague ${wi + 1} : échec des tests.`);
          if (fixAttempt < opts.maxRetries) {
            fixAttempt++;
            emitStepNote(`🔧 [Vague ${wi + 1}] Correction automatique des tests (essai ${fixAttempt}/${opts.maxRetries})…`);
            const fixRes = await invokeAi(
              buildCoderPrompt(`Corrige l'échec des tests introduit par la vague (${waveLabel}).`, errOut),
              `fix-tests-${wi + 1}`,
            );
            if (!fixRes.ok) break;
            continue;
          }
          stopError = `Tests en échec sur la vague ${wi + 1} (${waveLabel}) :\n${errOut.slice(0, 400)}`;
          break;
        }

        waveVerified = true;
        break;
      }

      if (!waveVerified) {
        for (const p of wave) setTicketStatus(p.id, "failed");
        finalOk = false;
        break;
      }
    }

    const sha = opts.dryRun ? "drysha" : commitWaveChanges(opts.cwd, baseFilesSet, wave, runLog);
    for (const p of wave) setTicketStatus(p.id, "done");
    wfLog(runLog, "coder1", "OK", `Vague ${wi + 1} (${waveLabel}) validée${sha ? ` — commit ${sha}` : ""}.`);
    wfLog(runLog, "check1", "OK", `Vérifs & tests de la vague ${wi + 1} au vert (0 token).`);
    emitStepNote(`✅ [Vague ${wi + 1}/${waves.length}] ${waveLabel} → done${sha ? ` (commit ${sha})` : ""}.`);

    wave.forEach((p, idx) => {
      waveReports.push(`- **\`${p.id}\` — ${p.title}** (${sha ? `commit \`${sha}\`` : "sans diff"}) : ${results[idx].response.trim().slice(0, 260)}`);
    });
  }

  // --- Clôture & Audit global du cycle ---
  if (finalOk && !opts.dryRun) {
    const gd = runBashScript(opts.cwd, path.join(wfDir, "guard.sh"), ["cycle", startSha]);
    wfLog(runLog, "guard", gd.status === 0 ? "OK" : "FAIL", "Garde-fous globaux du cycle vérifiés (0 token).");

    const as = runBashScript(opts.cwd, wfScriptPath(opts.cwd, "audit-static.sh"));
    wfLog(runLog, "audit_static", as.status === 0 ? "OK" : "FAIL", "Audit statique exécuté (0 token).");

    const cycleDiff = runShellCmd(opts.cwd, `git diff ${startSha}..HEAD`).stdout;
    if (cycleDiff.trim()) {
      wfLog(runLog, "neon_reviewer", "START", "Revue globale du diff du cycle.");
      emitStepNote("🔍 [Runner Cycle] Revue finale sur le diff consolidé du cycle…");
      const rev = await invokeAi(buildReviewerPrompt(rawPrompt, cycleDiff), "cycle_reviewer", "plan");
      if (rev.ok && /VERDICT:\s*FAIL/i.test(rev.response)) {
        wfLog(runLog, "neon_reviewer", "FAIL", "Points signalés par la revue globale.");
        emitStepNote("🔧 [Runner Cycle] Application des correctifs demandés par la revue…");
        const fix = await invokeAi(buildCoderPrompt(rawPrompt, rev.response), "cycle_review_fix");
        if (fix.ok) {
          const vf = runBashScript(opts.cwd, wfScriptPath(opts.cwd, "verify-fast.sh"));
          const vt = runProjectTests(opts.cwd, wfDir);
          if (vf.status === 0 && vt.status === 0) {
            commitWaveChanges(opts.cwd, baseFilesSet, [{ id: opts.ticket, title: "correctifs revue" }], runLog);
            wfLog(runLog, "neon_reviewer", "OK", "Correctifs revue appliqués et vérifiés.");
          } else {
            finalOk = false;
            stopError = "Échec des vérifications après correctifs de revue.";
          }
        }
      } else {
        wfLog(runLog, "neon_reviewer", "OK", "Diff global du cycle validé.");
      }
    } else {
      wfLog(runLog, "neon_reviewer", "SKIP", "Aucun diff code sur le cycle (0 token).");
    }
  }

  let metricsTable = "";
  let shipNote = "";
  if (!opts.dryRun && runLog) {
    const met = runBashScript(opts.cwd, path.join(wfDir, "run-metrics.sh"), [runLog, "cycle", "--drift", "0"]);
    metricsTable = met.stdout.trim();
    wfLog(runLog, "metrics", "OK", "Métriques du cycle calculées à 0 token.");
  }

  if (!finalOk) {
    setTicketStatus(opts.ticket, "failed");
  } else {
    setTicketStatus(opts.ticket, "review");
    if (!opts.dryRun && opts.runMode === "auto" && runLog) {
      const ship = runBashScript(opts.cwd, path.join(wfDir, "ship.sh"), [runLog, "--auto"]);
      if (ship.status === 0) {
        shipNote = ship.stdout.trim() || "Cycle livré automatiquement (`ship.sh --auto`).";
      } else {
        shipNote = `Branche \`${cycleBranch}\` prête — livraison en attente de validation humaine.`;
      }
    } else {
      wfLog(runLog, "validation_finale", "START", "Cycle prêt pour Gate Review dans PulseDeck.");
      shipNote = `Branche \`${cycleBranch}\` prête — en attente de validation humaine (Gate Review / ✓ VALIDER).`;
    }
  }

  const finalReport = [
    `### Cycle Runner Scripté — \`${opts.ticket || "cycle"}\` (${finalOk ? "✅ Succès" : "❌ Échec"})`,
    runLog ? `- **Carnet :** \`${runLog}\` · **Branche :** \`${cycleBranch}\`` : "",
    `- **Ordonnancement :** ${todoPulses.length} pulse(s) en ${waves.length} vague(s) (${wavePlanStr})`,
    `- **Appels IA :** ${acc.turns} passe(s) ciblée(s) · **Plomberie & Vérifs :** **0 token**`,
    shipNote ? `- **Livraison :** ${shipNote}` : "",
    waveReports.length ? `\n#### Pulses réalisées\n${waveReports.join("\n")}` : "",
    metricsTable ? `\n#### Qualité du run\n${metricsTable}` : "",
    stopError ? `\n#### Erreur\n${stopError}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  emitFinalResult(finalOk, finalReport, stopError);
  return { ok: finalOk, exitCode: finalOk ? 0 : 1, report: finalReport, usage: acc, waves };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const opts = parseArgs(process.argv.slice(2));
  const runner = opts.workflow === "wf-cycle" ? runWfCycle(opts) : runWfPulse(opts);
  runner
    .then((r) => process.exit(r.exitCode))
    .catch((err) => {
      process.stderr.write(`wf-runner fatal: ${err instanceof Error ? err.message : String(err)}\n`);
      process.exit(1);
    });
}
