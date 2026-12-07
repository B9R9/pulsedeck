# AGENTS.md — Méthode PULSE (PulsesDeck)

Tout agent ou sous-agent intervenant sur ce dépôt **doit connaître et respecter la méthode PULSE** (*Paced, Unified, Loop-bounded, Shaped & Skilled, Evidenced*).

## 1. Sources de vérité
- **État vivant :** `.pulsesdeck/state.md` (Feature active, Friction, Projected Span, Cycles, Pulses, Loop Drift).
- **Skills & garde-fous :** `.pulsesdeck/skills/*.md` (chaque erreur récurrente devient une règle durable).
- **Historique des rituels :** `.pulsesdeck/rituals/`.
- **Guide complet :** `docs/pulse-semaine-type.md`.

## 2. Structure & Paramètres PULSE
- **Hiérarchie :** `Feature` → `Cycles` → `Pulses`.
- **Poids des Pulses :** `Light` (`5m`), `Standard` (`15m`), `Heavy` (`35m`).
- **Indice de Friction (`F1`–`F5`) :** F1=`1.0x`, F2=`1.2x`, F3=`1.5x`, F4=`1.9x`, F5=`2.5x` *(Skill `VERIFIED` = bonus `×0.9`)*.
- **Appetite :** budget maximum de Cycles d'une Feature (tout dépassement doit être tranché avant exécution).
- **Modes d'exécution :**
  - `Autopilot` : exécutable de façon autonome selon le contrat du Pulse.
  - `Co-pilot` : collaboration / validation humaine requise.
  - `Gate` : point de décision humaine obligatoire en fin de Cycle.

## 3. Garde-fous non négociables
1. **Zéro code sans contrat :** ne jamais démarrer un Cycle (`IN_FLOW`) ou un Pulse sans fichiers cibles précis, Skill actif si pertinent et **Done Criteria** vérifiable.
2. **WIP strict :** `Autopilot WIP ≤ 2`, `Co-pilot WIP ≤ 1`, `Pulses en parallèle (wf-cycle) = 2 max/vague`.
3. **Circuit Breaker (`retryBudget`) :** si le budget de retries d'un Cycle est épuisé, **stopper immédiatement** et diagnostiquer — ne jamais relancer en boucle.
4. **Pas de passage implicite entre Cycles :** la **Gate Review** sur preuves (diffs + tests/build) est obligatoire avant d'ouvrir le Cycle suivant.
5. **Mise à jour continue :** mettre à jour `.pulsesdeck/state.md` dès qu'un Pulse démarre, consomme un retry, est validé ou qu'un rituel conclut.

## 4. Les 5 Rituels PULSE
1. **Phase Calibration** *(ouverture de Feature)* : fixer l'objectif, les critères de succès, la Friction (`F1`–`F5`), l'Appetite, le découpage en Cycles et le **Projected Span**.
2. **Pulse Shaping** *(avant un Cycle)* : verrouiller les contrats (fichiers, Skills, `retryBudget`, Done Criteria).
3. **Pulse Digest** *(point d'étape)* : résumé factuel < 10 lignes (Pulses terminés, retries, Loop Drift, alertes, prochaine action).
4. **Gate Review** *(clôture de Cycle)* : inspecter les preuves et faire trancher `GO` (Cycle suivant), `PATCH` (1–2 micro-pulses correctifs) ou `RECALIBRATE` (ajuster Friction/Span). Bilan enregistré dans `.pulsesdeck/rituals/gate-c[X]-[date].md`.
5. **Drift Audit** *(clôture de Feature / après Circuit Breaker)* : analyser les retries et ajouter une règle de garde-fou dans `.pulsesdeck/skills/<skill>.md`.
