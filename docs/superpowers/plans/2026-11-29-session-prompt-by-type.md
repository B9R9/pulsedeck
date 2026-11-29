# Prompt et workflow par type de ticket — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Une session lancée depuis un ticket feature, cycle ou pulse reçoit le bon workflow et le bon bloc de consignes.

**Architecture:** `workflowFor` ajoute le type du ticket comme défaut. `generateSessionPrompt` garde ses sections communes et choisit le bloc « Consignes PulseDeck » selon le type via une fonction `consignes`.

**Tech Stack:** TypeScript, React, Vite (`npm run build` = `tsc --noEmit` + vite). Pas de runner de tests dans le dépôt.

**Spec:** `docs/superpowers/specs/2026-11-29-session-prompt-by-type-design.md`

## Global Constraints

- Types de ticket: `"feature" | "cycle" | "pulse" | "bug"` (`src/lib/types.ts:1`). La feat s'appelle `feature` dans le code, `wf-feat` pour le workflow.
- Ordre de `workflowFor`: override `ticket.workflow` (`"none"` = aucun), puis bug (`wf-debug` si `cause === "unknown"`, sinon `wf-fix`), puis type (feature → `wf-feat`, cycle → `wf-cycle`, pulse → `wf-pulse`), puis workflow du projet (`"none"` = aucun).
- La consigne « Ne commit pas et ne push pas » est retirée partout.
- Un prompt avec workflow commence par `/<wf> ` (déclenche la commande). Ne pas changer ce format.
- Textes du prompt en français. Override localStorage inchangé.
- Fichiers touchés: `src/lib/workflow.ts`, `src/lib/prompt.ts` uniquement.

## Review Focus

- Pulse orpheline (sans parent): pas de section cycle, workflow `wf-pulse`.
- Cycle sans aucune pulse: le prompt dit « Aucune pulse » et demande de découper d'abord.
- Feature sans cycle enfant: la consigne feat reste valable (découpe).
- Ticket avec `workflow: "none"`: aucun workflow, consignes génériques.
- Bug enfant d'un cycle: reste `wf-fix` / `wf-debug` (le type bug prime sur le défaut par type).

---

### Task 1: Workflow par défaut selon le type

**Files:**
- Modify: `src/lib/workflow.ts:127-131` (`workflowFor`)

**Interfaces:**
- Produces: `workflowFor(project, ticket)` retourne `"wf-feat"` pour `type: "feature"`, `"wf-cycle"` pour `type: "cycle"`, `"wf-pulse"` pour `type: "pulse"`, quand ni `ticket.workflow` ni le type bug ne s'appliquent. Signature inchangée. Mise à jour du commentaire JSDoc.

