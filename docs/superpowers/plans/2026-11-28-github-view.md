# Vue GitHub Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Onglet « GitHub » dans la toile du Hud : PRs ouvertes par état, recap/détail de PR, branches triées (mergées / inactives / actives / archivées) et actions (ready, merge, fermer, supprimer, archiver).

**Architecture:** Nouveau module Rust `src-tauri/src/github.rs`. Les décisions (état d'une PR, état CI, groupe d'une branche, suppression autorisée) sont des fonctions pures testées avec `cargo test`. Les commandes Tauri lancent `gh` et `git` avec `current_dir` = dossier de code du projet. Le front est un composant React sans logique métier.

**Tech Stack:** Tauri 2 (Rust, `serde_json` déjà présent), React 18, CLI `gh` (`/opt/homebrew/bin/gh`), `git`.

**Spec:** `docs/superpowers/specs/2026-11-28-github-view-design.md`

## Global Constraints

- Archivage = fichier `<dossier du code>/.pulsesdeck/archived-branches.json` (tableau JSON de noms). Aucune modification git ni GitHub.
- Seuil d'inactivité : constante `STALE_DAYS: i64 = 30` dans `github.rs`, pas de réglage.
- Jamais supprimer ni archiver la branche par défaut, la branche courante du dossier de code, ni une branche qui a une PR ouverte.
- Toute action destructive (supprimer, merger, fermer) demande une confirmation explicite dans l'UI.
- `gh` absent ou déconnecté, projet sans dossier de code, ou sans remote GitHub : message clair dans l'onglet (avec `gh auth login` pour le cas déconnecté), jamais d'erreur bloquante.
- Pas de token, pas de création de PR, pas de commentaires. Rafraîchissement manuel + toutes les 60 s quand l'onglet est visible.
- Textes de l'UI en français, thème existant (`src/theme.css`, `src/styles.css`).
- Branche de travail : la branche courante du worktree (`worktree-terminal-config`). Ne pas pousser sur `main`.

## Review Focus

1. `gh` absent du PATH ou `gh auth status` en échec : message actionnable, onglet utilisable pour le reste du Hud.
2. Dépôt sans PR, ou PR sans aucun check (CI vide) : état « aucune CI », pas « échec ».
3. Plus de 100 PRs ou branches : afficher « 100+ » plutôt que tronquer en silence.
4. Noms de branche avec `/`, espaces impossibles, ou commençant par `-` : refus côté Rust avant tout appel de commande.
5. Auteur supprimé (`author: null`) : afficher « inconnu », ne pas planter.

---

## File Structure

- Create `src-tauri/src/github.rs` : logique pure + commandes Tauri.
- Modify `src-tauri/src/lib.rs` : `mod github;` et 6 entrées dans `generate_handler!`.
- Modify `src/lib/api.ts` : types + enveloppes.
- Create `src/components/GithubView.tsx` : l'onglet.
- Modify `src/components/Hud.tsx` : 4ᵉ onglet `github`.
- Modify `src/styles.css` : styles `.gh-*`.
- Modify `README.md` : un paragraphe.

### Task 1: Logique pure (états PR, CI, groupes de branches)

**Files:**
- Create: `src-tauri/src/github.rs`
- Modify: `src-tauri/src/lib.rs` (ajouter `mod github;` près de `mod detect;`)

**Interfaces:**
- Produces (tous `pub`, `#[derive(Serialize, Clone, Copy, PartialEq, Debug)]`, `#[serde(rename_all = "camelCase")]`) :
  - `enum Ci { None, Pending, Passing, Failing }`
  - `enum PrGroup { Draft, ChangesRequested, CiFailed, Approved, Ready }`
  - `enum BranchGroup { Protected, Merged, Stale, Active, Archived }`
  - `fn ci_state(checks: &[serde_json::Value]) -> Ci` : entrée = éléments de `statusCheckRollup`. Vide → `None`. Un élément avec `conclusion` ∈ {FAILURE, TIMED_OUT, CANCELLED, ACTION_REQUIRED, STARTUP_FAILURE} ou `state` ∈ {FAILURE, ERROR} → `Failing` (prioritaire). Sinon un élément avec `status` ≠ COMPLETED (quand présent) ou `state` = PENDING → `Pending`. Sinon `Passing`.
  - `fn pr_group(is_draft: bool, review_decision: Option<&str>, ci: Ci) -> PrGroup` : priorité Draft, ChangesRequested (`CHANGES_REQUESTED`), CiFailed, Approved (`APPROVED`), Ready.
  - `struct BranchCtx<'a> { default_branch: &'a str, current_branch: &'a str, open_pr_heads: &'a HashSet<String>, merged: &'a HashSet<String>, archived: &'a HashSet<String>, now: i64, last_commit: i64 }`
  - `fn branch_group(name: &str, ctx: &BranchCtx) -> BranchGroup` : Protected si défaut ou courante ; Active si PR ouverte ; Archived si archivée ; Merged si dans `merged` ; Stale si `now - last_commit > STALE_DAYS * 86400` ; sinon Active.
  - `fn removable(name: &str, group: BranchGroup, has_open_pr: bool) -> Result<(), String>` : refuse Protected, PR ouverte, nom vide, nom commençant par `-`, nom contenant un espace ou `..` ; message en français.

