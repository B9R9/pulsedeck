import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after, describe, it } from "node:test";
import { createServer } from "vite";
import {
  cleanPromptLimits,
  diffVariables,
  estimateTokens,
  validatePromptProposal,
} from "../src/lib/promptsConfig.ts";

test("estimateTokens: texte vide et arrondi à 4 caractères par token", () => {
  assert.equal(estimateTokens(""), 0);
  assert.equal(estimateTokens("a"), 1);
  assert.equal(estimateTokens("abcd"), 1);
  assert.equal(estimateTokens("abcde"), 2);
  assert.equal(estimateTokens("12345678"), 2);
  assert.equal(estimateTokens("123456789"), 3);
});

test("diffVariables: textes identiques ou sans variables", () => {
  assert.deepEqual(diffVariables("Bonjour {{name}}", "Salut {{name}}"), {
    missing: [],
    added: [],
  });
  assert.deepEqual(diffVariables("Sans variable", "Toujours sans variable"), {
    missing: [],
    added: [],
  });
});

test("diffVariables: variable perdue et variable inventée", () => {
  assert.deepEqual(
    diffVariables("{{a}} et {{b}} et {{c}}", "Seulement {{b}}"),
    { missing: ["a", "c"], added: [] },
  );
  assert.deepEqual(
    diffVariables("{{a}}", "{{a}} puis {{x}} et {{y}}"),
    { missing: [], added: ["x", "y"] },
  );
});

test("diffVariables: variable renommée", () => {
  assert.deepEqual(
    diffVariables("Projet {{projectName}}", "Projet {{repoName}}"),
    { missing: ["projectName"], added: ["repoName"] },
  );
});

test("diffVariables: variable répétée comparée comme ensemble", () => {
  assert.deepEqual(
    diffVariables("{{a}} puis {{b}} puis {{a}}", "{{b}} et {{a}}"),
    { missing: [], added: [] },
  );
  assert.deepEqual(
    diffVariables("{{a}} {{a}} {{b}}", "{{b}} {{c}} {{c}}"),
    { missing: ["a"], added: ["c"] },
  );
});

test("diffVariables: variable mal formée avec espaces ignorée", () => {
  assert.deepEqual(
    diffVariables("{{ a }} et {{valid}}", "{{valid}} et {{ x }}"),
    { missing: [], added: [] },
  );
  assert.deepEqual(
    diffVariables("{{ x }}", "{{y}}"),
    { missing: [], added: ["y"] },
  );
});

test("cleanPromptLimits: aller-retour JSON et conservation des entiers positifs", () => {
  const input = {
    session_pulse: 250,
    ai_propose_cycles: 600,
    session_bug: 0,
    session_flow: -10,
    session_feature: 12.5,
    ai_suggest_ticket: "150",
    unknown_trigger: 300,
  };
  const roundTripped = cleanPromptLimits(JSON.parse(JSON.stringify(input)));
  assert.deepEqual(roundTripped, {
    session_pulse: 250,
    ai_propose_cycles: 600,
  });
});

test("cleanPromptLimits: rejette 0, négatifs, décimaux, NaN, Infinity, chaînes et entrées non-objet", () => {
  assert.equal(cleanPromptLimits(undefined), undefined);
  assert.equal(cleanPromptLimits(null), undefined);
  assert.equal(cleanPromptLimits([]), undefined);
  assert.equal(cleanPromptLimits("session_pulse"), undefined);
  assert.equal(cleanPromptLimits(42), undefined);
  assert.equal(cleanPromptLimits({}), undefined);
  assert.equal(
    cleanPromptLimits({
      session_pulse: 0,
      session_bug: -5,
      session_flow: 1.5,
      session_feature: Number.NaN,
      session_cycle_plan: Number.POSITIVE_INFINITY,
      session_cycle_run: "100",
      unknown_key: 100,
    }),
    undefined,
  );
});