- [ ] **Step 1: Écrire la vérification (échoue d'abord)**

Run depuis la racine du worktree:
```bash
node --experimental-strip-types -e '
import("./src/lib/workflow.ts").then(({ workflowFor: w }) => {
  const p = { workflow: "wf-pulse" };
  const eq = (a, b) => { if (a !== b) { console.error("FAIL", a, "!=", b); process.exit(1); } };
  eq(w(p, { type: "feature" }), "wf-feat");
  eq(w(p, { type: "cycle" }), "wf-cycle");
  eq(w(p, { type: "pulse" }), "wf-pulse");
  eq(w(p, { type: "bug" }), "wf-fix");
  eq(w(p, { type: "bug", cause: "unknown" }), "wf-debug");
  eq(w(p, { type: "cycle", workflow: "wf-pulse" }), "wf-pulse");
  eq(w(p, { type: "cycle", workflow: "none" }), null);
  eq(w(null, { type: "cycle" }), "wf-cycle");
  console.log("OK");
});'
```
Expected: `FAIL wf-pulse != wf-feat`. Si Node refuse `--experimental-strip-types` (Node < 22.6), lancer le même script avec `npx tsx -e`.

- [ ] **Step 2: Implémenter** dans `workflowFor` : après la ligne bug, retourner le workflow du type via une table `{ feature: "wf-feat", cycle: "wf-cycle", pulse: "wf-pulse" }`, puis garder la ligne projet existante en dernier recours. Garder la ligne `ticket?.workflow` en tête.

- [ ] **Step 3: Relancer la vérification** — Expected: `OK`.

- [ ] **Step 4: Commit**
```bash
git add src/lib/workflow.ts
git commit -m "feat(workflow): workflow par défaut selon le type du ticket"
```

### Task 2: Bloc de consignes par type

**Files:**
- Create: `src/lib/consignes.ts`
- Modify: `src/lib/prompt.ts` (fin de `generateSessionPrompt`, lignes ~71-93 actuelles)

**Interfaces:**
- Consumes: `workflowFor` (Task 1), `STATUS_LABELS`, `section`.
- Produces: fonction exportée `consignes(ticket: Ticket, wf: string | null, children: Ticket[]): string[]` retournant les lignes du bloc « Consignes PulseDeck ». `children` = tickets dont `parent === ticket.id`, triés par `order`.

Contenu par cas (formulation exacte laissée au builder, éléments obligatoires):

- `ticket.type === "feature"`: découpe la feature en cycles, aucun code ; « termine en demandant « Veux-tu lancer le cycle <id du premier cycle sans dépendance> ? » sans le lancer ».
- `ticket.type === "cycle"`: bloc « Pulses du cycle » listant `id titre — statut` (via `STATUS_LABELS`) pour chaque enfant, ou la phrase « Aucune pulse : découpe d'abord le cycle en pulses, puis exécute-les ». Rappel de respecter les `## Points critiques` de la description.
- `ticket.type === "pulse"` ou bug: code direct, consignes actuelles hors « Ne commit pas ».
- `wf === "wf-debug"`: garder la ligne « Cause inconnue : diagnostique sans rien modifier… ».
- Toujours quand `wf` défini: « La validation humaine finale (HITL) se fait dans PulseDeck après la session : termine par ton rapport HITL, sans attendre de réponse. » (inchangé). **Supprimer** « Ne commit pas et ne push pas. »
- Sans `wf` (`workflow: "none"`): bloc « Consignes » générique actuel, inchangé, sauf pour feature/cycle qui gardent leur ligne spécifique.
- Le bloc « Plan du cycle » d'une pulse enfant reste tel quel.

- [ ] **Step 1: Écrire la vérification (échoue d'abord)**

`prompt.ts` dépend de `vault` (Tauri) et ne s'importe pas sous Node. Mettre `consignes` dans un nouveau fichier pur `src/lib/consignes.ts` (importe seulement `./types`, exporte `consignes`), et écrire la vérification avec `node --experimental-strip-types -e 'import("./src/lib/consignes.ts").then(...)'` (même style que Task 1). Assertions:
  - feature + children [] + wf `wf-feat` → contient `Veux-tu lancer le cycle`, ne contient pas `Ne commit pas`.
  - cycle + children [] → contient `Aucune pulse`.
  - cycle + 2 pulses (`status: "todo"`) → contient les deux ids et leur statut, pas `Aucune pulse`.
  - pulse + wf `wf-pulse` → contient `HITL`, ne contient pas `Ne commit pas`.
  - bug + wf `wf-debug` → contient `diagnostique sans rien modifier`.
  - cycle + wf `null` → contient `Pulses du cycle` ou `Aucune pulse`.
Expected avant implémentation: échec (module/fonction absente).

- [ ] **Step 2: Implémenter** `consignes` (dans `src/lib/consignes.ts` si l'extraction est nécessaire, sinon dans `prompt.ts`) et l'utiliser dans `generateSessionPrompt` : calculer `children`, passer `wf = workflowFor(project, ticket)`, remplacer les deux blocs « Consignes PulseDeck » / « Consignes » par `section(wf ? "Consignes PulseDeck" : "Consignes", consignes(...).join("\n"))`, garder `return \`/${wf} ${p}\`` quand `wf`.

- [ ] **Step 3: Relancer la vérification** — Expected: `OK`.

- [ ] **Step 4: Vérifier le typage et le build**

Run: `npm run build`
Expected: `tsc --noEmit` sans erreur, build vite OK.

- [ ] **Step 5: Vérification manuelle** (`npm run app`): dans l'onglet Tickets, ouvrir une feature, un cycle sans pulse, un cycle avec pulses, une pulse. Le chip du workflow et le prompt injecté correspondent au type.

- [ ] **Step 6: Commit**
```bash
git add src/lib/prompt.ts src/lib/consignes.ts
git commit -m "feat(prompt): consignes injectées selon feature, cycle ou pulse"
```