- [ ] **Step 1: Write the failing tests** (`#[cfg(test)] mod tests` dans `github.rs`), avec ces assertions :
  - `ci_state(&[])` == `Ci::None`.
  - `[{conclusion:"SUCCESS"}]` → `Passing` ; `[{conclusion:"SUCCESS"},{conclusion:"FAILURE"}]` → `Failing` ; `[{status:"IN_PROGRESS"}]` → `Pending` ; `[{state:"ERROR"}]` → `Failing`.
  - `pr_group(true, Some("APPROVED"), Ci::Failing)` == `Draft` ; `(false, Some("CHANGES_REQUESTED"), Ci::Passing)` == `ChangesRequested` ; `(false, None, Ci::Failing)` == `CiFailed` ; `(false, Some("APPROVED"), Ci::Passing)` == `Approved` ; `(false, Some("REVIEW_REQUIRED"), Ci::None)` == `Ready`.
  - `branch_group` : `main` (défaut) → Protected ; courante → Protected ; branche mergée avec PR ouverte → Active ; archivée → Archived ; mergée → Merged ; dernier commit il y a 31 jours → Stale ; il y a 29 jours → Active.
  - `removable("-rf", Active, false)`, `removable("a b", Active, false)`, `removable("x", Protected, false)`, `removable("x", Active, true)` sont `Err` ; `removable("feat/x", Merged, false)` est `Ok`.
- [ ] **Step 2: Run** `cargo test --manifest-path src-tauri/Cargo.toml github` — Expected: FAIL (fonctions non définies).
- [ ] **Step 3: Implement** les types et fonctions ci-dessus dans `github.rs`, plus `const STALE_DAYS: i64 = 30;`.
- [ ] **Step 4: Run** la même commande — Expected: PASS (tous les tests `github::tests::*`).
- [ ] **Step 5: Commit** `feat(github): états PR/CI et classement des branches (purs, testés)`.

### Task 2: Commandes de lecture (`gh_overview`, `gh_pr_detail`)

**Files:**
- Modify: `src-tauri/src/github.rs`, `src-tauri/src/lib.rs` (`generate_handler!`)

**Interfaces:**
- Consumes: Task 1.
- Produces (commandes Tauri `#[tauri::command]`, `Result<_, String>`) :
  - `gh_overview(repo: String) -> Overview` avec `Overview { defaultBranch: String, currentBranch: String, prs: Vec<PrRow>, branches: Vec<BranchRow>, prsTruncated: bool }`, tous `Serialize` camelCase.
  - `PrRow { number: u32, title, author: String ("inconnu" si null), headRef, baseRef, url: String, group: PrGroup, ci: Ci, reviewDecision: Option<String>, additions: u32, deletions: u32, changedFiles: u32, createdAt: String, updatedAt: String }`.
  - `BranchRow { name: String, group: BranchGroup, lastCommit: i64 (epoch s), author: String, hasOpenPr: bool }`.
  - `gh_pr_detail(repo: String, number: u32) -> PrDetail { body: String, checks: Vec<CheckRow{name, state}>, comments: Vec<CommentRow{author, body, createdAt}> }`.
- Helper privé : `fn run(repo: &str, bin: &str, args: &[&str]) -> Result<String, String>` : `Command::new(bin).args(args).current_dir(repo)`. Erreurs traduites : binaire introuvable → `"gh introuvable : installe GitHub CLI (brew install gh)"` ; sortie contenant `gh auth login` ou `authentication` → `"gh non connecté : lance « gh auth login » dans un terminal"` ; sortie contenant `not a git repository` ou `none of the git remotes` → `"Ce dossier n'a pas de dépôt GitHub"` ; repo vide → `"Ce projet n'a pas de dossier de code"`.

