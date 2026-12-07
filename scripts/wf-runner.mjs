#!/usr/bin/env node
/**
 * Runner déterministe pour `/wf-pulse` (0 token sur toute la plomberie).
 *
 * Exécute en code toutes les étapes mécaniques (pre-scout, gating/proximité, model-router,
 * verify-fast, format-fix, guard, verify-tests, run-metrics, ticket-status, ship) et n'invoque
 * le moteur IA (AGY ou Claude Code) QUE pour l'écriture du code (`coder_hydrogen`) — et la revue
 * (`neon_reviewer`) uniquement si `guard.sh` l'exige.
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
    cwd: process.cwd(),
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
    else if (a === "--cwd") opts.cwd = next();
    else if (a === "--max-retries") opts.maxRetries = Math.max(0, Number(next()) || 2);
    else if (a === "--dry-run") opts.dryRun = true;
  }
  return opts;
}

/** Retire le préfixe `/wf-*` et ajoute la consigne stricte du runner déterministe. */
export function buildCoderPrompt(rawPrompt, retryFeedback = "") {
  const stripped = String(rawPrompt ?? "").replace(/^\s*\/wf-[a-z0-9_-]+\s+/i, "").trim();
  const parts = [
    stripped,
    [
      "## Mode Runner Scripté (OBLIGATOIRE)",
      "L'orchestration du workflow (`docs/runs/`, `wf-log.sh`, `wf-decision.sh`, `ticket-status.sh`, `verify-fast.sh`, `format-fix.sh`, `guard.sh`, `verify-tests.sh`, `run-metrics.sh`, `ship.sh`, commit et PR) est exécutée automatiquement par le runner déterministe APRÈS ton intervention.",
      "- NE LANCE AUCUN script `~/.claude/wf/scripts/*`, ni `git commit`, ni `git push`, ni modification de `.pulsesdeck/tickets/tickets.csv`.",
      "- Ne lis pas `.pulsesdeck/tickets/tickets.csv` en entier : tout le contexte du ticket est déjà ci-dessus.",
      "- Lis uniquement les plages utiles des fichiers P1/P2 (en un seul tour si possible), applique les modifications demandées, puis résume tes changements en 3 à 5 lignes.",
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

/** Construit le prompt minimal de revue de code quand `guard.sh` l'exige. */
export function buildReviewerPrompt(rawPrompt, diffText) {
  const stripped = String(rawPrompt ?? "").replace(/^\s*\/wf-[a-z0-9_-]+\s+/i, "").trim();
  return [
    "Tu es `wf-neon-reviewer` en mode lecture seule (ne modifie aucun fichier, ne lance aucun script wf-*).",
    "Vérifie uniquement les bugs réels, régressions de typage/logique ou violations des contraintes du ticket sur ce diff.",
    "",
    "### Contexte du ticket",
    stripped.slice(0, 2500),
    "",
    "### Diff à relire",
    "```diff",
    diffText.slice(0, 12000),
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

export async function runWfPulse(opts) {
  const startMs = Date.now();
  const convId = crypto.randomUUID();
  let stepIdx = 0;
  let activeChild = null;

  const cleanup = () => {
    if (activeChild && !activeChild.killed) {
      try {
        activeChild.kill("SIGTERM");
      } catch {
        /* ignore */
      }
    }
  };
  process.on("SIGTERM", () => {
    cleanup();
    process.exit(143);
  });
  process.on("SIGINT", () => {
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

  const rawPrompt = opts.promptFile && fs.existsSync(opts.promptFile)
    ? fs.readFileSync(opts.promptFile, "utf8")
    : "";

  const acc = {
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
  const ticketStatus = (status) => {
    if (!opts.ticket || opts.dryRun) return;
    runBashScript(opts.cwd, path.join(wfDir, "ticket-status.sh"), [opts.ticket, status]);
  };

  // --- 1. pre_scout (0 token) ---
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

  // --- 2. code_scout : sauté à 0 token si P1 déjà présent ---
  const skipScout = hasExplicitP1Scope(rawPrompt);
  if (skipScout) {
    wfLog(runLog, "code_scout", "SKIP", "Périmètre P1 fourni dans le prompt (proximité graphe) — exploration sautée (0 token).");
    emitStepNote("⏭ [Runner 0 token] code_scout sauté (fichiers P1 déjà injectés).");
  } else {
    wfLog(runLog, "code_scout", "SKIP", "Exploration intégrée directement dans la passe codeur pour éviter un tour complet.");
  }

  // --- 3. model_router (0 token) ---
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

  /** Appelle le CLI IA (AGY ou Claude) une fois en stream-json et relaie les événements d'outils. */
  const invokeAi = async (promptText, roleLabel) => {
    if (opts.dryRun) {
      acc.inputTokens += 1200;
      acc.outputTokens += 350;
      acc.turns += 1;
      acc.lastResponse = `[DRY-RUN ${roleLabel}] OK\nVERDICT: OK`;
      acc.lastFailed = false;
      return { ok: true, response: acc.lastResponse, error: "" };
    }

    const tmpFile = path.join(os.tmpdir(), `pulsedeck-runner-${crypto.randomUUID()}.md`);
    fs.writeFileSync(tmpFile, promptText, "utf8");

    const env = { ...process.env, PATH: shellPath() };
    let cmdBin;
    let cmdArgs;
    let useStdin = false;

    if (opts.engine === "agy") {
      cmdBin = opts.bin?.trim() || "agy";
      cmdArgs = [
        "--output-format",
        "stream-json",
        "--disable-slash-commands",
        ...agyModeArgs(opts.permissionMode),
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
        claudePermissionMode(opts.permissionMode),
      ];
      useStdin = true;
    }

    acc.lastFailed = false;
    acc.lastError = "";

    return await new Promise((resolve) => {
      const child = spawn(cmdBin, cmdArgs, {
        cwd: opts.cwd,
        env,
        stdio: ["pipe", "pipe", "pipe"],
      });
      activeChild = child;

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
          // Intercepte les init/result des sous-appels pour n'émettre qu'un seul résultat consolidé à la fin.
          if (parsed?.event === "init" || (parsed?.type === "system" && parsed?.subtype === "init")) {
            if (typeof parsed?.model === "string") acc.model = parsed.model;
            continue;
          }
          if (accumulateResultUsage(acc, parsed)) {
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
        activeChild = null;
        try {
          fs.unlinkSync(tmpFile);
        } catch {
          /* ignore */
        }
        const autoDenied = /jetski: no output produced|auto-denied/i.test(stderrBuf);
        const ok = code === 0 && !acc.lastFailed && !autoDenied;
        const err = !ok
          ? acc.lastError || (autoDenied ? stderrBuf.trim().slice(0, 280) : `Code de sortie ${code ?? "inconnu"}`)
          : "";
        resolve({ ok, response: acc.lastResponse, error: err });
      });
    });
  };

  // --- 4..9. Boucle bornée coder_hydrogen -> verify_fast -> format_fix -> guard -> run_tests (-> reviewer) ---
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

    // 5. verify-fast (0 token)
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

    // 6. format-fix (0 token)
    runBashScript(opts.cwd, wfScriptPath(opts.cwd, "format-fix.sh"));
    wfLog(runLog, "format_fix", "OK", "Formatage vérifié (0 token).");

    // 7. guard (0 token)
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

    // 8. verify-tests (0 token) — avec fallback sur `node --test scripts/*.test.mjs` si NOTHING_VERIFIED
    let vt = runBashScript(opts.cwd, wfScriptPath(opts.cwd, "verify-tests.sh"));
    if (vt.status === 0 && /NOTHING_VERIFIED/.test(vt.stdout)) {
      const scriptsDir = path.join(opts.cwd, "scripts");
      if (fs.existsSync(scriptsDir) && fs.readdirSync(scriptsDir).some((f) => f.endsWith(".test.mjs"))) {
        vt = runShellCmd(opts.cwd, "node --test scripts/*.test.mjs");
      }
    }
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

    // 9. neon_reviewer (uniquement si exigé par guard.sh)
    if (reviewerRequired) {
      const diff = runShellCmd(opts.cwd, "git diff HEAD").stdout;
      wfLog(runLog, "neon_reviewer", "START", "Revue ciblée requise par guard (>60 lignes ou API).");
      emitStepNote("🔍 [Runner] Revue de code ciblée (exigée par guard)…");
      const rev = await invokeAi(buildReviewerPrompt(rawPrompt, diff), "neon_reviewer");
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

  // --- 10. metrics & 11. livraison / HITL (0 token) ---
  let metricsTable = "";
  let shipNote = "";
  if (!opts.dryRun && runLog) {
    const met = runBashScript(opts.cwd, path.join(wfDir, "run-metrics.sh"), [runLog, "pulse", "--drift", "0"]);
    metricsTable = met.stdout.trim();
    wfLog(runLog, "metrics", "OK", "Métriques calculées à 0 token.");
  }

  if (!finalOk) {
    ticketStatus("failed");
  } else {
    ticketStatus("review");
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
  const durSec = Math.max(1, (Date.now() - startMs) / 1000);

  const summaryParts = [
    `### Pulse Runner Scripté — \`${opts.ticket || "pulse"}\` (${finalOk ? "✅ Succès" : "❌ Échec"})`,
    runLog ? `- **Carnet :** \`${runLog}\`` : "",
    `- **Appels IA :** ${acc.turns} passe(s) ciblée(s) · **Plomberie :** exécutée en code à **0 token**`,
    shipNote ? `- **Livraison :** ${shipNote}` : "",
    coderSummary ? `\n#### Changements appliqués\n${coderSummary}` : "",
    diffStat ? `\n#### État Git\n\`\`\`\n${diffStat}\n\`\`\`` : "",
    metricsTable ? `\n#### Qualité du run\n${metricsTable}` : "",
    stopError ? `\n#### Erreur\n${stopError}` : "",
  ].filter(Boolean);
  const finalReport = summaryParts.join("\n");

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

  return { ok: finalOk, exitCode: finalOk ? 0 : 1, report: finalReport, usage: acc };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const opts = parseArgs(process.argv.slice(2));
  runWfPulse(opts)
    .then((r) => process.exit(r.exitCode))
    .catch((err) => {
      process.stderr.write(`wf-runner fatal: ${err instanceof Error ? err.message : String(err)}\n`);
      process.exit(1);
    });
}
