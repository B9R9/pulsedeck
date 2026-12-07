import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { createServer } from "vite";

const vite = await createServer({
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
  optimizeDeps: { noDiscovery: true },
  logLevel: "silent",
});

after(async () => {
  await vite.close();
});

const mod = await vite.ssrLoadModule("/src/lib/featureAgents.ts");
const {
  FEATURE_AGENTS,
  DEFAULT_AGENTS,
  normalizeAgentId,
  normalizeAgentDefinition,
  normalizeAgents,
  validateAgentDefinition,
} = mod;

describe("DEFAULT_AGENTS", () => {
  it("dérive les 6 agents IA par défaut avec des définitions valides et uniques", () => {
    assert.equal(DEFAULT_AGENTS.length, FEATURE_AGENTS.length);
    assert.equal(DEFAULT_AGENTS.length, 6);

    const ids = new Set();
    for (const agent of DEFAULT_AGENTS) {
      assert.equal(agent.kind, "ai");
      assert.deepEqual(agent.ticketTypes, ["feature", "cycle", "pulse"]);
      assert.ok(agent.id.length > 0);
      assert.ok(agent.label.trim().length > 0);
      assert.ok(agent.icon.trim().length > 0);
      assert.ok(agent.description.trim().length > 0);
      assert.ok(typeof agent.promptTemplate === "string" && agent.promptTemplate.trim().length > 0);
      assert.equal(ids.has(agent.id), false, `id dupliqué : ${agent.id}`);
      ids.add(agent.id);

      const res = validateAgentDefinition(agent);
      assert.deepEqual(res, { valid: true, errors: [] }, `agent par défaut invalide : ${agent.id}`);
    }
  });
});

describe("normalizeAgentId", () => {
  it("normalise les accents, espaces, majuscules et caractères spéciaux", () => {
    assert.equal(normalizeAgentId("Sécurité & Audit!"), "securite-audit");
    assert.equal(normalizeAgentId("  __Mon--Agent_v2__  "), "mon-agent_v2");
    assert.equal(normalizeAgentId("agent_test-1"), "agent_test-1");
    assert.equal(normalizeAgentId(""), "");
    assert.equal(normalizeAgentId("   ---___   "), "");
  });
});

describe("normalizeAgentDefinition", () => {
  it("normalise un agent IA nominal", () => {
    const out = normalizeAgentDefinition({
      id: "  Revue Sécurité ",
      label: "  Revue Sécurité  ",
      icon: " 🛡 ",
      description: "  Audit OWASP  ",
      kind: "ai",
      ticketTypes: ["feature", "pulse", "feature"],
      promptTemplate: "  Analyse les risques.  ",
      scriptCommand: "echo ignored",
    });

    assert.deepEqual(out, {
      id: "revue-securite",
      label: "Revue Sécurité",
      icon: "🛡",
      description: "Audit OWASP",
      kind: "ai",
      ticketTypes: ["feature", "pulse"],
      promptTemplate: "Analyse les risques.",
    });
    assert.equal("scriptCommand" in out, false);
  });

  it("normalise un agent script nominal", () => {
    const out = normalizeAgentDefinition({
      id: "run-tests",
      label: "Lancer les tests",
      icon: "🧪",
      description: "Tests unitaires",
      kind: "script",
      ticketTypes: ["cycle", "pulse"],
      scriptCommand: "  node  ",
      args: [" --test ", "", "  scripts/agents.test.mjs"],
      cwdMode: "repo",
      promptTemplate: "ignored",
    });

    assert.deepEqual(out, {
      id: "run-tests",
      label: "Lancer les tests",
      icon: "🧪",
      description: "Tests unitaires",
      kind: "script",
      ticketTypes: ["cycle", "pulse"],
      scriptCommand: "node",
      args: ["--test", "scripts/agents.test.mjs"],
      cwdMode: "repo",
    });
    assert.equal("promptTemplate" in out, false);
  });

  it("applique les valeurs par défaut sur les cas limites", () => {
    const aiFallback = normalizeAgentDefinition({
      label: "Mon Agent Custom",
    });
    assert.equal(aiFallback.id, "mon-agent-custom");
    assert.equal(aiFallback.kind, "ai");
    assert.equal(aiFallback.icon, "🤖");
    assert.deepEqual(aiFallback.ticketTypes, ["feature", "cycle", "pulse"]);
    assert.equal(aiFallback.promptTemplate, "");

    const scriptFallback = normalizeAgentDefinition({
      id: "lint-check",
      kind: "script",
      ticketTypes: ["flow", "invalid_type", "flow"],
      cwdMode: "unknown_mode",
      args: null,
    });
    assert.equal(scriptFallback.label, "lint-check");
    assert.equal(scriptFallback.icon, "⚙");
    assert.deepEqual(scriptFallback.ticketTypes, ["flow"]);
    assert.equal(scriptFallback.cwdMode, "project");
    assert.deepEqual(scriptFallback.args, []);
    assert.equal(scriptFallback.scriptCommand, "");

    const badTicketTypes = normalizeAgentDefinition({
      id: "x",
      ticketTypes: "feature",
    });
    assert.deepEqual(badTicketTypes.ticketTypes, []);
  });
});

