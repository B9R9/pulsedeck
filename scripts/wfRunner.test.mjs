import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  accumulateResultUsage,
  buildCoderPrompt,
  buildCyclePulsePrompt,
  buildReviewerPrompt,
  extractPulseP1Files,
  hasExplicitP1Scope,
  parseArgs,
  parseTicketsCsv,
  planParallelWaves,
} from "./wf-runner.mjs";

test("wf-runner: buildCoderPrompt strips /wf-pulse prefix and appends retry feedback", () => {
  const base = buildCoderPrompt("/wf-pulse Tu travailles sur DemoApp.\n## Tâche\nCorriger bug.");
  assert.ok(!base.startsWith("/wf-pulse"));
  assert.ok(base.includes("Tu travailles sur DemoApp."));
  assert.ok(base.includes("NE LANCE AUCUN script `~/.claude/wf/scripts/*`"));
  assert.ok(!base.includes("Correction requise"));

  const retry = buildCoderPrompt("/wf-pulse Tâche", "TS2322: Type string is not assignable to number");
  assert.ok(retry.includes("Correction requise"));
  assert.ok(retry.includes("TS2322"));
});

test("wf-runner: hasExplicitP1Scope detects Minimal Context and P1 blocks", () => {
  assert.equal(hasExplicitP1Scope("Simple description sans fichiers"), false);
  assert.equal(
    hasExplicitP1Scope("## Périmètre\n- **P1 (Direct)** :\n  - *(à compléter)*"),
    false,
  );
  assert.equal(
    hasExplicitP1Scope("### [3. Minimal Context — Fichiers autorisés]\n\n- `src/lib/store.tsx`"),
    true,
  );
  assert.equal(
    hasExplicitP1Scope("- **P1 (Direct — à modifier)** :\n  - `src/components/Graph.tsx`"),
    true,
  );
  assert.equal(hasExplicitP1Scope("**P1** : `src/lib/ai.ts`"), true);
});

test("wf-runner: accumulateResultUsage sums AGY and Claude sub-calls", () => {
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
  assert.equal(
    accumulateResultUsage(acc, {
      event: "result",
      result: {
        status: "SUCCESS",
        response: "Patch appliqué",
        num_turns: 4,
        model: "gemini-4-hydrogen",
        usage: { input_tokens: 10000, output_tokens: 1200, thinking_tokens: 300, cache_read_tokens: 45000 },
      },
    }),
    true,
  );
  assert.equal(
    accumulateResultUsage(acc, {
      event: "result",
      result: {
        status: "SUCCESS",
        response: "VERDICT: OK",
        num_turns: 1,
        usage: { input_tokens: 5000, output_tokens: 200, thinking_tokens: 50, cache_read_tokens: 0 },
      },
    }),
    true,
  );
  assert.equal(acc.inputTokens, 15000);
  assert.equal(acc.outputTokens, 1400);
  assert.equal(acc.thinkingTokens, 350);
  assert.equal(acc.cacheReadTokens, 45000);
  assert.equal(acc.turns, 5);
  assert.equal(acc.model, "gemini-4-hydrogen");

  const revPrompt = buildReviewerPrompt("/wf-pulse Ticket test", "+const x = 1;");
  assert.ok(revPrompt.includes("VERDICT: OK"));
});

