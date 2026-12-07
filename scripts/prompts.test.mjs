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

const promptMod = await vite.ssrLoadModule("/src/lib/prompt.ts");
const consignesMod = await vite.ssrLoadModule("/src/lib/consignes.ts");
const aiMod = await vite.ssrLoadModule("/src/lib/ai.ts");
const faMod = await vite.ssrLoadModule("/src/lib/featureAgents.ts");
const prAiMod = await vite.ssrLoadModule("/src/lib/prAi.ts");
const meetingsMod = await vite.ssrLoadModule("/src/lib/pulseMeetings.ts");

const projectAuto = {
  slug: "demo",
  name: "DemoApp",
  prefix: "DEM",
  repo: "/tmp/demo-repo",
  mode: "auto",
  permissionMode: "acceptEdits",
  workflow: "wf-pulse",
  notebook: "",
  ticketsCsv: "",
  body: "Application de démonstration.",
};

const projectHuman = {
  ...projectAuto,
  mode: "human",
};

const projectFallback = {
  ...projectAuto,
  prompts: { session_pulse: "Consigne custom sans marqueur" },
};

const settings = {
  aiProvider: "claude",
  aiModel: "sonnet",
  aiTimeoutSec: 60,
  claudePath: "claude",
  codexPath: "codex",
  ollamaUrl: "http://localhost:11434",
  ollamaModel: "qwen2.5-coder",
  defaultTerminal: "Terminal",
};

const skillVerified = {
  id: "sk-1",
  slug: "skill-ts-strict",
  name: "TS Strict",
  description: "Strict TypeScript",
  instructionsMd: "- Aucun any\n- Vérifier npm run build",
  allowedFilePatterns: ["src/lib/**/*.ts"],
  verifyCommand: "npm run build",
  maturity: "VERIFIED",
  usageCount: 4,
  avgRetryRate: 0.1,
  updatedAt: "2026-12-07",
};

const flow = {
  id: "flow-1",
  project: "demo",
  type: "flow",
  title: "Parcours Utilisateur",
  status: "todo",
  parent: null,
  order: 1,
  links: {},
  created: "2026-12-07",
  body: "Objectif produit global.",
  path: "projects/demo/flows/flow-1.md",
};

const feature = {
  id: "feat-1",
  project: "demo",
  type: "feature",
  title: "Prompts éditables",
  status: "todo",
  parent: "flow-1",
  order: 1,
  links: {},
  created: "2026-12-07",
  body: "Rendre les prompts éditables.",
  path: "projects/demo/features/feat-1.md",
  frictionScore: 2,
  appetiteMaxCycles: 3,
};

const cycleEmpty = {
  id: "cycl-1",
  project: "demo",
  type: "cycle",
  title: "C1 — Inventaire",
  status: "todo",
  parent: "feat-1",
  order: 1,
  links: {},
  created: "2026-12-07",
  body: "Inventorier les prompts.",
  path: "projects/demo/cycles/cycl-1.md",
  retryBudget: 5,
  humanReviewMinutes: 20,
};

const pulseAuto = {
  id: "puls-1",
  project: "demo",
  type: "pulse",
  title: "Capturer les références",
  status: "todo",
  parent: "cycl-1",
  order: 1,
  links: {},
  created: "2026-12-07",
  body: "Créer les tests de non-régression.",
  path: "projects/demo/pulses/puls-1.md",
  weight: "STANDARD",
  executionMode: "AUTOPILOT",
  skillIds: ["skill-ts-strict"],
  promptContract: {
    contextFiles: ["src/lib/prompt.ts"],
    objective: "Figer les prompts actuels",
    constraints: ["Aucun changement de texte"],
    doneCriteria: "node --test passe",
  },
};

const bugDebug = {
  id: "bug-1",
  project: "demo",
  type: "bug",
  title: "Crash au démarrage",
  status: "todo",
  parent: "cycl-1",
  order: 2,
  cause: "unknown",
  links: {},
  created: "2026-12-07",
  body: "Erreur silencieuse au lancement.",
  path: "projects/demo/bugs/bug-1.md",
};

const all = [flow, feature, cycleEmpty, pulseAuto, bugDebug];

const prRow = {
  number: 42,
  title: "feat: prompts éditables",
  author: "baptiste",
  headRef: "feat/prompts",
  baseRef: "main",
  url: "https://github.com/demo/repo/pull/42",
  group: "review",
  ci: "fail",
  reviewDecision: "REVIEW_REQUIRED",
  additions: 120,
  deletions: 15,
  changedFiles: 3,
  createdAt: "2026-12-07T10:00:00Z",
  updatedAt: "2026-12-07T12:00:00Z",
};

const prDetail = {
  ...prRow,
  body: "Description de la PR.",
  mergeable: "MERGEABLE",
  mergeStateStatus: "CLEAN",
  reviewDecision: "REVIEW_REQUIRED",
  labels: ["feature"],
  reviewers: [{ author: "reviewer", state: "COMMENTED" }],
  commitsCount: 2,
  files: [{ path: "src/lib/ai.ts", additions: 50, deletions: 10 }],
  checks: [
    { name: "build", state: "FAILURE" },
    { name: "lint", state: "SUCCESS" },
  ],
  comments: [{ author: "reviewer", body: "Vérifier les tests", createdAt: "2026-12-07T11:00:00Z" }],
};

