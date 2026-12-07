import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  accumulateResultUsage,
  buildCoderPrompt,
  buildReviewerPrompt,
  hasExplicitP1Scope,
  parseArgs,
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
  assert.equal(acc.lastFailed, false);

  const revPrompt = buildReviewerPrompt("/wf-pulse Ticket test", "+const x = 1;");
  assert.ok(revPrompt.includes("VERDICT: OK"));
});

test("wf-runner: --dry-run emits valid stream-json init, step_update and consolidated result", () => {
  const tmp = path.join(os.tmpdir(), `wf-runner-test-${Date.now()}.md`);
  fs.writeFileSync(tmp, "/wf-pulse Tâche test\n**P1** : `src/lib/types.ts`\n", "utf8");
  try {
    const parsed = parseArgs(["--ticket", "puls-99", "--engine", "agy", "--prompt-file", tmp, "--dry-run"]);
    assert.equal(parsed.ticket, "puls-99");
    assert.equal(parsed.dryRun, true);

    const res = spawnSync(
      process.execPath,
      ["scripts/wf-runner.mjs", "--ticket", "puls-99", "--engine", "agy", "--prompt-file", tmp, "--dry-run"],
      { encoding: "utf8" },
    );
    assert.equal(res.status, 0);
    const lines = res.stdout.trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(lines[0].event, "init");
    assert.ok(lines.some((l) => l.event === "step_update" && l.step_update?.text_delta?.includes("code_scout sauté")));
    const last = lines[lines.length - 1];
    assert.equal(last.event, "result");
    assert.equal(last.result.status, "SUCCESS");
    assert.equal(last.result.usage.input_tokens, 1200);
    assert.ok(last.result.response.includes("Pulse Runner Scripté"));
  } finally {
    fs.unlinkSync(tmp);
  }
});