test("wf-runner: planParallelWaves groups disjoint P1 pulses and serializes collisions, dependsOn & unknown P1", () => {
  const disjoint = [
    { id: "p1", order: 1, dependsOn: [], p1Files: ["src/a.ts"] },
    { id: "p2", order: 2, dependsOn: [], p1Files: ["src/b.ts"] },
    { id: "p3", order: 3, dependsOn: [], p1Files: ["src/a.ts", "src/c.ts"] },
  ];
  const w1 = planParallelWaves(disjoint, 2);
  assert.deepEqual(
    w1.map((w) => w.map((p) => p.id)),
    [["p1", "p2"], ["p3"]],
  );

  // Collision sur le même fichier (ou même basename sans dossier) -> série
  const colliding = [
    { id: "p1", order: 1, dependsOn: [], p1Files: ["src/lib/promptsConfig.ts"] },
    { id: "p2", order: 2, dependsOn: [], p1Files: ["promptsConfig.ts"] },
  ];
  assert.deepEqual(
    planParallelWaves(colliding, 2).map((w) => w.map((p) => p.id)),
    [["p1"], ["p2"]],
  );

  // Dépendance explicite dependsOn -> série même si fichiers disjoints
  const withDeps = [
    { id: "p1", order: 1, dependsOn: [], p1Files: ["src/a.ts"] },
    { id: "p2", order: 2, dependsOn: ["p1"], p1Files: ["src/b.ts"] },
  ];
  assert.deepEqual(
    planParallelWaves(withDeps, 2).map((w) => w.map((p) => p.id)),
    [["p1"], ["p2"]],
  );

  // Contrainte "Exécution en série" dans la description du cycle
  assert.deepEqual(
    planParallelWaves(disjoint, 3, "Note : Exécution en série car contrat partagé.").map((w) => w.map((p) => p.id)),
    [["p1"], ["p2"], ["p3"]],
  );

  // Pulse de recette / vérification finale sans dependsOn -> placée en dernière vague
  const withRecette = [
    { id: "p1", title: "Ajouter module", order: 1, dependsOn: [], p1Files: ["src/a.ts"] },
    { id: "p2", title: "Brancher UI", order: 2, dependsOn: [], p1Files: ["src/b.ts"] },
    { id: "p3", title: "Recette avec un moteur réel", order: 3, dependsOn: [], p1Files: [".pulsesdeck/skills/s.md"] },
  ];
  assert.deepEqual(
    planParallelWaves(withRecette, 2).map((w) => w.map((p) => p.id)),
    [["p1", "p2"], ["p3"]],
  );

  // Pulse sans P1 identifié -> isolée seule
  const unknownP1 = [
    { id: "p1", order: 1, dependsOn: [], p1Files: [] },
    { id: "p2", order: 2, dependsOn: [], p1Files: ["src/b.ts"] },
  ];
  assert.deepEqual(
    planParallelWaves(unknownP1, 2).map((w) => w.map((p) => p.id)),
    [["p1"], ["p2"]],
  );

  // Prompt parallèle signale l'interdiction de toucher aux fichiers de la pulse voisine
  const pp = buildCyclePulsePrompt("/wf-cycle Cycle test", disjoint[0], [disjoint[1]]);
  assert.ok(pp.includes("src/a.ts"));
  assert.ok(pp.includes("INTERDICTION STRICTE"));
  assert.ok(pp.includes("src/b.ts"));
});

test("wf-runner: --workflow wf-pulse & wf-cycle --dry-run emit valid stream-json and aggregate parallel waves", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wf-runner-cycle-"));
  const promptTmp = path.join(dir, "prompt.md");
  const csvTmp = path.join(dir, "tickets.csv");
  fs.writeFileSync(promptTmp, "/wf-cycle Cycle démo\n**P1** : `src/a.ts`, `src/b.ts`\n", "utf8");
  fs.writeFileSync(
    csvTmp,
    [
      "id,type,parent,title,description,status,order,links,pulse_contract",
      'cycl-10,cycle,feat-1,Cycle démo,"Objectif démo",todo,1,,',
      'puls-101,pulse,cycl-10,Pulse A,"Modifier `src/a.ts`",todo,1,,"{""contextFiles"":[""src/a.ts""]}"',
      'puls-102,pulse,cycl-10,Pulse B,"Modifier `src/b.ts`",todo,2,,"{""contextFiles"":[""src/b.ts""]}"',
      'puls-103,pulse,cycl-10,Pulse C,"Suite sur `src/a.ts`",todo,3,depends_on:puls-101,',
    ].join("\n") + "\n",
    "utf8",
  );

  try {
    const rows = parseTicketsCsv(fs.readFileSync(csvTmp, "utf8"));
    assert.equal(rows.length, 4);
    assert.deepEqual(extractPulseP1Files(rows[1]), ["src/a.ts"]);
    assert.deepEqual(extractPulseP1Files(rows[3]), ["src/a.ts"]);

    const parsed = parseArgs(["--workflow", "wf-cycle", "--max-parallel", "2", "--tickets-csv", csvTmp]);
    assert.equal(parsed.workflow, "wf-cycle");
    assert.equal(parsed.maxParallel, 2);

    const res = spawnSync(
      process.execPath,
      [
        "scripts/wf-runner.mjs",
        "--workflow",
        "wf-cycle",
        "--ticket",
        "cycl-10",
        "--engine",
        "agy",
        "--max-parallel",
        "2",
        "--tickets-csv",
        csvTmp,
        "--prompt-file",
        promptTmp,
        "--dry-run",
      ],
      { encoding: "utf8" },
    );
    assert.equal(res.status, 0);
    const lines = res.stdout.trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(lines[0].event, "init");
    assert.ok(
      lines.some(
        (l) =>
          l.event === "step_update" &&
          l.step_update?.text_delta?.includes("Vague 1: [puls-101 ∥ puls-102] → Vague 2: [puls-103]"),
      ),
    );
    const last = lines[lines.length - 1];
    assert.equal(last.event, "result");
    assert.equal(last.result.status, "SUCCESS");
    // 3 pulses exécutées (2 en parallèle en Vague 1 + 1 en Vague 2) = 3 * 1200 tokens
    assert.equal(last.result.usage.input_tokens, 3600);
    assert.equal(last.result.num_turns, 3);
    assert.ok(last.result.response.includes("Cycle Runner Scripté"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
