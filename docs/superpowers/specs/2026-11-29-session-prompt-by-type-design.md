# Prompt et workflow injectés selon le type de ticket (feat / cycle / pulse)

Taille : petit changement (2 fichiers : `src/lib/prompt.ts`, `src/lib/workflow.ts`).

## Intention

Une session lancée depuis PulseDeck doit faire ce qu'attend l'utilisateur selon ce qu'il lance :
- **feat** : découper en cycles, sans code, puis demander « tu veux lancer le cycle X ? » (sans le lancer).
- **cycle** : découper en pulses s'il n'y en a pas, puis coder (par vagues parallèles) ; s'il y en a, les exécuter.
- **pulse** : coder tout de suite.

Les skills `/wf-feat`, `/wf-cycle`, `/wf-pulse` font déjà cela. Le défaut vient de PulseDeck.

## Constat (code actuel)

- `workflowFor` ignore le type : un cycle ou une feat reçoit le workflow du projet (souvent `wf-pulse`).
- `generateSessionPrompt` : un seul gabarit. Consigne finale « Réalise uniquement cette tâche… », et avec workflow « Ne commit pas et ne push pas ».
- Le prompt d'un cycle lancé directement ne liste pas ses pulses (le « Plan du cycle » n'existe que pour une pulse enfant).
- `wf-cycle` lit les `## Points critiques` de la description du cycle ; le prompt les inclut déjà via `ticket.body`.
- `wf-pulse` et `wf-cycle` commit via `ship.sh` (auto si tout vert). La consigne « Ne commit pas » les contredit.

## Objectifs

1. `workflowFor` : ordre = override du ticket, puis bug (`wf-fix` / `wf-debug`), puis **type** (feat → `wf-feat`, cycle → `wf-cycle`, pulse → `wf-pulse`), puis workflow du projet.
2. Sections communes inchangées (projet, notes du cerveau, liens, chaîne des parents).
3. Bloc « Consignes PulseDeck » par type :
   - **feat** : découpe en cycles, aucun code ; termine par « Veux-tu lancer le cycle <premier sans dépendance> ? », sans le lancer.
   - **cycle** : section « Pulses du cycle » (id, titre, statut) ou « Aucune pulse : découpe d'abord » ; reprend les points critiques ; le workflow gère branche et commits.
   - **pulse** : code direct, comme aujourd'hui.
4. Le prompt reste visible et éditable dans l'onglet Tickets (override localStorage inchangé).

## Non-objectifs

- Pas de bouton « Lancer le cycle » sur les cycles créés (possible plus tard).
- Pas de gabarits configurables par projet.
- Pas de changement des skills `wf-*`.

## Approches

- **A (choisie)** : un gabarit par type dans PulseDeck. Visible, éditable, ~60 lignes ; règles dupliquées avec les skills.
- B : prompt minimal `/wf-cycle ID`, skills lisent le CSV. Rejetée : prompt invisible, perte des notes du cerveau.
- C : gabarits en fichiers par projet. Rejetée : superflue pour trois types.

## Points à trancher à l'approbation

- **Consigne « Ne commit pas et ne push pas »** : les skills commitent via `ship.sh` (auto si tout vert, sinon après HITL). Ma proposition : la retirer des gabarits feat/cycle/pulse et laisser les skills décider. À confirmer, car cela active la livraison auto depuis PulseDeck.
- Pulse orpheline (sans cycle) : même gabarit pulse, sans section cycle.

## Laissé au builder

Formulation exacte des consignes, structure interne des fonctions (une fonction `consignes(type, …)` suffit), test unitaire simple de `workflowFor`.