- [ ] **Step 1: Write the failing test** `translate_error_maps_known_messages` : fonction pure `fn translate_error(stderr: &str, not_found: bool) -> String` ; assertions sur les 3 messages ci-dessus (et que stderr inconnu est renvoyé tel quel).
- [ ] **Step 2: Run** `cargo test --manifest-path src-tauri/Cargo.toml translate_error` — Expected: FAIL.
- [ ] **Step 3: Implement** `translate_error`, `run`, puis `gh_overview` :
  - défaut : `gh repo view --json defaultBranchRef -q .defaultBranchRef.name` ; courante : `git rev-parse --abbrev-ref HEAD`.
  - PRs : `gh pr list --state open --limit 100 --json number,title,author,headRefName,baseRefName,isDraft,reviewDecision,statusCheckRollup,additions,deletions,changedFiles,createdAt,updatedAt,url` ; `prsTruncated = len == 100`.
  - Merged par PR : `gh pr list --state merged --limit 100 --json headRefName`.
  - Branches : `git fetch --prune origin` (erreur de fetch ignorée), puis `git for-each-ref refs/remotes/origin --format=%(refname:short)|%(committerdate:unix)|%(authorname)` ; retirer le préfixe `origin/`, ignorer `origin/HEAD`. Merged par git : `git for-each-ref refs/remotes/origin --merged=origin/<défaut> --format=%(refname:short)`. Archivées : lire `.pulsesdeck/archived-branches.json` (absent → vide).
  - Construire `BranchCtx` avec `now` = `SystemTime` epoch, puis `branch_group`.
  - `gh_pr_detail` : `gh pr view <n> --json body,statusCheckRollup,comments`.
  - Enregistrer `github::gh_overview` et `github::gh_pr_detail` dans `generate_handler!`.
- [ ] **Step 4: Run** `cargo test --manifest-path src-tauri/Cargo.toml` et `cargo build --manifest-path src-tauri/Cargo.toml` — Expected: PASS / build OK.
- [ ] **Step 5: Verify on the real repo** : ajouter temporairement un test `#[ignore]` ou lancer `gh pr list --json number -L1` dans le dossier du worktree pour confirmer que la commande répond ; noter le résultat dans le message de commit.
- [ ] **Step 6: Commit** `feat(github): commandes gh_overview et gh_pr_detail`.

### Task 3: Commandes d'action (`gh_pr_action`, `gh_delete_branch`, `gh_archive_branch`)

**Files:**
- Modify: `src-tauri/src/github.rs`, `src-tauri/src/lib.rs`

**Interfaces:**
- Consumes: Task 1 (`removable`), Task 2 (`run`, `gh_overview` internals).
- Produces :
  - `gh_pr_action(repo: String, number: u32, action: String) -> ()` ; `action` ∈ `ready`, `merge`, `squash`, `rebase`, `close` ; autre valeur → `Err("action inconnue")`. Commandes : `gh pr ready N`, `gh pr merge N --merge|--squash|--rebase` (sans `--delete-branch`), `gh pr close N`.
  - `gh_delete_branch(repo: String, name: String) -> ()` : recalcule le groupe via la logique d'overview, appelle `removable`, puis `gh api -X DELETE repos/{owner}/{repo}/git/refs/heads/<name>`.
  - `gh_archive_branch(repo: String, name: String, archived: bool) -> ()` : refuse via `removable` (même garde) quand `archived == true` ; lit/écrit `.pulsesdeck/archived-branches.json` (dossier créé si absent, écriture atomique : fichier temporaire + `rename`, tableau trié sans doublon).
- Fonction pure extraite : `fn toggle_archived(list: Vec<String>, name: &str, archived: bool) -> Vec<String>`.

- [ ] **Step 1: Write the failing test** `toggle_archived_adds_removes_and_dedups` : ajout → trié ; ajout deux fois → un seul ; retrait d'un absent → inchangé ; retrait → enlevé.
- [ ] **Step 2: Run** `cargo test --manifest-path src-tauri/Cargo.toml toggle_archived` — Expected: FAIL.
- [ ] **Step 3: Implement** `toggle_archived` et les 3 commandes ; les enregistrer dans `generate_handler!`.
- [ ] **Step 4: Run** `cargo test --manifest-path src-tauri/Cargo.toml` — Expected: PASS ; `cargo build` OK.
- [ ] **Step 5: Commit** `feat(github): actions PR, suppression et archivage de branche`.

### Task 4: Onglet GitHub en lecture

