# Guide de prise en main PULSE — Semaine type & Rituels

Ce document sert de référence rapide pour piloter une semaine de développement avec **PULSE** dans PulsesDeck : découpage **Feature → Cycles → Pulses**, limites WIP/tokens et enchaînement des **5 rituels**.

---

## 1. Vue d'ensemble de la semaine

```mermaid
flowchart LR
  L["LUNDI · Cadrage & Shaping"] --> M["MARDI · Flux Cycle 1"]
  M --> ME["MERCREDI · Gate 1 & Cycle 2"]
  ME --> J["JEUDI · Flux Cycle 2 & Gate 2"]
  J --> V["VENDREDI · Clôture & Drift Audit"]
```

---

## 2. Semaine type jour par jour

| Jour | Objectif | Actions dans PulsesDeck | Règle / Garde-fou clé |
| :--- | :--- | :--- | :--- |
| **Lundi**<br>Cadrage & Shaping | Préparer le terrain **avant** de lancer les agents. | 1. **Feature** : ouvrir la fiche (`✎ MODIFIER`) → section `PULSE Shaping` → régler la **Friction (`F1–F5`)** (ou `✨ Friction IA`) et l'**Appetite** (budget max de cycles).<br>2. **Skills** : ouvrir `Skills` dans la barre du haut → vérifier/créer les skills avec leur commande de test (`VERIFIED` = bonus `×0.9` sur l'estimation).<br>3. **Cycles & Pulses** : découper la Feature en Cycles (régler `retryBudget` et temps de Gate) puis remplir chaque Pulse (`LIGHT`/`STANDARD`/`HEAVY`, `AUTOPILOT`/`COPILOT`, Skills, Objectif, Fichiers, Done Criteria).<br>4. Passer le **Cycle 1** en `IN_FLOW` (`📅 Meetings → 1. Phase Calibration` puis `2. Pulse Shaping`). | **Zéro code lancé tant que les contrats des Pulses ne sont pas remplis.** |
| **Mardi**<br>Exécution Cycle 1 | Laisser les agents produire en vagues maîtrisées. | 1. **Matin** : lancer `/wf-cycle` sur le Cycle 1.<br>2. **Mi-journée (< 90s)** : ouvrir **Pulse Digest** (`3. Pulse Digest`) + **Human Radar** pour voir ce qui a réussi du 1er coup, les retries et ce qui demande ton attention.<br>3. **Après-midi** : intervenir uniquement sur les pulses `COPILOT` ou sur une alerte **Loop Drift** / **Circuit Breaker**. | **WIP strict** :<br>• `Pulses en parallèle (wf-cycle)` = `2` max/vague (protège tokens & caches CLI)<br>• `Autopilot WIP` ≤ `2` · `Co-pilot WIP` ≤ `1` |
| **Mercredi**<br>Gate 1 & Cycle 2 | Valider le Cycle 1 sur preuves puis lancer la suite. | 1. **Matin — Gate Review** (`🚦 Gate Review` sur le Cycle 1) : inspecter diffs + tests.<br>   • `🟢 GO` → valide le Cycle 1 et débloque le Cycle 2.<br>   • `🟡 PATCH` → injecte 1 pulse correctif ciblé.<br>   • `🔴 RECALIBRATE` → réajuste la Friction si le sujet est plus dur que prévu.<br>2. **Après-midi** : passer le **Cycle 2** en `IN_FLOW` et lancer `/wf-cycle`. | **On ne démarre pas le Cycle 2 tant que la Gate du Cycle 1 n'est pas `GO`.** |
| **Jeudi**<br>Flux Cycle 2 & Gate 2 | Absorber le cœur technique et sécuriser l'intégration. | 1. **Matin** : suivi via **Pulse Digest** (surveiller la jauge `retries / retryBudget` du Circuit Breaker).<br>2. **Fin de journée — Gate Review** sur le Cycle 2 (`GO` / `PATCH`), ou enchaînement sur un Cycle 3 si l'Appetite le prévoit. | Si le **Circuit Breaker** saute (retries épuisés) : **stopper immédiatement**, ne pas relancer en boucle — diagnostiquer. |
| **Vendredi**<br>Clôture & Capitalisation | Livrer proprement et améliorer le système pour la semaine suivante. | 1. **Matin** : dernières vérifications, tests et intégration (`ship.sh` / PR).<br>2. **Après-midi — Drift Audit** (`🔍 Drift Audit` ou `📅 Meetings → 5. Drift Audit`) : analyser les retries et dérives de la semaine et mettre à jour **1 ou 2 Skills / Prompts** du projet. | **15–30 min de Drift Audit** = moins de retries et de tokens gaspillés la semaine suivante. |

---

## 3. Les 5 Rituels PULSE

