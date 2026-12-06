# Guide d'Implémentation : Intégrer pleinement la méthode PULSE dans PulseDeck

Ce document présente l'architecture cible et la feuille de route pour faire de **PULSE** le système d'exploitation natif de **PulseDeck**.

---

## 1. Architecture UI de PulseDeck sous PULSE

1. **Tableau de Bord Portfolio (Flux View) :**
   * Affiche les Features actives avec leur **Indice de Friction (`F1`–`F5`)**, leur **Appetite**, et l'indicateur de **WIP Limit** (ex: `2/2 Cycles Autopilot actifs`).
   * Encart supérieur **Pulse Digest** mis à jour en temps réel par l'agent *Chronicler*.
2. **Workspace Feature (Le Séquenceur Temporel) :**
   * **Header :** Jauge globale *Agent Compute vs Human Attention*, badge de Friction et bouton d'accès aux rituels.
   * **Timeline Dual-Track :** Visualisation en cascade des Cycles (`C1`, `C2`, `C3`), de leurs **Skills** associés et des marqueurs de **Gates**.
   * **Inspecteur de Cycle (Drawer latéral) :** Onglets dédiés au *Pulse Shaping* (éditeur de contrats & sélection de Skills), à l'exécution des Pulses, et à la *Gate Review* (`GO` / `PATCH` / `RECALIBRATE`).
3. **Bibliothèque Cognitive (Skills & Agents Registry) :**
   * Vue dédiée permettant de consulter, tester et faire évoluer les `project_skills`, suivre leur taux moyen de retry (`avg_retry_rate`) et valider les améliorations suggérées par les *Drift Audits*.

---

## 2. Séquence d'Assemblage du Contexte d'Exécution (Runtime)

Lorsqu'un Pulse démarre dans le moteur de graphe de PulseDeck, le runtime assemble dynamiquement le contexte dans cet ordre strict :

```text
[1. System Role: Executor]
       +
[2. Active Skills: instructions_md des skill_ids attachés au Pulse]
       +
[3. Minimal Context: contenu des context_files du prompt_contract]
       +
[4. Pulse Objective & Constraints + Done Criteria]
```

À la fin de l'exécution, **Sentinel** exécute la `verification_command` :
* **Succès (`exit 0`) :** Pulse marqué `PASSED`, calcul de `actual_duration_seconds`, mise à jour du *Projected Span*.
* **Échec (`exit != 0`) :** Incrément de `retry_count`. Si `retry_count <= retry_budget`, renvoi de la trace d'erreur à l'Executor pour correction ciblée. Sinon, déclenchement du **Circuit Breaker** et notification immédiate dans le *Pulse Digest*.

---

## 3. Plan de Déploiement en 4 Étapes

1. **Étape 1 — Socle de Données & Moteur Temporel :**
   * Déployer les migrations SQL (`friction_score`, `cycles`, `pulses`, `project_skills`, `pulse_rituals`).
   * Implémenter le moteur pur TypeScript `computePulseSpan()` (calcul *Agent Compute*, *Human Attention*, *Loop Drift* et *Circuit Breaker*).
2. **Étape 2 — Registre des Skills & Contrats de Prompt :**
   * Créer l'interface CRUD des `project_skills` et l'éditeur de `prompt_contract` dans l'étape de *Pulse Shaping*.
   * Brancher l'assembleur de contexte dans l'exécuteur de graphes.
3. **Étape 3 — Séquenceur Dual-Track & Rituels Interactifs :**
   * Développer la timeline Dual-Track avec propagation dynamique des dérives.
   * Intégrer les panneaux de *Phase Calibration*, *Gate Review* (`GO` / `PATCH` / `RECALIBRATE`) et le flux asynchrone *Pulse Digest*.
4. **Étape 4 — Boucle d'Auto-Amélioration (Chronicler & Drift Audit) :**
   * Activer la génération automatique du *Drift Audit* en clôture de Feature permettant d'enrichir directement les `project_skills` et d'affiner les multiplicateurs de friction du projet.