const EXPECTED = {
  "session_flow": "/wf-feat Tu travailles sur le projet « DemoApp » dans le dossier /tmp/demo-repo.\nTa tâche : flow flow-1 « Parcours Utilisateur ».\n\n## Contexte du projet\n\nApplication de démonstration.\n\n## flow-1 — Parcours Utilisateur (ta tâche)\n\nObjectif produit global.\n## Features existantes & Prochain ID\n\n- feat-1 — Prompts éditables [À faire]\n\nProchain ID libre suggéré : `feature-1`\n## Périmètre & Proximité\n- **P1 (Direct — à modifier)** :\n  - `src/lib/prompt.ts` (contrat pulse)\n- **P2 (Impact — appelants / contrats)** :\n  - *(aucun)*\n- **P3 (Périphérie — contexte / tests)** :\n  - *(aucun)*\n- **À créer** :\n  - *(à compléter si besoin)*\n\n## Consignes\n- Découpe ce Flow en Features PULSE (<= 3 Cycles chacune) dans `.pulsesdeck/tickets/tickets.csv` (`type=feature`, `parent=flow-1`, `depends_on:<id>`).\n- Liste les fichiers P1/P2 (`.pulsesdeck/code-graph.json`), résume les choix dans `## Réflexion & Décisions` et sauvegarde toute ADR structurante dans `brain/adr-<slug>.md` (Obsidian) avec `[[adr-<slug>]]`.\n- N'exécute aucune feature. Mode AUTO : va jusqu'au bout — mets à jour le statut dans .pulsesdeck/tickets/tickets.csv (running → testing pendant les vérifications → done une fois validé) et crée la Pull Request si tout est vert (sinon passe à failed avec une note d'échec).\n",
  "session_feature": "/wf-feat Tu travailles sur le projet « DemoApp » dans le dossier /tmp/demo-repo.\nTa tâche : feature feat-1 « Prompts éditables » (flow flow-1).\n\n## Contexte du projet\n\nApplication de démonstration.\n\n## feat-1 — Prompts éditables (ta tâche)\n\nRendre les prompts éditables.\n## Cycles existants & Prochain ID\n\n- cycl-1 — C1 — Inventaire [À faire]\n\nProchain ID libre suggéré : `cycle-1`\n## Périmètre & Proximité\n- **P1 (Direct — à modifier)** :\n  - `src/lib/prompt.ts` (contrat pulse)\n- **P2 (Impact — appelants / contrats)** :\n  - *(aucun)*\n- **P3 (Périphérie — contexte / tests)** :\n  - *(aucun)*\n- **À créer** :\n  - *(à compléter si besoin)*\n\n## Consignes\n- Tickets : `.pulsesdeck/tickets/tickets.csv` (`type=cycle`, `parent=feat-1`, `workflow=wf-cycle`, `depends_on:<id>`).\n- Graphe : `.pulsesdeck/code-graph.json` (`node scripts/code-graph.mjs --around <fichier> --ticket-block`).\n- Renseigne `## Périmètre & Proximité` (P1/P2/P3) et `## Réflexion & Décisions` dans chaque cycle. Si une ADR est prise, écris-la dans `brain/adr-<slug>.md` (Obsidian) et cite `[[adr-<slug>]]`.\n- Ne lance aucun cycle. Mode AUTO : va jusqu'au bout — mets à jour le statut dans .pulsesdeck/tickets/tickets.csv (running → testing pendant les vérifications → done une fois validé) et crée la Pull Request si tout est vert (sinon passe à failed avec une note d'échec).\n",
  "session_cycle_plan": "/wf-cycle Tu travailles sur le projet « DemoApp » dans le dossier /tmp/demo-repo.\nTa tâche : cycle cycl-1 « C1 — Inventaire » de la feature feat-1 « Prompts éditables » (flow flow-1).\n\n## Contexte du projet\n\nApplication de démonstration.\n## Feature feat-1 — Prompts éditables\n\nRendre les prompts éditables.\n\n## cycl-1 — C1 — Inventaire (ta tâche)\n\nInventorier les prompts.\n## Pulses existantes & Prochain ID\n\n- *(aucune pulse existante)*\n\nProchain ID libre suggéré : `pulse-1`\n\n## Consignes\n- Tickets : `.pulsesdeck/tickets/tickets.csv` (`type=pulse`, `parent=cycl-1`, `workflow=wf-pulse`, `pulse_weight`, `pulse_mode`, `pulse_skills`, `pulse_contract`).\n- Graphe : `.pulsesdeck/code-graph.json`. Renseigne P1/P2/P3 et `## Réflexion & Décisions` dans chaque pulse.\n- Arrête-toi après le plan : n'exécute aucune pulse. Termine par `Prochaine étape : lancer cycl-1`.\n",
  "session_cycle_run": "/wf-cycle Tu travailles sur le projet « DemoApp » dans le dossier /tmp/demo-repo.\nTa tâche : cycle cycl-1 « C1 — Inventaire » de la feature feat-1 « Prompts éditables » (flow flow-1).\n\n## Contexte du projet\n\nApplication de démonstration.\n## Feature feat-1 — Prompts éditables\n\nRendre les prompts éditables.\n\n## cycl-1 — C1 — Inventaire (ta tâche)\n\nInventorier les prompts.\n## Pulses existantes & Prochain ID\n\n- puls-1 — Capturer les références [À faire]\n- bug-1 — Crash au démarrage [À faire]\n\nProchain ID libre suggéré : `pulse-1`\n## Périmètre & Proximité\n- **P1 (Direct — à modifier)** :\n  - `src/lib/prompt.ts` (contrat pulse)\n- **P2 (Impact — appelants / contrats)** :\n  - *(aucun)*\n- **P3 (Périphérie — contexte / tests)** :\n  - *(aucun)*\n- **À créer** :\n  - *(à compléter si besoin)*\n\n## Consignes\n- Tickets : `.pulsesdeck/tickets/tickets.csv` | Graphe : `.pulsesdeck/code-graph.json`.\n- Limite : 2 pulse(s) max en parallèle par vague. Respecte `## Points critiques`.\n- Évite les chaînes bash (`;`, `&&`) et les `grep` globaux ; utilise `.pulsesdeck/code-graph.json` et les fichiers P1.\n- Si une ADR est prise, sauvegarde-la dans `brain/adr-<slug>.md` (Obsidian) et cite `[[adr-<slug>]]`. Mode AUTO : va jusqu'au bout — mets à jour le statut dans .pulsesdeck/tickets/tickets.csv (running → testing pendant les vérifications → done une fois validé) et crée la Pull Request si tout est vert (sinon passe à failed avec une note d'échec).\n",
  "session_pulse_auto": "/wf-pulse Tu travailles sur le projet « DemoApp » dans le dossier /tmp/demo-repo.\nTa tâche : pulse puls-1 « Capturer les références », dans le cycle cycl-1 « C1 — Inventaire » de la feature feat-1 « Prompts éditables » (flow flow-1).\n\n## Contexte du projet\n\nApplication de démonstration.\n## Feature feat-1 — Prompts éditables\n\nRendre les prompts éditables.\n## Cycle cycl-1 — C1 — Inventaire\n\nInventorier les prompts.\n\nPlan du cycle :\n1. puls-1 Capturer les références — À faire  ← toi\n2. bug-1 Crash au démarrage — À faire\n## puls-1 — Capturer les références (ta tâche)\n\nCréer les tests de non-régression.\n\n## Contexte d'Exécution PULSE\n\n### [1. System Role: Executor]\nTu exécutes le ticket atomique `puls-1` (Capturer les références) en mode `AUTOPILOT` (poids `STANDARD`).\nRespecte strictement le périmètre de fichiers autorisés et les critères de sortie ci-dessous.\n\n### [2. Active Skills]\n\n#### Skill `skill-ts-strict` (VERIFIED)\n- Périmètre autorisé : `src/lib/**/*.ts`\n\n- Aucun any\n- Vérifier npm run build\n\n### [3. Minimal Context — Fichiers autorisés]\n\n- `src/lib/prompt.ts`\n\n### [4. Pulse Objective, Constraints & Done Criteria]\n- **Objectif :** Figer les prompts actuels\n- **Contraintes strictes :**\n  - Aucun changement de texte\n- **Critère de sortie (Done Criteria) :** `node --test passe`\n\n## Consignes\n- Tickets : `.pulsesdeck/tickets/tickets.csv` | Lis en priorité P1/P2 (`.pulsesdeck/code-graph.json`).\n- Évite les chaînes bash multi-commandes (`;`, `&&`) qui se font rejeter ; lance des commandes simples.\n- Mettre à jour le graphe si la structure change (`npm run code:graph`) et noter toute décision clé dans `## Réflexion & Décisions` (ou `brain/adr-<slug>.md` si ADR).\n- Mode AUTO : va jusqu'au bout — mets à jour le statut dans .pulsesdeck/tickets/tickets.csv (running → testing pendant les vérifications → done une fois validé) et crée la Pull Request si tout est vert (sinon passe à failed avec une note d'échec).\n",
  "session_pulse_human": "/wf-pulse Tu travailles sur le projet « DemoApp » dans le dossier /tmp/demo-repo.\nTa tâche : pulse puls-1 « Capturer les références », dans le cycle cycl-1 « C1 — Inventaire » de la feature feat-1 « Prompts éditables » (flow flow-1).\n\n## Contexte du projet\n\nApplication de démonstration.\n## Feature feat-1 — Prompts éditables\n\nRendre les prompts éditables.\n## Cycle cycl-1 — C1 — Inventaire\n\nInventorier les prompts.\n\nPlan du cycle :\n1. puls-1 Capturer les références — À faire  ← toi\n2. bug-1 Crash au démarrage — À faire\n## puls-1 — Capturer les références (ta tâche)\n\nCréer les tests de non-régression.\n\n## Contexte d'Exécution PULSE\n\n### [1. System Role: Executor]\nTu exécutes le ticket atomique `puls-1` (Capturer les références) en mode `AUTOPILOT` (poids `STANDARD`).\nRespecte strictement le périmètre de fichiers autorisés et les critères de sortie ci-dessous.\n\n### [2. Active Skills]\n\n#### Skill `skill-ts-strict` (VERIFIED)\n- Périmètre autorisé : `src/lib/**/*.ts`\n\n- Aucun any\n- Vérifier npm run build\n\n### [3. Minimal Context — Fichiers autorisés]\n\n- `src/lib/prompt.ts`\n\n### [4. Pulse Objective, Constraints & Done Criteria]\n- **Objectif :** Figer les prompts actuels\n- **Contraintes strictes :**\n  - Aucun changement de texte\n- **Critère de sortie (Done Criteria) :** `node --test passe`\n\n## Consignes\n- Tickets : `.pulsesdeck/tickets/tickets.csv` | Lis en priorité P1/P2 (`.pulsesdeck/code-graph.json`).\n- Évite les chaînes bash multi-commandes (`;`, `&&`) qui se font rejeter ; lance des commandes simples.\n- Mettre à jour le graphe si la structure change (`npm run code:graph`) et noter toute décision clé dans `## Réflexion & Décisions` (ou `brain/adr-<slug>.md` si ADR).\n- Mode MANUEL : mets à jour le statut dans .pulsesdeck/tickets/tickets.csv (running → testing avant ton rapport HITL) et attends la validation humaine avant de passer à done ou créer la PR.\n",
  "session_pulse_fallback": "/wf-pulse Tu travailles sur le projet « DemoApp » dans le dossier /tmp/demo-repo.\n\nTa tâche : pulse puls-1 « Capturer les références », dans le cycle cycl-1 « C1 — Inventaire » de la feature feat-1 « Prompts éditables » (flow flow-1).\n\n## Contexte du projet\n\nApplication de démonstration.\n\n## Feature feat-1 — Prompts éditables\n\nRendre les prompts éditables.\n\n## Cycle cycl-1 — C1 — Inventaire\n\nInventorier les prompts.\n\nPlan du cycle :\n1. puls-1 Capturer les références — À faire  ← toi\n2. bug-1 Crash au démarrage — À faire\n\n## puls-1 — Capturer les références (ta tâche)\n\nCréer les tests de non-régression.\n\n## Contexte d'Exécution PULSE\n\n### [1. System Role: Executor]\nTu exécutes le ticket atomique `puls-1` (Capturer les références) en mode `AUTOPILOT` (poids `STANDARD`).\nRespecte strictement le périmètre de fichiers autorisés et les critères de sortie ci-dessous.\n\n### [2. Active Skills]\n\n#### Skill `skill-ts-strict` (VERIFIED)\n- Périmètre autorisé : `src/lib/**/*.ts`\n\n- Aucun any\n- Vérifier npm run build\n\n### [3. Minimal Context — Fichiers autorisés]\n\n- `src/lib/prompt.ts`\n\n### [4. Pulse Objective, Constraints & Done Criteria]\n- **Objectif :** Figer les prompts actuels\n- **Contraintes strictes :**\n  - Aucun changement de texte\n- **Critère de sortie (Done Criteria) :** `node --test passe`\n\n## Repères techniques PulseDeck\n\n- **Fichier tickets** : `.pulsesdeck/tickets/tickets.csv`\n- **Skills PULSE** : `.pulsesdeck/skills.json`\n- **Graphe de code** : `.pulsesdeck/code-graph.json` (ou `node scripts/code-graph.mjs --around <fichier> --ticket-block`)\n\n## Consignes PulseDeck\n\nConsigne custom sans marqueur\nLa validation humaine finale (HITL) se fait dans PulseDeck après la session : termine par ton rapport HITL, sans attendre de réponse.",
  "session_bug_debug": "/wf-debug Tu travailles sur le projet « DemoApp » dans le dossier /tmp/demo-repo.\nTa tâche : bug bug-1 « Crash au démarrage », dans le cycle cycl-1 « C1 — Inventaire » de la feature feat-1 « Prompts éditables » (flow flow-1).\n\n## Contexte du projet\n\nApplication de démonstration.\n## Feature feat-1 — Prompts éditables\n\nRendre les prompts éditables.\n## Cycle cycl-1 — C1 — Inventaire\n\nInventorier les prompts.\n\nPlan du cycle :\n1. puls-1 Capturer les références — À faire\n2. bug-1 Crash au démarrage — À faire  ← toi\n## bug-1 — Crash au démarrage (ta tâche)\n\nErreur silencieuse au lancement.\n\n## Consignes\n- Tickets : `.pulsesdeck/tickets/tickets.csv` | Graphe : `.pulsesdeck/code-graph.json`.\nCause inconnue : diagnostique sans rien modifier, et termine par la cause racine et le correctif proposé.\n- Mode AUTO : va jusqu'au bout — mets à jour le statut dans .pulsesdeck/tickets/tickets.csv (running → testing pendant les vérifications → done une fois validé) et crée la Pull Request si tout est vert (sinon passe à failed avec une note d'échec).\n",
  "executor_context": "## Contexte d'Exécution PULSE\n\n### [1. System Role: Executor]\nTu exécutes le ticket atomique `puls-1` (Capturer les références) en mode `AUTOPILOT` (poids `STANDARD`).\nRespecte strictement le périmètre de fichiers autorisés et les critères de sortie ci-dessous.\n\n### [2. Active Skills]\n\n#### Skill `skill-ts-strict` (VERIFIED)\n- Périmètre autorisé : `src/lib/**/*.ts`\n\n- Aucun any\n- Vérifier npm run build\n\n### [3. Minimal Context — Fichiers autorisés]\n\n- `src/lib/prompt.ts`\n\n### [4. Pulse Objective, Constraints & Done Criteria]\n- **Objectif :** Figer les prompts actuels\n- **Contraintes strictes :**\n  - Aucun changement de texte\n- **Critère de sortie (Done Criteria) :** `node --test passe`",
  "consignes_feature": [
    "La validation humaine finale (HITL) se fait dans PulseDeck après la session : termine par ton rapport HITL, sans attendre de réponse."
  ],
  "consignes_cycle_plan": [
    "La validation humaine finale (HITL) se fait dans PulseDeck après la session : termine par ton rapport HITL, sans attendre de réponse."
  ],
  "consignes_cycle_run": [
    "La validation humaine finale (HITL) se fait dans PulseDeck après la session : termine par ton rapport HITL, sans attendre de réponse."
  ],
  "consignes_pulse_wf": [
    "La validation humaine finale (HITL) se fait dans PulseDeck après la session : termine par ton rapport HITL, sans attendre de réponse."
  ],
  "consignes_pulse_nowf": [
    "Réalise uniquement cette tâche, sans déborder sur les suivantes du plan.",
    "Appuie-toi sur le code existant du dépôt et ses conventions.",
    "Termine par un résumé court : ce qui a été fait, fichiers modifiés, points à vérifier, ce qui reste."
  ],
  "consignes_bug_debug": [
    "Cause inconnue : diagnostique sans rien modifier, et termine par la cause racine et le correctif proposé.",
    "La validation humaine finale (HITL) se fait dans PulseDeck après la session : termine par ton rapport HITL, sans attendre de réponse."
  ],
  "ai_propose_features": "Consulte en priorité .pulsesdeck/code-graph.json (ou `node scripts/code-graph.mjs --query <mot>`) et n'ouvre que les fichiers P1/P2 utiles. Ne modifie aucun fichier.\n\nProjet : DemoApp\nApplication de démonstration.\n\nFlow flow-1 : Parcours Utilisateur\nObjectif produit global.\n\nSkills PULSE disponibles :\n- skill-ts-strict (VERIFIED) : Strict TypeScript\n\nDécoupe ce Flow en 1 à N Features PULSE livrables (<= 3 Cycles chacune). Pour chaque feature : friction (1–5), appetite (1–3), horizon (min), dependsOnIndices, fichiers P1/P2 probables dans description, et rationale (choix, risques, ADR éventuelle). En français, concis.\n\nRéponds UNIQUEMENT avec un tableau JSON, sans texte autour :\n[{\"title\": \"...\", \"description\": \"objectif, périmètre, critères de succès\", \"files\": [\"src/...\"], \"rationale\": \"pourquoi cette frontière de feature, friction choisie, risques et hors-périmètre\", \"frictionScore\": 3, \"appetiteMaxCycles\": 2, \"initialHorizonMinutes\": 120, \"dependsOnIndices\": [0]}]",
  "ai_propose_cycles_with_pulses": "Consulte en priorité .pulsesdeck/code-graph.json (ou `node scripts/code-graph.mjs --query <mot>`) et n'ouvre que les fichiers P1/P2 utiles. Ne modifie aucun fichier.\n\nProjet : DemoApp\nApplication de démonstration.\n\nFeature feat-1 : Prompts éditables (Friction F2)\nRendre les prompts éditables.\n\nSkills PULSE disponibles :\n- skill-ts-strict (VERIFIED) : Strict TypeScript\n\nDécoupe cette feature en cycles PULSE convergents (étapes techniques cohérentes avec retryBudget et Gate). Liste les fichiers concernés dans description et remplis rationale (pourquoi cet ordre, risques). En français, concis.\nUne pulse est une unité de travail atomique PULSE (LIGHT 5m, STANDARD 15m, HEAVY 35m), avec un résultat vérifiable.\nPrévois en général 2 à 5 cycles et 2 à 6 pulses par cycle.\n\nRéponds UNIQUEMENT avec un tableau JSON, sans texte autour :\n[{\"title\": \"...\", \"description\": \"objectif de l'étape, critère de fin\", \"files\": [\"src/...\"], \"rationale\": \"pourquoi ce cycle et son ordre, hypothèses clés\", \"retryBudget\": 5, \"humanReviewMinutes\": 20, \"pulses\": [{\"title\": \"...\", \"description\": \"ce qu'il faut faire, fichiers probables, critère d'acceptation\", \"rationale\": \"pourquoi cette pulse et ce découpage, risques ou alternatives écartées\", \"weight\": \"LIGHT|STANDARD|HEAVY\", \"executionMode\": \"AUTOPILOT|COPILOT\", \"skillIds\": [\"slug\"], \"promptContract\": {\"contextFiles\": [\"src/...\"], \"objective\": \"...\", \"constraints\": [\"...\"], \"doneCriteria\": \"npm run build\"}}]}]",
  "ai_propose_cycles_without_pulses": "Consulte en priorité .pulsesdeck/code-graph.json (ou `node scripts/code-graph.mjs --query <mot>`) et n'ouvre que les fichiers P1/P2 utiles. Ne modifie aucun fichier.\n\nProjet : DemoApp\nApplication de démonstration.\n\nFeature feat-1 : Prompts éditables (Friction F2)\nRendre les prompts éditables.\n\nSkills PULSE disponibles :\n- skill-ts-strict (VERIFIED) : Strict TypeScript\n\nDécoupe cette feature en cycles PULSE convergents (étapes techniques cohérentes avec retryBudget et Gate). Liste les fichiers concernés dans description et remplis rationale (pourquoi cet ordre, risques). En français, concis.\nPrévois en général 2 à 5 cycles (sans détailler les pulses).\n\nRéponds UNIQUEMENT avec un tableau JSON, sans texte autour :\n[{\"title\": \"...\", \"description\": \"objectif de l'étape, critère de fin\", \"files\": [\"src/...\"], \"rationale\": \"pourquoi ce cycle et son ordre, hypothèses clés\", \"retryBudget\": 5, \"humanReviewMinutes\": 20}]",
  "ai_propose_pulses": "Consulte en priorité .pulsesdeck/code-graph.json (ou `node scripts/code-graph.mjs --query <mot>`) et n'ouvre que les fichiers P1/P2 utiles. Ne modifie aucun fichier.\n\nProjet : DemoApp\nFeature feat-1 : Prompts éditables (Friction F2)\nRendre les prompts éditables.\n\nCycle cycl-1 : C1 — Inventaire\nInventorier les prompts.\n\nSkills PULSE disponibles :\n- skill-ts-strict (VERIFIED) : Strict TypeScript\n\nPulses déjà prévues dans ce cycle :\n- Capturer les références\n\nPropose les pulses atomiques manquantes dans l'ordre : poids (LIGHT/STANDARD/HEAVY), mode (AUTOPILOT/COPILOT), skills, promptContract (contextFiles, objective, constraints, doneCriteria) et rationale. En français, concis.\nRéponds UNIQUEMENT avec un tableau JSON : [{\"title\": \"...\", \"description\": \"...\", \"rationale\": \"pourquoi cette pulse, risques ou choix d'implémentation\", \"weight\": \"LIGHT|STANDARD|HEAVY\", \"executionMode\": \"AUTOPILOT|COPILOT\", \"skillIds\": [\"slug\"], \"promptContract\": {\"contextFiles\": [\"src/...\"], \"objective\": \"...\", \"constraints\": [\"...\"], \"doneCriteria\": \"npm run build\"}}]",
  "ai_suggest_pulse": "Consulte en priorité .pulsesdeck/code-graph.json (ou `node scripts/code-graph.mjs --query <mot>`) et n'ouvre que les fichiers P1/P2 utiles. Ne modifie aucun fichier.\n\nProjet : DemoApp\nApplication de démonstration.\n\nParent : cycl-1 C1 — Inventaire\nInventorier les prompts.\n\nL'utilisateur crée un ticket de type pulse (une session IA). Il a écrit :\nTitre : Nouveau pulse\nDescription :\nDétails\n\nSkills PULSE disponibles :\n- skill-ts-strict (VERIFIED) : Strict TypeScript\n\nTickets existants (pour les liens) :\n- flow-1 (flow) Parcours Utilisateur\n- feat-1 (feature) Prompts éditables\n- cycl-1 (cycle) C1 — Inventaire\n- puls-1 (pulse) Capturer les références\n- bug-1 (bug) Crash au démarrage\n\nRelis ce qu'il a écrit, explore le code pour le confirmer et le préciser, puis complète le ticket selon la méthodologie PULSE (Friction 1–5 et Appetite pour une feature ; budget de retries pour un cycle ; poids, mode, skills et promptContract pour une pulse). Garde son intention, ne l'élargis pas. Rédige en français.\nLa description est en Markdown avec ces sections : \"## Objectif\", \"## Critères d'acceptation\" (liste à cocher), \"## Fichiers et zones concernés\" (chemins réels trouvés dans le code), \"## Points d'attention\".\nLiens : uniquement des identifiants de la liste ci-dessus, type parmi related, depends_on, blocks, duplicate. Aucun lien si rien n'est pertinent.\nAjoute \"weight\" (\"LIGHT\"|\"STANDARD\"|\"HEAVY\"), \"executionMode\" (\"AUTOPILOT\"|\"COPILOT\"), \"skillIds\" (tableau de slugs) et \"promptContract\" ({\"contextFiles\": [], \"objective\": \"...\", \"constraints\": [], \"doneCriteria\": \"...\"}).\n\nRéponds UNIQUEMENT avec un objet JSON :\n{\"title\": \"titre amélioré, court\", \"description\": \"markdown\", \"frictionScore\": 2, \"appetiteMaxCycles\": 3, \"retryBudget\": 5, \"humanReviewMinutes\": 20, \"weight\": \"STANDARD\", \"executionMode\": \"AUTOPILOT\", \"skillIds\": [], \"promptContract\": {\"contextFiles\": [], \"objective\": \"\", \"constraints\": [], \"doneCriteria\": \"\"}, \"links\": [{\"type\": \"related\", \"id\": \"XXX-1\"}], \"cause\": \"known\", \"cycles\": [{\"title\": \"...\", \"description\": \"...\", \"retryBudget\": 5, \"humanReviewMinutes\": 20, \"pulses\": [{\"title\": \"...\", \"description\": \"...\", \"weight\": \"STANDARD\", \"executionMode\": \"AUTOPILOT\", \"skillIds\": [], \"promptContract\": {\"contextFiles\": [], \"objective\": \"\", \"constraints\": [], \"doneCriteria\": \"\"}}]}]}",
  "ai_suggest_feature": "Consulte en priorité .pulsesdeck/code-graph.json (ou `node scripts/code-graph.mjs --query <mot>`) et n'ouvre que les fichiers P1/P2 utiles. Ne modifie aucun fichier.\n\nProjet : DemoApp\nApplication de démonstration.\n\nParent : flow-1 Parcours Utilisateur\nObjectif produit global.\n\nL'utilisateur crée un ticket de type feature. Il a écrit :\nTitre : Nouvelle feature\nDescription :\nDétails\n\nSkills PULSE disponibles :\n- skill-ts-strict (VERIFIED) : Strict TypeScript\n\nTickets existants (pour les liens) :\n- flow-1 (flow) Parcours Utilisateur\n- feat-1 (feature) Prompts éditables\n- cycl-1 (cycle) C1 — Inventaire\n- puls-1 (pulse) Capturer les références\n- bug-1 (bug) Crash au démarrage\n\nRelis ce qu'il a écrit, explore le code pour le confirmer et le préciser, puis complète le ticket selon la méthodologie PULSE (Friction 1–5 et Appetite pour une feature ; budget de retries pour un cycle ; poids, mode, skills et promptContract pour une pulse). Garde son intention, ne l'élargis pas. Rédige en français.\nLa description est en Markdown avec ces sections : \"## Objectif\", \"## Critères d'acceptation\" (liste à cocher), \"## Fichiers et zones concernés\" (chemins réels trouvés dans le code), \"## Points d'attention\".\nLiens : uniquement des identifiants de la liste ci-dessus, type parmi related, depends_on, blocks, duplicate. Aucun lien si rien n'est pertinent.\nAjoute \"frictionScore\" (entier 1 à 5), \"appetiteMaxCycles\" (entier >= 1) et \"cycles\" : le découpage en cycles (avec retryBudget, humanReviewMinutes) et pulses ordonnées (avec weight, executionMode, skillIds, promptContract), 2 à 5 cycles, 2 à 6 pulses par cycle.\n\nRéponds UNIQUEMENT avec un objet JSON :\n{\"title\": \"titre amélioré, court\", \"description\": \"markdown\", \"frictionScore\": 2, \"appetiteMaxCycles\": 3, \"retryBudget\": 5, \"humanReviewMinutes\": 20, \"weight\": \"STANDARD\", \"executionMode\": \"AUTOPILOT\", \"skillIds\": [], \"promptContract\": {\"contextFiles\": [], \"objective\": \"\", \"constraints\": [], \"doneCriteria\": \"\"}, \"links\": [{\"type\": \"related\", \"id\": \"XXX-1\"}], \"cause\": \"known\", \"cycles\": [{\"title\": \"...\", \"description\": \"...\", \"retryBudget\": 5, \"humanReviewMinutes\": 20, \"pulses\": [{\"title\": \"...\", \"description\": \"...\", \"weight\": \"STANDARD\", \"executionMode\": \"AUTOPILOT\", \"skillIds\": [], \"promptContract\": {\"contextFiles\": [], \"objective\": \"\", \"constraints\": [], \"doneCriteria\": \"\"}}]}]}",
  "ai_suggest_bug": "Consulte en priorité .pulsesdeck/code-graph.json (ou `node scripts/code-graph.mjs --query <mot>`) et n'ouvre que les fichiers P1/P2 utiles. Ne modifie aucun fichier.\n\nProjet : DemoApp\nApplication de démonstration.\n\nParent : cycl-1 C1 — Inventaire\nInventorier les prompts.\n\nL'utilisateur crée un ticket de type fix (correction d'un défaut). Il a écrit :\nTitre : Nouveau bug\nDescription :\nDétails\n\nSkills PULSE disponibles :\n- skill-ts-strict (VERIFIED) : Strict TypeScript\n\nTickets existants (pour les liens) :\n- flow-1 (flow) Parcours Utilisateur\n- feat-1 (feature) Prompts éditables\n- cycl-1 (cycle) C1 — Inventaire\n- puls-1 (pulse) Capturer les références\n- bug-1 (bug) Crash au démarrage\n\nRelis ce qu'il a écrit, explore le code pour le confirmer et le préciser, puis complète le ticket selon la méthodologie PULSE (Friction 1–5 et Appetite pour une feature ; budget de retries pour un cycle ; poids, mode, skills et promptContract pour une pulse). Garde son intention, ne l'élargis pas. Rédige en français.\nLa description est en Markdown avec ces sections : \"## Objectif\", \"## Critères d'acceptation\" (liste à cocher), \"## Fichiers et zones concernés\" (chemins réels trouvés dans le code), \"## Points d'attention\".\nLiens : uniquement des identifiants de la liste ci-dessus, type parmi related, depends_on, blocks, duplicate. Aucun lien si rien n'est pertinent.\nAjoute \"cause\": \"known\" si la cause est identifiée ou plausible, sinon \"unknown\".\nAjoute \"weight\" (\"LIGHT\"|\"STANDARD\"|\"HEAVY\"), \"executionMode\" (\"AUTOPILOT\"|\"COPILOT\"), \"skillIds\" (tableau de slugs) et \"promptContract\" ({\"contextFiles\": [], \"objective\": \"...\", \"constraints\": [], \"doneCriteria\": \"...\"}).\n\nRéponds UNIQUEMENT avec un objet JSON :\n{\"title\": \"titre amélioré, court\", \"description\": \"markdown\", \"frictionScore\": 2, \"appetiteMaxCycles\": 3, \"retryBudget\": 5, \"humanReviewMinutes\": 20, \"weight\": \"STANDARD\", \"executionMode\": \"AUTOPILOT\", \"skillIds\": [], \"promptContract\": {\"contextFiles\": [], \"objective\": \"\", \"constraints\": [], \"doneCriteria\": \"\"}, \"links\": [{\"type\": \"related\", \"id\": \"XXX-1\"}], \"cause\": \"known\", \"cycles\": [{\"title\": \"...\", \"description\": \"...\", \"retryBudget\": 5, \"humanReviewMinutes\": 20, \"pulses\": [{\"title\": \"...\", \"description\": \"...\", \"weight\": \"STANDARD\", \"executionMode\": \"AUTOPILOT\", \"skillIds\": [], \"promptContract\": {\"contextFiles\": [], \"objective\": \"\", \"constraints\": [], \"doneCriteria\": \"\"}}]}]}",
  "ai_calibrate": "Consulte en priorité .pulsesdeck/code-graph.json (ou `node scripts/code-graph.mjs --query <mot>`) et n'ouvre que les fichiers P1/P2 utiles. Ne modifie aucun fichier.\n\nTu es **Calibrator**, l'agent de Phase Calibration de la méthode **PULSE**.\nÉvalue l'Indice de Friction (1 à 5) et l'Appetite (nombre max de Cycles) pour cette Feature :\n- 1 (Déterministe ×1.0) : spec figée, pattern déjà en place, risque très faible.\n- 2 (Structurée ×1.2) : implémentation standard multi-fichiers bien cadrée.\n- 3 (Exploratoire ×1.5) : zone partiellement connue, arbitrages d'architecture ou d'UI.\n- 4 (Complexe ×1.9) : fort couplage, dépendances multiples, risques de régression.\n- 5 (R&D / Inconnue ×2.5) : prototype, API/infra non maîtrisée, forte incertitude.\n\nProjet : DemoApp\nApplication de démonstration.\n\nFeature feat-1 : Prompts éditables\nRendre les prompts éditables.\n\nDécoupage actuel :\n- cycl-1 (C1 — Inventaire) : 1 pulse(s)\n\nRéponds UNIQUEMENT avec un objet JSON :\n{\"frictionScore\": 2, \"appetiteMaxCycles\": 3, \"justification\": \"courte justification factuelle\"}",
  "agent_feature": "Consulte en priorité .pulsesdeck/code-graph.json (ou `node scripts/code-graph.mjs --query <mot>`) et n'ouvre que les fichiers concernés (P1/P2). Ne modifie aucun fichier.\n\nTu es un architecte logiciel senior.\nAnalyse cette feature par rapport au code existant :\n1. Modules / fichiers à créer ou modifier et responsabilités de chacun.\n2. Contrats partagés (types, API, schémas, événements) à poser avant de coder.\n3. Choix structurants et couplages à éviter.\n4. Découpage recommandé en étapes (cycles) sans écrire de code.\n\nProjet : DemoApp\nApplication de démonstration.\n\nFeature feat-1 — Prompts éditables\nRendre les prompts éditables.\n\nCycles déjà prévus :\n- cycl-1 C1 — Inventaire (À faire)\n\nRéponds en français, de façon structurée, concise et actionnable (listes courtes, fichiers exacts si trouvés).",
  "agent_cycle": "Consulte en priorité .pulsesdeck/code-graph.json (ou `node scripts/code-graph.mjs --query <mot>`) et n'ouvre que les fichiers concernés (P1/P2). Ne modifie aucun fichier.\n\nTu es un architecte logiciel senior.\nAnalyse ce cycle par rapport au code existant :\n1. Modules / fichiers à créer ou modifier et responsabilités de chacun.\n2. Contrats partagés (types, API, schémas, événements) à poser avant de coder.\n3. Choix structurants et couplages à éviter.\n4. Découpage recommandé en étapes (pulses) sans écrire de code.\n\nProjet : DemoApp\nApplication de démonstration.\n\nFeature parent feat-1 — Prompts éditables\nRendre les prompts éditables.\n\nCycle cycl-1 — C1 — Inventaire\nInventorier les prompts.\n\nPulses déjà prévues :\n- puls-1 Capturer les références (À faire)\n\n## Périmètre & Proximité\n- **P1 (Direct — à modifier)** :\n  - `src/lib/prompt.ts` (contrat pulse)\n- **P2 (Impact — appelants / contrats)** :\n  - *(aucun)*\n- **P3 (Périphérie — contexte / tests)** :\n  - *(aucun)*\n- **À créer** :\n  - *(à compléter si besoin)*\n\nRéponds en français, de façon structurée, concise et actionnable (listes courtes, fichiers exacts si trouvés).",
  "agent_pulse": "Consulte en priorité .pulsesdeck/code-graph.json (ou `node scripts/code-graph.mjs --query <mot>`) et n'ouvre que les fichiers concernés (P1/P2). Ne modifie aucun fichier.\n\nFocus sécurité\n\nProjet : DemoApp\nApplication de démonstration.\n\nCycle parent cycl-1 — C1 — Inventaire\nInventorier les prompts.\n\nPulse puls-1 — Capturer les références\nCréer les tests de non-régression.\n\nRéponds en français, de façon structurée, concise et actionnable (listes courtes, fichiers exacts si trouvés).",
  "pr_actions_nodetail": [
    {
      "id": "review",
      "prompt": "Tu es un reviewer senior exigeant et pragmatique.\nRéalise une revue de code approfondie de cette Pull Request :\n1. Commence par récupérer le diff complet avec `gh pr diff 42` et inspecte les fichiers modifiés si besoin.\n2. Identifie les bugs potentiels, régressions, cas limites non gérés et problèmes de concurrence.\n3. Signale les problèmes de lisibilité, duplication, typage ou dette technique (avec fichier et ligne précise).\n4. Termine par un verdict clair : APPROVE, REQUEST_CHANGES ou COMMENT, avec la liste priorisée des points bloquants vs suggestions.\nNe modifie aucun fichier.\n\nPR #42 : feat: prompts éditables\nAuteur : baptiste | Branches : feat/prompts -> main | Groupe : review | CI : fail\nDiff : +120 -15 (3 fichiers)"
    },
    {
      "id": "testing",
      "prompt": "Tu es un ingénieur QA / test automation.\nÉvalue et vérifie les tests de cette Pull Request :\n1. Inspecte le diff via `gh pr diff 42` et repère les comportements ajoutés ou modifiés.\n2. Exécute les commandes de test / build du projet si disponibles (sans modifier de fichiers) et rapporte les résultats exacts.\n3. Liste les scénarios non couverts : cas nominaux, cas limites, erreurs, et propose des tests concrets (fichier + cas à ajouter).\nNe modifie aucun fichier.\n\nPR #42 : feat: prompts éditables\nAuteur : baptiste | Branches : feat/prompts -> main | Groupe : review | CI : fail\nDiff : +120 -15 (3 fichiers)"
    },
    {
      "id": "security",
      "prompt": "Tu es un auditeur sécurité applicative.\nAudite les changements de cette Pull Request (`gh pr diff 42`) :\n1. Contrôle les entrées utilisateur, commandes shell/IPC, chemins de fichiers, requêtes et permissions.\n2. Vérifie l'absence de secrets, tokens, fuites d'informations ou contournements de garde-fous.\n3. Classe les constats par sévérité (Critique / Élevée / Moyenne / RAS) avec remédiation concrète.\nNe modifie aucun fichier.\n\nPR #42 : feat: prompts éditables\nAuteur : baptiste | Branches : feat/prompts -> main | Groupe : review | CI : fail\nDiff : +120 -15 (3 fichiers)"
    },
    {
      "id": "summary",
      "prompt": "Tu es un tech lead qui prépare un merge.\nRésume fidèlement cette Pull Request à partir de `gh pr diff 42` :\n1. Ce que fait concrètement la PR (en 3-5 puces claires, au-delà du titre).\n2. Modules, contrats ou APIs impactés et effets de bord possibles.\n3. Prérequis ou risques avant merge (migrations, config, conflits, checks CI).\nNe modifie aucun fichier.\n\nPR #42 : feat: prompts éditables\nAuteur : baptiste | Branches : feat/prompts -> main | Groupe : review | CI : fail\nDiff : +120 -15 (3 fichiers)"
    },
    {
      "id": "fix",
      "prompt": "Tu es un développeur senior chargé de finaliser cette Pull Request.\n1. Vérifie l'état de la PR (`gh pr view 42`, commentaires, checks en échec, conflits éventuels).\n2. Place-toi sur la branche de la PR (`gh pr checkout 42` si nécessaire et si le working tree est propre).\n3. Corrige les problèmes demandés / checks en échec / conflits, puis lance les tests et le build pour valider.\n\nPR #42 : feat: prompts éditables\nAuteur : baptiste | Branches : feat/prompts -> main | Groupe : review | CI : fail\nDiff : +120 -15 (3 fichiers)"
    }
  ],
  "pr_fix_detail": "Tu es un développeur senior chargé de finaliser cette Pull Request.\n1. Vérifie l'état de la PR (`gh pr view 42`, commentaires, checks en échec, conflits éventuels).\n2. Place-toi sur la branche de la PR (`gh pr checkout 42` si nécessaire et si le working tree est propre).\n3. Corrige les problèmes demandés / checks en échec / conflits, puis lance les tests et le build pour valider.\n\nPR #42 : feat: prompts éditables\nAuteur : baptiste | Branches : feat/prompts -> main | Groupe : review | CI : fail\nDiff : +120 -15 (3 fichiers)\nMergeability : MERGEABLE (CLEAN)\nReview decision : REVIEW_REQUIRED\n\nDescription :\nDescription de la PR.\n\nFichiers modifiés :\n- src/lib/ai.ts (+50 −10)\n\nChecks en échec :\n- build (FAILURE)\n\nDerniers commentaires :\n- reviewer: Vérifier les tests",
  "chronicler_all": [
    {
      "type": "PHASE_CALIBRATION",
      "prompt": "Tu es **Chronicler**, l'agent de synthèse et d'observabilité PULSE pour le projet **DemoApp**.\nOn prépare le meeting : **1. Phase Calibration** (Fixer l'intention, l'Appetite, l'Indice de Friction (1–5) et découper en Cycles.).\n\nVoici la documentation préparée :\n# PHASE_CALIBRATION\nContenu\n\nProduis :\n1. Un résumé exécutif court (< 3 phrases, factuel, zéro blabla).\n2. 2 à 4 points d'analyse concrets (risques, dérives, goulots).\n3. 2 à 4 actions prioritaires à mener.\n\nRéponds UNIQUEMENT avec un objet JSON valide :\n{\"summary\": \"...\", \"analysis\": [\"...\"], \"actions\": [\"...\"]}"
    },
    {
      "type": "PULSE_SHAPING",
      "prompt": "Tu es **Chronicler**, l'agent de synthèse et d'observabilité PULSE pour le projet **DemoApp**.\nOn prépare le meeting : **2. Pulse Shaping** (Verrouiller les contrats techniques, sélectionner les Skills et calibrer les Pulses.).\n\nVoici la documentation préparée :\n# PULSE_SHAPING\nContenu\n\nProduis :\n1. Un résumé exécutif court (< 3 phrases, factuel, zéro blabla).\n2. 2 à 4 points d'analyse concrets (risques, dérives, goulots).\n3. 2 à 4 actions prioritaires à mener.\n\nRéponds UNIQUEMENT avec un objet JSON valide :\n{\"summary\": \"...\", \"analysis\": [\"...\"], \"actions\": [\"...\"]}"
    },
    {
      "type": "PULSE_DIGEST",
      "prompt": "Tu es **Chronicler**, l'agent de synthèse et d'observabilité PULSE pour le projet **DemoApp**.\nOn prépare le meeting : **3. Pulse Digest** (Lire l'état réel des graphes, les retries consommés et le Loop Drift en < 90s.).\n\nVoici la documentation préparée :\n# PULSE_DIGEST\nContenu\n\nProduis :\n1. Un résumé exécutif court (< 3 phrases, factuel, zéro blabla).\n2. 2 à 4 points d'analyse concrets (risques, dérives, goulots).\n3. 2 à 4 actions prioritaires à mener.\n\nRéponds UNIQUEMENT avec un objet JSON valide :\n{\"summary\": \"...\", \"analysis\": [\"...\"], \"actions\": [\"...\"]}"
    },
    {
      "type": "GATE_REVIEW",
      "prompt": "Tu es **Chronicler**, l'agent de synthèse et d'observabilité PULSE pour le projet **DemoApp**.\nOn prépare le meeting : **4. Gate Review** (Inspecter les preuves, valider les tests/diffs et décider : GO, PATCH ou RECALIBRATE.).\n\nVoici la documentation préparée :\n# GATE_REVIEW\nContenu\n\nProduis :\n1. Un résumé exécutif court (< 3 phrases, factuel, zéro blabla).\n2. 2 à 4 points d'analyse concrets (risques, dérives, goulots).\n3. 2 à 4 actions prioritaires à mener.\n\nRéponds UNIQUEMENT avec un objet JSON valide :\n{\"summary\": \"...\", \"analysis\": [\"...\"], \"actions\": [\"...\"]}"
    },
    {
      "type": "DRIFT_AUDIT",
      "prompt": "Tu es **Chronicler**, l'agent de synthèse et d'observabilité PULSE pour le projet **DemoApp**.\nOn prépare le meeting : **5. Drift Audit** (Analyser les boucles/retries et mettre à jour les Skills et Prompts du projet.).\n\nVoici la documentation préparée :\n# DRIFT_AUDIT\nContenu\n\nProduis :\n1. Un résumé exécutif court (< 3 phrases, factuel, zéro blabla).\n2. 2 à 4 points d'analyse concrets (risques, dérives, goulots).\n3. 2 à 4 actions prioritaires à mener.\n\nRéponds UNIQUEMENT avec un objet JSON valide :\n{\"summary\": \"...\", \"analysis\": [\"...\"], \"actions\": [\"...\"]}"
    }
  ]
};