describe("normalizeAgents", () => {
  it("filtre les entrées invalides/sans id et déduplique par id normalisé", () => {
    const list = normalizeAgents([
      null,
      { label: "   " },
      { id: "Agent Un", label: "Premier", kind: "ai", promptTemplate: "v1" },
      { id: "agent-un", label: "Remplacé", kind: "ai", promptTemplate: "v2" },
      { id: "build", label: "Build", kind: "script", scriptCommand: "npm run build" },
    ]);

    assert.equal(list.length, 2);
    assert.equal(list[0].id, "agent-un");
    assert.equal(list[0].label, "Remplacé");
    assert.equal(list[0].promptTemplate, "v2");
    assert.equal(list[1].id, "build");
  });
});

describe("validateAgentDefinition", () => {
  it("valide un agent IA nominal", () => {
    const res = validateAgentDefinition({
      id: "sec-audit",
      label: "Audit Sécurité",
      kind: "ai",
      ticketTypes: ["feature", "cycle"],
      promptTemplate: "Vérifie les failles.",
    });
    assert.deepEqual(res, { valid: true, errors: [] });
  });

  it("valide un agent script nominal (avec et sans args/cwdMode)", () => {
    assert.deepEqual(
      validateAgentDefinition({
        id: "typecheck",
        label: "Typecheck",
        kind: "script",
        ticketTypes: ["pulse"],
        scriptCommand: "npx",
        args: ["tsc", "--noEmit"],
        cwdMode: "workspace",
      }),
      { valid: true, errors: [] },
    );

    assert.deepEqual(
      validateAgentDefinition({
        id: "pwd",
        label: "PWD",
        kind: "script",
        ticketTypes: ["flow"],
        scriptCommand: "pwd",
      }),
      { valid: true, errors: [] },
    );
  });

  it("rejette les champs obligatoires manquants ou invalides", () => {
    const res = validateAgentDefinition({
      id: "!!!",
      label: "   ",
      kind: "webhook",
      ticketTypes: [],
    });
    assert.equal(res.valid, false);
    assert.equal(res.errors.length, 4);
    assert.ok(res.errors.some((e) => e.includes("id")));
    assert.ok(res.errors.some((e) => e.includes("label")));
    assert.ok(res.errors.some((e) => e.includes("Type d'agent invalide")));
    assert.ok(res.errors.some((e) => e.includes("au moins un type de ticket")));
  });

  it("rejette les types de tickets inconnus et un promptTemplate vide pour un agent IA", () => {
    const res = validateAgentDefinition({
      id: "ia-bad",
      label: "IA Bad",
      kind: "ai",
      ticketTypes: ["feature", "epic"],
      promptTemplate: "   ",
    });
    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.includes("epic")));
    assert.ok(res.errors.some((e) => e.includes("template de prompt")));
  });

  it("rejette les erreurs spécifiques aux agents script (commande vide, retour ligne/octet nul, cwdMode, args)", () => {
    const emptyCmd = validateAgentDefinition({
      id: "s1",
      label: "S1",
      kind: "script",
      ticketTypes: ["pulse"],
      scriptCommand: "  ",
    });
    assert.equal(emptyCmd.valid, false);
    assert.ok(emptyCmd.errors.some((e) => e.includes("commande script est obligatoire")));

    const newlineCmd = validateAgentDefinition({
      id: "s2",
      label: "S2",
      kind: "script",
      ticketTypes: ["pulse"],
      scriptCommand: "echo ok\nrm -rf /",
    });
    assert.equal(newlineCmd.valid, false);
    assert.ok(newlineCmd.errors.some((e) => e.includes("retour à la ligne")));

    const nullByteCmd = validateAgentDefinition({
      id: "s3",
      label: "S3",
      kind: "script",
      ticketTypes: ["pulse"],
      scriptCommand: "echo\0bad",
    });
    assert.equal(nullByteCmd.valid, false);
    assert.ok(nullByteCmd.errors.some((e) => e.includes("octet nul")));

    const badOpts = validateAgentDefinition({
      id: "s4",
      label: "S4",
      kind: "script",
      ticketTypes: ["pulse"],
      scriptCommand: "npm",
      cwdMode: "root",
      args: ["test", 123],
    });
    assert.equal(badOpts.valid, false);
    assert.ok(badOpts.errors.some((e) => e.includes("cwdMode")));
    assert.ok(badOpts.errors.some((e) => e.includes("args")));
  });
});