Tous les rituels sont accessibles depuis l'onglet **PULSE → `📅 Meetings`**, qui génère automatiquement la documentation Markdown, l'analyse factuelle et les actions à mener à partir de l'état réel du projet.

| Rituel & Moment | Objectif | Actions dans PulsesDeck | Règle / Garde-fou clé |
| :--- | :--- | :--- | :--- |
| **1. Phase Calibration**<br>*Lundi matin (début de Feature)* | Fixer l'intention, l'**Indice de Friction (`F1–F5`)**, l'**Appetite** (max Cycles) et découper en Cycles. | 1. Ouvrir la Feature → `PULSE Shaping` → calibrer Friction + Appetite (manuel ou `✨ Friction IA`).<br>2. Ouvrir `📅 Meetings → 1. Phase Calibration`.<br>3. Vérifier l'alerte éventuelle `Appetite dépassé` et ajuster le périmètre ou le budget de cycles. | **Un découpage qui dépasse l'Appetite doit être tranché avant d'exécuter** (couper le scope ou relever explicitement l'Appetite). |
| **2. Pulse Shaping**<br>*Lundi / avant chaque Cycle* | Verrouiller les contrats techniques, choisir les Skills et calibrer les Pulses d'un Cycle. | 1. Sur le Cycle : définir `retryBudget` (Circuit Breaker) et le temps de revue humaine (`humanReviewMinutes`).<br>2. Sur chaque Pulse : régler Poids, Mode (`AUTOPILOT`/`COPILOT`), Skills, Objectif, Fichiers autorisés et Done Criteria.<br>3. Vérifier dans `📅 Meetings → 2. Pulse Shaping` qu'aucun contrat ne manque, puis passer le Cycle en `IN_FLOW`. | **Contrat incomplet = agent imprévisible.** Ne jamais passer un Cycle en `IN_FLOW` avec des Pulses sans Done Criteria. |
| **3. Pulse Digest**<br>*Quotidien (mi-journée, < 90s)* | Lire l'état réel des graphes, les retries consommés et le **Loop Drift** sans surveiller les terminaux. | 1. Cliquer sur **Pulse Digest** (ou `📅 Meetings → 3. Pulse Digest`) + consulter **Human Radar**.<br>2. Repérer les pulses réussies du 1er coup vs après retry, les alertes `DRIFT_WARNING` et les tâches `COPILOT` en attente. | **Ne pas micro-manager les terminaux.** Si `Human Radar` est vide et aucune alerte n'est rouge, laisser tourner. |
| **4. Gate Review**<br>*Fin de chaque Cycle* | Inspecter les preuves (tests, diffs) et prendre une décision explicite. | 1. Cliquer sur `🚦 Gate Review` sur la piste basse (Ambre) du Séquenceur Dual-Track (ou `📅 Meetings → 4. Gate Review`).<br>2. Trancher : `🟢 GO` (valide et débloque la suite), `🟡 PATCH` (1 pulse correctif ciblé) ou `🔴 RECALIBRATE` (revoit la Friction/le plan). | **Pas de passage implicite au Cycle suivant.** La validation humaine sur preuves est obligatoire à la frontière de chaque Cycle. |
| **5. Drift Audit**<br>*Vendredi / fin de Feature / après Circuit Breaker* | Transformer les boucles, retries et erreurs en règles durables dans les Skills et Prompts. | 1. Cliquer sur `🔍 Drift Audit` (ou `📅 Meetings → 5. Drift Audit`).<br>2. Identifier les Pulses qui ont consommé le plus de retries ou déclenché un Circuit Breaker.<br>3. Mettre à jour les **Skills** ou **Prompts** du projet en conséquence. | **Chaque panne récurrente doit devenir une règle dans un Skill**, sinon elle coûtera les mêmes tokens la semaine suivante. |

---

## 4. Réflexe quotidien « Dual-Track » & Mémo réglages

### Boucle quotidienne en 3 temps
1. **Lancement (Machine — Indigo)** : lancer la vague (`/wf-cycle`).
2. **Point rapide (< 90s)** : consulter **Pulse Digest** + **Human Radar**.
3. **Décision (Humain — Ambre)** : passer la **🚦 Gate Review** en fin de Cycle.

### Mémo des réglages à ne pas confondre
- **`Pulses en parallèle (wf-cycle)`** *(Réglages du projet → Enchaînement, défaut `2`)* : limite **réelle** du nombre de tâches lancées simultanément par vague (protège tes tokens et caches CLI).
- **`Autopilot WIP` / `Co-pilot WIP`** *(défaut `2` / `1`)* : nombre max de cycles actifs en parallèle dans le flux PULSE.
- **`Appetite (max Cycles)`** *(Fiche Feature → `PULSE Shaping`)* : budget de taille de la Feature (nombre max de Cycles planifiés), indépendant du parallélisme de `wf-cycle`.