describe("Prompts de référence (non-régression)", () => {
  it("generateSessionPrompt : flow, feature, cycle (plan & run), pulse (auto & human & fallback), bug (wf-debug)", async () => {
    assert.equal(await promptMod.generateSessionPrompt(projectAuto, all, flow, settings, [skillVerified]), EXPECTED.session_flow);
    assert.equal(await promptMod.generateSessionPrompt(projectAuto, all, feature, settings, [skillVerified]), EXPECTED.session_feature);
    assert.equal(
      await promptMod.generateSessionPrompt(projectAuto, [flow, feature, cycleEmpty], cycleEmpty, settings, [skillVerified]),
      EXPECTED.session_cycle_plan,
    );
    assert.equal(await promptMod.generateSessionPrompt(projectAuto, all, cycleEmpty, settings, [skillVerified]), EXPECTED.session_cycle_run);
    assert.equal(await promptMod.generateSessionPrompt(projectAuto, all, pulseAuto, settings, [skillVerified]), EXPECTED.session_pulse_auto);
    assert.equal(await promptMod.generateSessionPrompt(projectHuman, all, pulseAuto, settings, [skillVerified]), EXPECTED.session_pulse_human);
    assert.equal(await promptMod.generateSessionPrompt(projectFallback, all, pulseAuto, settings, [skillVerified]), EXPECTED.session_pulse_fallback);
    assert.equal(await promptMod.generateSessionPrompt(projectAuto, all, bugDebug, settings, [skillVerified]), EXPECTED.session_bug_debug);
  });

  it("assemblePulseExecutionContext : contexte Executor avec contrat + skill, et vide sans contrat/skill", () => {
    assert.equal(promptMod.assemblePulseExecutionContext(pulseAuto, [skillVerified]), EXPECTED.executor_context);
    assert.equal(promptMod.assemblePulseExecutionContext(flow, [skillVerified]), "");
  });

  it("consignes() : feature, cycle (plan & run), pulse (wf & hors-wf), bug (wf-debug)", () => {
    assert.deepEqual(consignesMod.consignes(feature, "wf-feat", [cycleEmpty], 2, projectAuto, settings), EXPECTED.consignes_feature);
    assert.deepEqual(consignesMod.consignes(cycleEmpty, "wf-cycle", [], 2, projectAuto, settings), EXPECTED.consignes_cycle_plan);
    assert.deepEqual(consignesMod.consignes(cycleEmpty, "wf-cycle", [pulseAuto], 2, projectAuto, settings), EXPECTED.consignes_cycle_run);
    assert.deepEqual(consignesMod.consignes(pulseAuto, "wf-pulse", [], 2, projectAuto, settings), EXPECTED.consignes_pulse_wf);
    assert.deepEqual(consignesMod.consignes(pulseAuto, null, [], 2, projectAuto, settings), EXPECTED.consignes_pulse_nowf);
    assert.deepEqual(consignesMod.consignes(bugDebug, "wf-debug", [], 2, projectAuto, settings), EXPECTED.consignes_bug_debug);
  });

  it("ai.ts : découpes (features, cycles avec/sans pulses, pulses), suggestTicket et Calibrator", () => {
    assert.equal(aiMod.buildProposeFeaturesPrompt(projectAuto, flow, settings, "", [skillVerified]), EXPECTED.ai_propose_features);
    assert.equal(aiMod.buildProposeCyclesPrompt(projectAuto, feature, true, settings, "", [skillVerified]), EXPECTED.ai_propose_cycles_with_pulses);
    assert.equal(aiMod.buildProposeCyclesPrompt(projectAuto, feature, false, settings, "", [skillVerified]), EXPECTED.ai_propose_cycles_without_pulses);
    assert.equal(aiMod.buildProposePulsesPrompt(projectAuto, feature, cycleEmpty, [pulseAuto], settings, "", [skillVerified]), EXPECTED.ai_propose_pulses);
    assert.equal(aiMod.buildSuggestTicketPrompt(projectAuto, all, "pulse", "Nouveau pulse", "Détails", cycleEmpty, settings, "", [skillVerified]), EXPECTED.ai_suggest_pulse);
    assert.equal(aiMod.buildSuggestTicketPrompt(projectAuto, all, "feature", "Nouvelle feature", "Détails", flow, settings, "", [skillVerified]), EXPECTED.ai_suggest_feature);
    assert.equal(aiMod.buildSuggestTicketPrompt(projectAuto, all, "bug", "Nouveau bug", "Détails", cycleEmpty, settings, "", [skillVerified]), EXPECTED.ai_suggest_bug);
    assert.equal(aiMod.buildCalibrateFrictionPrompt(projectAuto, feature, [cycleEmpty], [pulseAuto]), EXPECTED.ai_calibrate);
  });

  it("featureAgents.ts : buildFeatureAgentPrompt sur feature, cycle et pulse", () => {
    assert.equal(faMod.buildFeatureAgentPrompt(faMod.FEATURE_AGENTS[0], projectAuto, feature, [cycleEmpty], undefined, flow, settings), EXPECTED.agent_feature);
    assert.equal(faMod.buildFeatureAgentPrompt(faMod.FEATURE_AGENTS[0], projectAuto, cycleEmpty, [pulseAuto], undefined, feature, settings), EXPECTED.agent_cycle);
    assert.equal(faMod.buildFeatureAgentPrompt(faMod.FEATURE_AGENTS[0], projectAuto, pulseAuto, [], "Focus sécurité", cycleEmpty, settings), EXPECTED.agent_pulse);
  });

  it("prAi.ts : 5 actions PR sans détail et action fix avec détail", () => {
    const actualNoDetail = prAiMod.PR_AI_ACTIONS.map((a) => ({ id: a.id, prompt: prAiMod.buildPrAiPrompt(a, prRow, null) }));
    assert.deepEqual(actualNoDetail, EXPECTED.pr_actions_nodetail);
    assert.equal(prAiMod.buildPrAiPrompt(prAiMod.PR_AI_ACTIONS[4], prRow, prDetail), EXPECTED.pr_fix_detail);
  });

  it("pulseMeetings.ts : Chronicler sur les 5 rituels PULSE", () => {
    const actualMeetings = Object.keys(meetingsMod.MEETING_META).map((t) => ({
      type: t,
      prompt: meetingsMod.buildMeetingAnalysisPrompt(t, `# ${t}\nContenu`, projectAuto),
    }));
    assert.deepEqual(actualMeetings, EXPECTED.chronicler_all);
  });

  it("puls-9 : surcharges prises en compte et schémas JSON préservés", () => {
    const customSettings = {
      ...settings,
      prompts: {
        ai_grounding: "GROUNDING_IA_CUSTOM",
        ai_propose_cycles_with_pulses: "CYCLES_WITH_PULSES_CUSTOM",
        ai_propose_cycles_no_pulses: "CYCLES_NO_PULSES_CUSTOM",
        ai_calibrate_friction: "CALIBRATOR_CUSTOM",
        ai_meeting_chronicler: "CHRONICLER_CUSTOM {{projectName}} {{meetingLabel}} {{meetingPurpose}} {{markdownDoc}}",
        agent_grounding: "GROUNDING_AGENT_CUSTOM",
        agent_output_format: "OUTPUT_FORMAT_CUSTOM",
      },
    };
    const featPrompt = aiMod.buildProposeFeaturesPrompt(projectAuto, flow, customSettings);
    assert.ok(featPrompt.startsWith("GROUNDING_IA_CUSTOM"));
    assert.ok(featPrompt.includes("Réponds UNIQUEMENT avec un tableau JSON"));

    const cycWith = aiMod.buildProposeCyclesPrompt(projectAuto, feature, true, customSettings);
    assert.ok(cycWith.includes("CYCLES_WITH_PULSES_CUSTOM"));
    assert.ok(cycWith.includes('"pulses": ['));

    const cycNo = aiMod.buildProposeCyclesPrompt(projectAuto, feature, false, customSettings);
    assert.ok(cycNo.includes("CYCLES_NO_PULSES_CUSTOM"));
    assert.ok(cycNo.includes("Réponds UNIQUEMENT avec un tableau JSON"));

    const calPrompt = aiMod.buildCalibrateFrictionPrompt(projectAuto, feature, [cycleEmpty], [pulseAuto], customSettings);
    assert.ok(calPrompt.startsWith("GROUNDING_IA_CUSTOM"));
    assert.ok(calPrompt.includes("CALIBRATOR_CUSTOM"));
    assert.ok(calPrompt.includes('{"frictionScore": 2'));

    const meetPrompt = meetingsMod.buildMeetingAnalysisPrompt("GATE_REVIEW", "DOC_TEST", projectAuto, customSettings);
    assert.ok(meetPrompt.includes("CHRONICLER_CUSTOM DemoApp"));
    assert.ok(meetPrompt.includes("DOC_TEST"));
    assert.ok(meetPrompt.includes('{"summary": "...", "analysis": ["..."], "actions": ["..."]}'));

    const agentPrompt = faMod.buildFeatureAgentPrompt(faMod.FEATURE_AGENTS[0], projectAuto, feature, [cycleEmpty], undefined, flow, customSettings);
    assert.ok(agentPrompt.startsWith("GROUNDING_AGENT_CUSTOM"));
    assert.ok(agentPrompt.endsWith("OUTPUT_FORMAT_CUSTOM"));
  });

  it("puls-12 : repli décidé sur le modèle brut et consignes() sans {{…}} non résolus", async () => {
    const projectWithLiteralName = {
      ...projectAuto,
      prompts: { session_pulse: "Focus DemoApp sans marqueur {{inconnu}}" },
    };
    const prompt = await promptMod.generateSessionPrompt(projectWithLiteralName, all, pulseAuto, settings, [skillVerified]);
    assert.ok(prompt.includes("## puls-1 — Capturer les références (ta tâche)"));
    assert.ok(prompt.includes("## Consignes PulseDeck"));
    assert.ok(prompt.includes("Focus DemoApp sans marqueur"));
    assert.ok(!prompt.includes("{{inconnu}}"));

    const flowProject = {
      ...projectAuto,
      prompts: { session_flow: "Flow custom {{ticketId}} {{inconnu}}" },
    };
    const flowLines = consignesMod.consignes(flow, "wf-feat", [feature], 2, flowProject, settings);
    assert.equal(flowLines[0], "Flow custom flow-1");
  });

  it("puls-10 : surcharges session_* (executor, modes, debug, consignes, reply) prises en compte", async () => {
    const customSettings = {
      ...settings,
      prompts: {
        session_executor_role: "EXEC_CUSTOM {{ticketId}} {{executionMode}} {{weight}}",
        session_mode_auto: "AUTO_CUSTOM {{ticketsCsv}}",
        session_mode_manual: "MANUAL_CUSTOM {{ticketsCsv}}",
        session_debug_note: "DEBUG_CUSTOM",
        session_consigne_no_wf: "NOWF_1\nNOWF_2",
        session_consigne_hitl: "HITL_CUSTOM",
        session_consigne_summary: "SUMMARY_CUSTOM",
        session_reply_followup: "REPLY_CUSTOM {{ticketId}} {{replyText}}",
      },
    };
    const execCtx = promptMod.assemblePulseExecutionContext(pulseAuto, [skillVerified], projectAuto, customSettings);
    assert.ok(execCtx.includes("EXEC_CUSTOM puls-1 AUTOPILOT STANDARD"));

    const autoPrompt = await promptMod.generateSessionPrompt(projectAuto, all, pulseAuto, customSettings, [skillVerified]);
    assert.ok(autoPrompt.includes("AUTO_CUSTOM .pulsesdeck/tickets/tickets.csv"));
    assert.ok(autoPrompt.includes("EXEC_CUSTOM puls-1 AUTOPILOT STANDARD"));

    const manPrompt = await promptMod.generateSessionPrompt(projectHuman, all, pulseAuto, customSettings, [skillVerified]);
    assert.ok(manPrompt.includes("MANUAL_CUSTOM .pulsesdeck/tickets/tickets.csv"));

    const dbgPrompt = await promptMod.generateSessionPrompt(projectAuto, all, bugDebug, customSettings, [skillVerified]);
    assert.ok(dbgPrompt.includes("DEBUG_CUSTOM"));

    assert.deepEqual(consignesMod.consignes(pulseAuto, null, [], 2, projectAuto, customSettings), [
      "NOWF_1",
      "NOWF_2",
      "SUMMARY_CUSTOM",
    ]);
    assert.deepEqual(consignesMod.consignes(bugDebug, "wf-debug", [], 2, projectAuto, customSettings), [
      "DEBUG_CUSTOM",
      "HITL_CUSTOM",
    ]);

    const promptsCfgMod = await vite.ssrLoadModule("/src/lib/promptsConfig.ts");
    const reply = promptsCfgMod.resolvePrompt("session_reply_followup", projectAuto, customSettings, {
      ticketId: "puls-1",
      ticketTitle: "Titre",
      replyText: "OK",
    });
    assert.equal(reply, "REPLY_CUSTOM puls-1 OK");
  });

  it("puls-11 : surcharges ai_pr_* (projet et globale) et remplacement <PR_NUMBER>", () => {
    const customSettings = {
      ...settings,
      prompts: {
        ai_pr_review: "GLOBAL_REVIEW #<PR_NUMBER>",
        ai_pr_testing: "GLOBAL_TESTING #<PR_NUMBER>",
        ai_pr_security: "GLOBAL_SECURITY #<PR_NUMBER>",
        ai_pr_summary: "GLOBAL_SUMMARY #<PR_NUMBER>",
        ai_pr_fix: "GLOBAL_FIX #<PR_NUMBER>",
      },
    };
    const customProject = {
      ...projectAuto,
      prompts: {
        ai_pr_review: "PROJECT_REVIEW #<PR_NUMBER>",
      },
    };
    assert.ok(prAiMod.buildPrAiPrompt(prAiMod.PR_AI_ACTIONS[0], prRow, null, customProject, customSettings).startsWith("PROJECT_REVIEW #42"));
    assert.ok(prAiMod.buildPrAiPrompt(prAiMod.PR_AI_ACTIONS[1], prRow, null, customProject, customSettings).startsWith("GLOBAL_TESTING #42"));
    assert.ok(prAiMod.buildPrAiPrompt(prAiMod.PR_AI_ACTIONS[2], prRow, null, customProject, customSettings).startsWith("GLOBAL_SECURITY #42"));
    assert.ok(prAiMod.buildPrAiPrompt(prAiMod.PR_AI_ACTIONS[3], prRow, null, customProject, customSettings).startsWith("GLOBAL_SUMMARY #42"));
    assert.ok(prAiMod.buildPrAiPrompt(prAiMod.PR_AI_ACTIONS[4], prRow, null, customProject, customSettings).startsWith("GLOBAL_FIX #42"));
  });

  it("puls-11b : clés ForgejoView & CodeMapView (références, surcharges et caractères spéciaux $& / ${{)", async () => {
    const promptsCfgMod = await vite.ssrLoadModule("/src/lib/promptsConfig.ts");
    const prDefault = promptsCfgMod.resolvePrompt("ai_forgejo_audit_pr", projectAuto, settings, {
      prNumber: 7,
      prTitle: "Titre",
      headRef: "feat/x",
      baseRef: "main",
      mission: "Revue $& $1",
      diff: "${{ secrets.TOKEN }} + $&",
    });
    assert.ok(prDefault.includes("Revue $& $1"));
    assert.ok(prDefault.includes("${{ secrets.TOKEN }} + $&"));

    const customSettings = {
      ...settings,
      prompts: {
        ai_forgejo_audit_pr: "FJ_PR #{{prNumber}} {{mission}}",
        ai_forgejo_audit_branches: "FJ_BRANCHES {{owner}}/{{repoName}}",
        ai_forgejo_audit_commit: "FJ_COMMIT {{shortSha}}",
        ai_forgejo_ci_diagnostic: "FJ_CI {{ciCmd}} {{exitCode}}",
        ai_forgejo_doc_sync: "FJ_DOC {{projectName}}",
        ai_forgejo_obsidian_brain: "FJ_BRAIN {{projectPrefix}}",
        ai_codemap_analysis: "CODEMAP_CUSTOM {{summaryJson}}",
      },
    };
    assert.equal(promptsCfgMod.resolvePrompt("ai_forgejo_audit_pr", projectAuto, customSettings, { prNumber: 7, mission: "sec" }), "FJ_PR #7 sec");
    assert.equal(promptsCfgMod.resolvePrompt("ai_forgejo_audit_branches", projectAuto, customSettings, { owner: "b", repoName: "p" }), "FJ_BRANCHES b/p");
    assert.equal(promptsCfgMod.resolvePrompt("ai_forgejo_audit_commit", projectAuto, customSettings, { shortSha: "abc" }), "FJ_COMMIT abc");
    assert.equal(promptsCfgMod.resolvePrompt("ai_forgejo_ci_diagnostic", projectAuto, customSettings, { ciCmd: "npm test", exitCode: 1 }), "FJ_CI npm test 1");
    assert.equal(promptsCfgMod.resolvePrompt("ai_forgejo_doc_sync", projectAuto, customSettings, { projectName: "DemoApp" }), "FJ_DOC DemoApp");
    assert.equal(promptsCfgMod.resolvePrompt("ai_forgejo_obsidian_brain", projectAuto, customSettings, { projectPrefix: "DEM" }), "FJ_BRAIN DEM");
    assert.equal(promptsCfgMod.resolvePrompt("ai_codemap_analysis", projectAuto, customSettings, { summaryJson: "{}" }), "CODEMAP_CUSTOM {}");
  });

  it("puls-13 : registre PROMPT_TRIGGERS complet, unique et compatible PromptsEditor", async () => {
    const promptsCfgMod = await vite.ssrLoadModule("/src/lib/promptsConfig.ts");
    const triggers = promptsCfgMod.PROMPT_TRIGGERS;
    assert.equal(triggers.length, 43);
    const keys = triggers.map((t) => t.key);
    assert.equal(new Set(keys).size, keys.length, "clés dupliquées dans PROMPT_TRIGGERS");
    for (const t of triggers) {
      assert.ok(
        t.key.startsWith("session_") || t.key.startsWith("ai_") || t.key.startsWith("agent_"),
        `clé ${t.key} invisible dans PromptsEditor (préfixe attendu session_/ai_/agent_)`,
      );
      assert.ok(t.label.trim().length > 0, `label vide pour ${t.key}`);
      assert.ok(t.hint.trim().length > 0, `hint vide pour ${t.key}`);
      assert.ok(t.defaultValue.trim().length > 0, `defaultValue vide pour ${t.key}`);
    }
  });
});
