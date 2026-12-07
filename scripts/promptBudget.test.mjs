import assert from "node:assert/strict";
import test from "node:test";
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
