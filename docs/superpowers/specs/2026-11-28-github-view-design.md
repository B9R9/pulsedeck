# Vue GitHub (PRs et branches) — conception

## Intention
Gérer l'aspect GitHub depuis PulseDeck : voir les PRs en cours, celles prêtes à relire, un recap de chaque PR, et ranger les branches (mergées à supprimer, inactives à archiver). Sans quitter l'app.

## Objectifs
- Onglet « GitHub » dans la toile du Hud, à côté de Carte / Workflow / Terminaux.
- Section **PRs** : ouvertes, groupées par état (prête à relire, brouillon, CI en échec, changements demandés, approuvée). Une ligne de recap par PR : titre, auteur, branche, fichiers/lignes modifiés, état CI, état des reviews, ancienneté.
- Détail d'une PR (clic) : description, checks, commentaires de review.
- Section **Branches**, triées en :
  - **Mergées → à supprimer** (branche distante déjà fusionnée dans la branche par défaut) ;
  - **Inactives → à archiver** (aucun commit depuis N jours, réglable, défaut 30, non mergée) ;
  - **Actives** ;
  - **Archivées** (repliée).
- Actions : marquer ready, merger (merge / squash / rebase), fermer, supprimer une branche, archiver / désarchiver, ouvrir dans le navigateur.

## Non-objectifs
- Pas de création de PR, pas d'édition de commentaires, pas de notifications en direct (rafraîchissement manuel + toutes les 60 s quand l'onglet est ouvert).
- Pas de gestion de token : on utilise la session `gh` de l'utilisateur.
- Pas d'autre forge que GitHub.

## Anti-objectifs
- Jamais de suppression ou de merge sans confirmation explicite.
- Jamais toucher à la branche par défaut ni à la branche courante du dossier de code.
- Archiver ne doit rien perdre ni modifier dans git.

## Contraintes
- Tauri + React existants. Backend Rust dans `src-tauri/src/lib.rs`, appels via `src/lib/api.ts`.
- `gh` est installé (`/opt/homebrew/bin/gh`), connecté, scope `repo`. Absent ou déconnecté : l'onglet affiche un message clair avec la commande à lancer (`gh auth login`), sans erreur bloquante.
- Le dépôt GitHub se déduit du dossier de code du projet (`gh repo view` exécuté dedans). Projet sans dossier ou sans remote GitHub : onglet vide avec explication.

## Approches considérées
- **A. Vue dans la toile via la CLI `gh` (retenue).** Aucun token à gérer, rapide à faire. Limite : dépend de `gh`, pas de temps réel.
- B. API GitHub directe avec token stocké : plus propre à distribuer, mais gestion de token et réglages en plus. Écartée.
- C. Panneau latéral permanent : alourdit le Hud, contraire au retour « on ne voit rien ». Écartée.

## Décisions de l'utilisateur
- Approche A.
- « Archiver » = branche sur laquelle on ne travaille plus mais qu'on ne veut pas supprimer.

## Choix du builder (à relire)
- L'archivage est stocké localement dans `<dossier du code>/.pulsesdeck/archived-branches.json` (liste de noms). La branche reste intacte sur GitHub. Versionnable avec le code, comme les tickets.
- Seuil d'inactivité : 30 jours, constante modifiable dans un seul fichier. Pas d'écran de réglage.
- Commandes `gh` utilisées : `gh pr list --json …`, `gh pr view`, `gh pr ready`, `gh pr merge`, `gh pr close`, `gh api repos/{owner}/{repo}/branches`, `gh api -X DELETE …/git/refs/heads/<nom>`. Le détail des champs JSON est laissé au builder.
- Une branche mergée = présente dans la liste des PRs `merged` ou ancêtre de la branche par défaut.
- Une branche qui a une PR ouverte n'est jamais proposée à la suppression ni à l'archivage.

## Laissé au builder
- Découpage Rust (une commande `gh_run` générique et validée, ou plusieurs commandes typées).
- Mise en page exacte et styles, dans le thème existant (`theme.css`).
- Cache et rafraîchissement.
- Test : un script ou test unitaire sur le tri des branches (mergée / inactive / active / archivée), seule logique non triviale.