test("validatePromptProposal: cas valides sans limite et sous la limite", () => {
  assert.deepEqual(
    validatePromptProposal("Projet {{projectName}} dans {{cwd}}", "Cible {{cwd}} ({{projectName}})"),
    { ok: true, tokens: 8 },
  );
  assert.deepEqual(
    validatePromptProposal("Texte long {{a}}", "Court {{a}}", 3),
    { ok: true, tokens: 3 },
  );
  assert.deepEqual(
    validatePromptProposal("Sans variable et verbeux", "Concis", 10),
    { ok: true, tokens: 2 },
  );
});

test("validatePromptProposal: rejette une proposition vide ou blanche", () => {
  const empty = validatePromptProposal("Bonjour {{name}}", "");
  assert.equal(empty.ok, false);
  assert.match(empty.reason, /vide/i);

  const blank = validatePromptProposal("Bonjour {{name}}", "   \n\t  ");
  assert.equal(blank.ok, false);
  assert.match(blank.reason, /vide/i);
});

test("validatePromptProposal: rejette une variable perdue", () => {
  const res = validatePromptProposal("Projet {{projectName}} dans {{cwd}}", "Projet {{projectName}}");
  assert.equal(res.ok, false);
  assert.match(res.reason, /\{\{cwd\}\}/);
});

test("validatePromptProposal: rejette une variable inventée", () => {
  const res = validatePromptProposal("Projet {{projectName}}", "Projet {{projectName}} ({{repo}})");
  assert.equal(res.ok, false);
  assert.match(res.reason, /\{\{repo\}\}/);
});

test("validatePromptProposal: rejette un dépassement de la limite de tokens", () => {
  const res = validatePromptProposal("Texte {{a}}", "Texte {{a}} trop long", 3);
  assert.equal(res.ok, false);
  assert.match(res.reason, /dépasse la limite de 3 tokens/i);
});