**Files:**
- Modify: `src/lib/api.ts`, `src/components/Hud.tsx`, `src/styles.css`
- Create: `src/components/GithubView.tsx`

**Interfaces:**
- Consumes: commandes Tasks 2-3.
- Produces dans `api.ts` : types `Overview`, `PrRow`, `BranchRow`, `PrDetail` (miroir exact des structs Rust, mêmes noms de champs, unions de chaînes pour `group`/`ci`) et `api.ghOverview(repo: string)`, `api.ghPrDetail(repo: string, number: number)`, `api.ghPrAction(repo: string, number: number, action: "ready"|"merge"|"squash"|"rebase"|"close")`, `api.ghDeleteBranch(repo: string, name: string)`, `api.ghArchiveBranch(repo: string, name: string, archived: boolean)`.
- `GithubView({ repo }: { repo: string })` : charge `ghOverview` au montage, au clic « Rafraîchir » et toutes les 60 s (`setInterval` nettoyé au démontage).

- [ ] **Step 1: Implement** les types et enveloppes dans `api.ts`.
- [ ] **Step 2: Implement** `GithubView` : deux colonnes. Gauche « PRs » : sections dans l'ordre Prête à relire, Changements demandés, CI en échec, Approuvées, Brouillons ; chaque ligne = `#numéro titre`, auteur, `headRef`, `+add −del · N fichiers`, pastille CI, ancienneté (« il y a 3 j »). Droite « Branches » : Mergées (à supprimer), Inactives (à archiver), Actives, Archivées (repliée par défaut), Protégées omises. États : chargement, erreur (texte de l'erreur Rust affiché tel quel), `repo` vide (« Ce projet n'a pas de dossier de code »), et « 100+ » quand `prsTruncated`.
- [ ] **Step 3: Wire** dans `Hud.tsx` : `stageView` accepte `"github"`, un 4ᵉ bouton `GitHub` (title « PRs et branches du dépôt »), rendu `<GithubView repo={project.repo} />` ; styles `.gh-*` dans `styles.css` (réutiliser variables `--line`, `--accent`, `--muted`, `--mono`).
- [ ] **Step 4: Run** `npm run build` — Expected: `tsc` sans erreur et build Vite OK.
- [ ] **Step 5: Verify** `npm run app` : ouvrir l'onglet sur le projet PulseDeck ; les PRs et branches réelles s'affichent ; renommer temporairement le dossier du projet vers un dossier sans remote affiche « pas de dépôt GitHub » (puis remettre).
- [ ] **Step 6: Commit** `feat(github): onglet GitHub en lecture (PRs et branches)`.

### Task 5: Détail de PR et actions confirmées

**Files:**
- Modify: `src/components/GithubView.tsx`, `src/styles.css`, `README.md`

**Interfaces:**
- Consumes: `api.ghPrDetail`, `api.ghPrAction`, `api.ghDeleteBranch`, `api.ghArchiveBranch`.

- [ ] **Step 1: Implement** le détail : clic sur une PR → panneau avec description, checks (`name` + `state`), commentaires, bouton « Ouvrir dans le navigateur » (lien `url` via `window.open`).
- [ ] **Step 2: Implement** les actions avec confirmation en deux temps (premier clic = bouton devient « Confirmer ? » 4 s, second clic exécute ; pas de `window.confirm`) :
  - PR : « Marquer prête » (si brouillon), « Merger » / « Squash » / « Rebase » (si non brouillon), « Fermer ».
  - Branche : « Supprimer » (Mergées, Inactives, Archivées), « Archiver » (Inactives, Actives sans PR), « Désarchiver » (Archivées).
  - Après succès : recharger l'overview ; en cas d'erreur, afficher le message dans la zone d'erreur de la vue.
- [ ] **Step 3: Doc** : ajouter à `README.md` un paragraphe « Onglet GitHub » (prérequis `gh auth login`, règles d'archivage, garde-fous).
- [ ] **Step 4: Run** `npm run build` et `cargo test --manifest-path src-tauri/Cargo.toml` — Expected: tout passe.
- [ ] **Step 5: Verify** dans `npm run app` sur un dépôt de test : créer une branche jetable poussée, l'archiver (le fichier `.pulsesdeck/archived-branches.json` apparaît, la branche existe toujours sur GitHub), la désarchiver, la supprimer (confirmation requise, branche disparue). Vérifier que la branche par défaut n'offre aucun bouton.
- [ ] **Step 6: Commit** `feat(github): détail de PR et actions confirmées (merge, fermer, supprimer, archiver)`.
