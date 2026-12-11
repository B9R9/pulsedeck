# PULSE State — pulsesdeck

## Feature Active
- **Nom :** `feat-4` (`flow-3`) — Registre unifié des agents (IA & Scripts) et onglet général *(Note : `flow-1` en attente)*
- **Statut :** `running` *(en cours sur `cycl-9` — branche `feat/cycl-3-migration-registre`)*
- **Indice de Friction :** `3/5` *(Multiplicateur : 1.5x)*
- **Appetite :** `3 Cycles` *(Alerte : 4 Cycles créés `cycl-7`..`cycl-10`)*
- **Projected Span Total :** `180m` *(120m base × 1.5x ; horizon ticket `150m`)*
- **Loop Drift Cumulé :** `+0m`

---

## Cycles & Pulses
- **`cycl-7`** — Modèle `AgentDefinition`, validation et tests Node (`done`, 0/3 retries) : `puls-21` (`done`), `puls-22` (`done`), `puls-23` (`done`) — *Gate Review non archivée dans `.pulsesdeck/rituals/`*
- **`cycl-8`** — Persistance `.pulsesdeck/agents.json` (`done`, 0/4 retries) : `puls-24` (`done`), `puls-25` (`done`), `puls-26` (`done`) — *Gate Review non archivée dans `.pulsesdeck/rituals/`*
- **`cycl-9`** — Exécution sécurisée des agents-scripts (Rust & `api.ts`) (`running`, 0/5 retries) :
  - `puls-27` (`running`, WIP non commité dans `src-tauri/src/lib.rs`)
  - `puls-28` (`running`, WIP non commité dans `src/lib/api.ts`)
  - `puls-29` (`todo`)
  - `puls-30` (`todo`)
- **`cycl-10`** — Vue `AgentsRegistryModal` et onglet Agents dans `Hud.tsx` (`todo`, 0/4 retries) : `puls-31` (`todo`), `puls-32` (`todo`)

---

## Journal de Dérive & Décisions Récentes
- *[2026-12-10]* : Point Gate Review de fin de journée : aucun Cycle prêt pour la Gate (`cycl-9` toujours `running` — `puls-27` et `puls-28` en WIP non commité dans `src-tauri/src/lib.rs` et `src/lib/api.ts`, `puls-29` et `puls-30` encore `todo`). Preuves re-vérifiées : `npm run build`, `node --test scripts/*.test.mjs` (53/53) et `cargo test` (17/17) verts. Décisions de `retro-2026-12-09.md` toujours en attente (Appetite `feat-4` `4/3`, Gates `cycl-7`/`cycl-8` non archivées, artefacts runtime non trackés).
- *[2026-12-09]* : Point Gate Review de fin de journée : aucun Cycle prêt pour la Gate (`cycl-9` toujours `running` — `puls-27` et `puls-28` en WIP non commité dans `src-tauri/src/lib.rs` et `src/lib/api.ts`, `puls-29` et `puls-30` `todo`). Preuves re-vérifiées : `npm run build`, `node --test scripts/*.test.mjs` (53/53) et `cargo test` (17/17) verts. `retro-2026-12-09.md` présent dans `.pulsesdeck/rituals/` (décisions en attente) ; alertes maintenues sur l'Appetite `feat-4` (`4/3` Cycles) et les Gates `cycl-7`/`cycl-8` non archivées.
- *[2026-12-08]* : Point Gate Review de fin de journée : `state.md` resynchronisé sur `flow-3` / `feat-4` (`cycl-9` en cours, `puls-27` et `puls-28` non commités mais `cargo test` 17/17, `node --test` 53/53 et `npm run build` verts). Pas de Cycle en `gate_pending` ; alerte dépassement Appetite (`4` Cycles pour `3` prévus) et Gates `cycl-7`/`cycl-8` manquantes.
- *[2026-12-07]* : `cycl-3` (`feat-2` C2 — `puls-9`, `puls-12`, `puls-10`, `puls-11`, `puls-11b`, `puls-13`) migré vers `PROMPT_TRIGGERS` (43 clés au total, toutes préfixées `session_`/`ai_`/`agent_`), repli `generateSessionPrompt`/`consignes()` corrigé sur le modèle brut, 27/27 tests et `npm run build` verts sur `feat/cycl-3-migration-registre`.
- *[2026-12-07]* : `cycl-4` (`feat-3` C1 — `puls-14` & `puls-15`) codé, revu (`arch_gate` Opus + `neon_reviewer`) et vérifié (`promptBudget.test.mjs` 8/8, `pulseEngine.test.mjs` 6/6, `npm run build` OK) sur `feat/cycl-4-budget-prompts` ; en attente de livraison / Gate Review.
- *[2026-12-07]* : `puls-8` (`feat-2` / `cycl-2`) codée et testée (suppression de `FeatureAgent.defaultPrompt` et des 6 entrées dans `src/lib/featureAgents.ts`, 0 écart avec `PROMPT_TRIGGERS`, `prompts.test.mjs` 7/7, `pulseEngine.test.mjs` 6/6, `npm run build` OK) ; arrêt sur `guard.sh pulse` (`rc=2`, `N=13 > 3`, `L=257 > 120` dû aux changements non commités de `puls-7` dans le working tree, carnet `docs/runs/run-20261207-190549.md`, statut `failed`).
- *[2026-12-07]* : `puls-7` (`feat-2` / `cycl-2`) codée et testée (`buildSuggestTicketPrompt`, `buildCalibrateFrictionPrompt`, `buildMeetingAnalysisPrompt` + `scripts/prompts.test.mjs` 7/7, `pulseEngine.test.mjs` 6/6, `npm run build` OK) ; arrêt sur `guard.sh pulse` (`rc=2`, `N=11 > 3`, `L=205 > 120` hors périmètre `pulse`, carnet `docs/runs/run-20261207-185101.md`, statut `failed`).
- *[2026-12-07]* : `puls-4` (`feat-1` / `cycl-1`) en `review` : garde ajoutée sur les actions du menu natif (`Hud.tsx` / `Modals.tsx`, 43 lignes) pour ne pas contourner l'avertissement de fermeture de `PromptsModal` ; `npm run build` OK (`tsc --noEmit && vite build`). En attente des 6 vérifications manuelles dans l'app Tauri (`npm run app`).
- *[2026-12-07]* : `puls-3` (`feat-1` / `cycl-1`) `done`, `npm run build` OK, `0` retry. Scripts `wf` refusés par les permissions (pas de carnet de run). Non essayé dans l'application (`puls-4`) ; non commité. Commentaire obsolète « Réglages → Prompts » dans `src/lib/prompt.ts:248` (hors périmètre).
- *[2026-12-07]* : `puls-2` (`feat-1` / `cycl-1`) `done`, `npm run build` OK, `0` retry. Non essayé dans l'application (prévu en `puls-4`) ; commit et PR restent à faire.
- *[2026-12-07]* : `puls-1` (`feat-1` / `cycl-1`) codée, `npm run build` OK, `0` retry. En `testing` : essai dans l'application, commit et PR restent à faire.
- *[2026-12-07]* : Unification `.pulsedeck/` → `.pulsesdeck/`, tri hiérarchique de `tickets.csv`, création de `feat-4` et `feat-5`.
- *[2026-12-07]* : `feat-5` (Niveau Flow + trace `## Réflexion & Décisions`) livrée en 3 Cycles (`C1`–`C3`), `0` retry, `+0m` Loop Drift (`done`).