describe("Registre agents (vault.ts): seed idempotent et CRUD sans Tauri", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pulsedeck-agents-test-"));
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false },
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
    logLevel: "silent",
  });

  const apiMod = await vite.ssrLoadModule("/src/lib/api.ts");
  const vaultMod = await vite.ssrLoadModule("/src/lib/vault.ts");
  const faMod = await vite.ssrLoadModule("/src/lib/featureAgents.ts");

  const origApi = {
    readText: apiMod.api.readText,
    writeText: apiMod.api.writeText,
    readAbs: apiMod.api.readAbs,
    writeAbs: apiMod.api.writeAbs,
  };

  let writeCount = 0;

  const resolveRel = (relPath) => path.join(tmpRoot, relPath);

  apiMod.api.readText = async (relPath) => {
    const full = resolveRel(relPath);
    return fs.existsSync(full) ? fs.readFileSync(full, "utf8") : null;
  };
  apiMod.api.writeText = async (relPath, content) => {
    writeCount += 1;
    const full = resolveRel(relPath);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, "utf8");
  };
  apiMod.api.readAbs = async (absPath) => {
    return fs.existsSync(absPath) ? fs.readFileSync(absPath, "utf8") : null;
  };
  apiMod.api.writeAbs = async (absPath, content) => {
    writeCount += 1;
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, content, "utf8");
  };

  after(async () => {
    apiMod.api.readText = origApi.readText;
    apiMod.api.writeText = origApi.writeText;
    apiMod.api.readAbs = origApi.readAbs;
    apiMod.api.writeAbs = origApi.writeAbs;
    await vite.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("seed les agents par défaut de façon idempotente si absent ou vide", async () => {
    const slug = "proj-seed";
    writeCount = 0;

    const first = await vaultMod.loadProjectAgents(slug);
    assert.equal(first.length, faMod.DEFAULT_AGENTS.length);
    assert.equal(writeCount, 1);

    const diskPath = resolveRel(`projects/${slug}/agents.json`);
    assert.equal(fs.existsSync(diskPath), true);

    const second = await vaultMod.loadProjectAgents(slug);
    assert.deepEqual(second, first);
    assert.equal(writeCount, 1, "le second chargement ne doit pas réécrire le fichier");

    fs.writeFileSync(diskPath, "[]\n", "utf8");
    const reseeded = await vaultMod.loadProjectAgents(slug);
    assert.deepEqual(reseeded, first);
    assert.equal(writeCount, 2);
  });

  it("gère un JSON corrompu ou non-tableau sans planter", async () => {
    const slug = "proj-corrupt";
    const diskPath = resolveRel(`projects/${slug}/agents.json`);
    fs.mkdirSync(path.dirname(diskPath), { recursive: true });
    fs.writeFileSync(diskPath, "{not-valid-json", "utf8");

    const fromBroken = await vaultMod.loadProjectAgents(slug);
    assert.equal(fromBroken.length, faMod.DEFAULT_AGENTS.length);

    fs.writeFileSync(diskPath, JSON.stringify({ unexpected: true }), "utf8");
    const fromObject = await vaultMod.loadProjectAgents(slug);
    assert.equal(fromObject.length, faMod.DEFAULT_AGENTS.length);
  });

  it("supporte le CRUD complet (création, mise à jour/fusion, suppression) sur disque", async () => {
    const slug = "proj-crud";
    const initial = await vaultMod.loadProjectAgents(slug);
    assert.equal(initial.length, 6);

    // Création d'un agent script personnalisé
    const customScript = {
      id: "Run Lint",
      label: "  Linter Projet  ",
      icon: "🧹",
      description: "Vérifie le style",
      kind: "script",
      ticketTypes: ["pulse", "cycle"],
      scriptCommand: "npm",
      args: ["run", "lint"],
      cwdMode: "repo",
    };
    await vaultMod.saveProjectAgents(slug, [...initial, customScript]);

    const afterCreate = await vaultMod.loadProjectAgents(slug);
    assert.equal(afterCreate.length, 7);
    const created = afterCreate.find((a) => a.id === "run-lint");
    assert.ok(created);
    assert.equal(created.label, "Linter Projet");
    assert.equal(created.kind, "script");
    assert.deepEqual(created.args, ["run", "lint"]);

    // Mise à jour + fusion par id normalisé (sans doublon)
    const updated = {
      ...created,
      label: "Linter Strict",
      args: ["run", "lint", "--", "--quiet"],
    };
    await vaultMod.saveProjectAgents(slug, [...afterCreate, updated]);

    const afterUpdate = await vaultMod.loadProjectAgents(slug);
    assert.equal(afterUpdate.length, 7);
    const reloadedUpdated = afterUpdate.find((a) => a.id === "run-lint");
    assert.equal(reloadedUpdated.label, "Linter Strict");
    assert.deepEqual(reloadedUpdated.args, ["run", "lint", "--", "--quiet"]);

    // Suppression de l'agent créé
    await vaultMod.saveProjectAgents(
      slug,
      afterUpdate.filter((a) => a.id !== "run-lint"),
    );

    const afterDelete = await vaultMod.loadProjectAgents(slug);
    assert.equal(afterDelete.length, 6);
    assert.equal(afterDelete.some((a) => a.id === "run-lint"), false);

    // Suppression totale -> re-seed automatique au prochain chargement
    await vaultMod.saveProjectAgents(slug, []);
    const afterEmpty = await vaultMod.loadProjectAgents(slug);
    assert.equal(afterEmpty.length, 6);
  });

  it("lit et écrit dans <repo>/.pulsesdeck/agents.json quand le projet a un repo indexé", async () => {
    const repoDir = path.join(tmpRoot, "demo-repo");
    fs.mkdirSync(repoDir, { recursive: true });
    const project = {
      slug: "proj-repo",
      name: "Demo Repo",
      prefix: "DEM",
      repo: repoDir,
      mode: "auto",
      permissionMode: "acceptEdits",
      workflow: "wf-pulse",
      notebook: "",
      ticketsCsv: "",
      body: "",
    };

    await vaultMod.saveProject(project);
    const loaded = await vaultMod.loadProjectAgents(project.slug);
    assert.equal(loaded.length, 6);
    assert.equal(fs.existsSync(path.join(repoDir, ".pulsesdeck", "agents.json")), true);
  });
});
