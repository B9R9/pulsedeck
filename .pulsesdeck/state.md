# PULSE State — pulsesdeck

## Feature Active
- **Nom :** `flow-1` — Feature: onglet Release / Hotfix *(reprise en attente)*
- **Statut :** `calibration`
- **Indice de Friction :** `4/5` *(Multiplicateur : 1.9x)*
- **Appetite :** `99 Cycles`
- **Projected Span Total :** `À calculer après découpage`
- **Loop Drift Cumulé :** `+0m`

---

## Cycles & Pulses
*(En attente de découpage de `feat-1`, ou bascule vers `feat-4`)*

---

## Journal de Dérive & Décisions Récentes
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
