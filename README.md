# PulseDeck

Gestion locale de **features → cycles → pulses**, pilotée par Claude Code. Générique et multi-projets.

- Un projet = un dossier de code (facultatif) + des tickets.
## Comment ça marche

Tu tapes ce que tu veux construire dans la barre du bas (« ajoute un système d'inventaire avec sauvegarde ») et PulseDeck fait le reste :
Claude lit le code, découpe en étapes (cycles) et pulses, puis les exécute une par une. Au centre, le réseau montre en direct
les étapes, les pulses, l'agent actif, les fichiers qu'il lit ou modifie et les notes du cerveau utilisées.

- **AUTO** (par défaut) : tout s'enchaîne. « Pause après cette pulse » ou l'interrupteur AUTO te rendent la main entre deux pulses.
- Commandes rapides dans la barre : `pause`, `go`, `valide`, `relance`, `stop`.
- Annonces vocales désactivables (VOIX).

## Gestion manuelle (panneau de gauche)

- **+ FEATURE / CYCLE / PULSE / FIX** : ouvre un formulaire (titre + description libre). **✨ Suggestion IA** : Claude relit ton texte, explore le code et complète (titre, description, critères, fichiers, liens, découpage cycles/pulses pour une feature). Tu modifies puis **Créer**.
- Survol d'une ligne : **↑ ↓** réordonner, **+** ajouter un cycle (sous une feature) ou une pulse (sous un cycle),
  **✨** découper avec Claude sans lancer, **▶** lancer.
- **Clic** sur une ligne (ou sur un nœud de la toile) : fiche du ticket : titre, description, statut, liens, suppression, ⌨ Terminal.

### Projets, éléments libres, Fix, Obsidian

- **Trouver un projet dans le Finder** : 📁 dans le sélecteur de projet, à l'onboarding ou dans la fiche projet. Le dossier est analysé (nom, préfixe, branche git, stack, README, CLAUDE.md, workflows /wf, docs/runs) et la fiche se remplit seule.
- **+ CYCLE / + PULSE / + FIX** créent des éléments sans parent (groupes « … · sans parent »). La hiérarchie est facultative ; ▲ range un élément sous un cycle.
- **Fix** (type `bug`) : cause connue → `/wf-fix`, inconnue → `/wf-debug` (lecture seule). Pour le renommer : `TYPE_LABELS.bug` dans `src/lib/types.ts`.
- **Obsidian** : le vault doit être enregistré dans Obsidian (`obsidian.json`), sinon le lien `obsidian://` échoue. PulseDeck l'enregistre automatiquement ; si Obsidian tourne, PulseDeck le ferme et le rouvre tout seul. ⚙ Réglages affiche un diagnostic et permet de changer le dossier du vault (`~/.pulsedeck.json`).

### Tickets dans le dossier du projet (CSV)

Pour un projet qui a un dossier de code, les tickets vivent dans **`<dossier>/.pulsesdeck/tickets/tickets.csv`** (source de vérité, versionnable avec le code). Colonnes : `id, type, parent, title, description, status, order, links, cause, created, updated` (`links` = `depends_on:AFT-1;related:AFT-2`).
- Un fichier existant est repris tel quel s'il se trouve à un des emplacements connus (`.pulsesdeck/tickets/`, `.pulsedeck/tickets/`, `.tickets/`, `docs/tickets.csv`, `tickets.csv`) ; noms de colonnes courants acceptés (Key/Summary/Status/Epic…), séparateur `;` accepté. Colonnes inconnues conservées.
- Sinon il est créé, avec les tickets déjà présents dans le vault (migration).
- Synchro dans les deux sens : modifié hors de l'app (agent, git pull, éditeur), il se recharge en ≤ 2 s ; chaque modification dans l'app relit le fichier, change seulement la ligne concernée et écrit de façon atomique.
- Le vault garde un miroir Markdown de chaque ticket (Obsidian, [[liens]]), reconstruit depuis le CSV.
- Sans dossier de code : tickets en Markdown dans le vault, comme avant.

## Workflows /wf et suivi des agents

- Chaque pulse est lancée avec le workflow du projet (`/wf-pulse` par défaut, réglable dans ⚙ : wf-cycle, wf-feat, wf-fix ou aucun).
- Lancer une feature sans cycles, ou un cycle sans pulses, déclenche d'abord le découpage par Claude, puis l'exécution pulse par pulse.
- La chaîne du workflow (pre-scout → scout → coder… → HITL) s'allume en direct sous la toile : branches parallèles, retries (↻), escalade OPUS.
  Le HITL final du workflow = la validation dans PulseDeck (mode pause), ou validé automatiquement en mode AUTO.
- Les agents actifs apparaissent en satellites violets de la pulse en cours, avec leur dernière entrée du carnet.
- **Carnet de suivi** : onglet CARNET à droite. Par défaut `docs/runs/run-AAAAMMJJ-HHMMSS.md` dans le dossier du code :
  PulseDeck suit le fichier de run le plus récent créé pendant la session. Motif réglable par projet (⚙).

## Onglet GitHub

PRs ouvertes (prêtes à relire, changements demandés, CI en échec, approuvées, brouillons) et branches du dépôt (mergées, inactives, actives, archivées).

- Prérequis : GitHub CLI (`brew install gh`) puis `gh auth login`. Aucun token n'est stocké par PulseDeck.
- Clic sur une PR : description, checks, commentaires. Actions : marquer prête, merger / squash / rebase, fermer, ouvrir dans le navigateur.
- Branches : « Archiver » ajoute la branche à `.pulsesdeck/archived-branches.json` dans le dossier du code (rien ne change dans git ni sur GitHub). Inactive = plus de 30 jours sans commit.
- Garde-fous : la branche par défaut, la branche courante et toute branche avec une PR ouverte ne peuvent être ni supprimées ni archivées (vérifié côté Rust). Supprimer, merger et fermer demandent un second clic « Confirmer ? ».
- Rafraîchissement manuel et toutes les 60 s.

## Carte du code & Analyse d'impact

La vue **Carte** explore `.pulsesdeck/code-graph.json` à travers **7 approches visuelles** complémentaires, avec historique de navigation (`←`/`→`), fil d'Ariane (`◈ P1/P2`, `⌖ Impact`), guide de lecture contextuel (`? GUIDE`) et diagnostic automatique (« Comprendre ce graphe ») :

- **◎ Gravité** : graphe orienté où le rayon des nœuds et l'épaisseur des liens reflètent le *fan-in* (dépendants entrants) ; repère les hubs critiques, goulots et cycles d'imports (`↺ Cycles`).
- **▥ Couches** : vue hiérarchique DAG de bas en haut (`C0 Fondations` → `Entrées / UI`) ; détecte les imports « à contresens » (`⚠ Contresens`).
- **▦ Heatmap** : treemap par domaine croisant une métrique de surface (lignes, fonctions, fan-in) et une métrique de risque (criticité structurelle, orchestration, complexité, tags sensibles `🛡`).
- **⌖ Focus+** : graphe global fixe mettant en surbrillance les ancêtres (ambre) et descendants (cyan) du fichier cliqué sans tout recentrer, avec bascule **Criticité structurelle (fan-in)** vs **Criticité d'orchestration (fan-out)**.
- **❖ 3D** : sphère 3D interactive regroupée par domaines.
- **◈ Domaines** : grille par dossiers + fiche 3 colonnes **P1 / P2** (Appelants · Cible · Dépendances).
- **⇶ Flux** : traceur pas-à-pas d'exécution d'une fonctionnalité de fonction en fonction.

Voir la documentation complète des cartes : [docs/code-map.md](docs/code-map.md).

## Couleurs

Toute la palette est dans `src/theme.css` (bleu nuit, toile blanc bleuté, bleu électrique, rouge pour l'agent actif).
- **Interception par hooks** : chaque session lancée par PulseDeck, et chaque session interactive ⌨ Terminal, reçoit des hooks
  Claude Code (`--settings`) qui envoient ses événements (outils, agents, fins de tour) à un serveur local de PulseDeck
  (127.0.0.1, port aléatoire). Rien ne sort de ta machine, aucun identifiant ne transite. Nécessite `curl` (présent sur macOS).
  Les schémas des workflows sont dans `src/lib/workflow.ts` : à ajuster si tes SKILL.md évoluent.

- Une **feature** se découpe en **cycles** (étapes ordonnées), chaque cycle en **pulses** (une pulse = une session Claude Code).
- Chaque ticket est un fichier Markdown dans le vault Obsidian `~/PulseDeck/` (le « cerveau »).
- ▶ sur une pulse, un cycle ou une feature lance les sessions Claude Code avec le ticket injecté dans le prompt.
  - **Mode humain** : après chaque pulse, tu valides (ou relances) avant que la suivante parte.
  - **Mode auto** : les pulses s'enchaînent seules ; arrêt au premier échec.
- ✨ demande à Claude (qui lit le code du projet) de proposer des cycles et des pulses ; tu coches ce que tu gardes.
- ⌨ ouvre une session Claude Code **interactive** dans Terminal avec le même ticket.

## Prérequis (une seule fois, sur le Mac)

```bash
xcode-select --install                                           # outils de compilation Apple
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh   # Rust
brew install node                                                # Node 20+ (ou via nvm)
```

Claude Code (`claude --version`) ou Antigravity (`agy`) doit marcher dans ton terminal. PulseDeck utilise ton abonnement via la commande locale, aucune clé API.
> ⚠ **Sans Claude CLI ni Antigravity CLI, les actions IA ne fonctionneront pas** (lancement de pulses/features, ✨ Suggestion IA, ✨ Analyse IA). Les vues locales (tickets CSV, Carte du code hors Analyse IA, GitHub) restent accessibles.

## Lancer

```bash
cd /Users/baptiste/pulsesdeck
npm install
npm run app        # mode développement (la 1re compilation Rust prend quelques minutes)
```

Pour une vraie app à mettre dans Applications :

```bash
npm run bundle     # produit src-tauri/target/release/bundle/macos/PulseDeck.app
```

## Le vault (cerveau)

Créé au premier lancement dans `~/PulseDeck/` (autre dossier : variable `PULSEDECK_VAULT`). Ouvre-le dans Obsidian
(« Open folder as vault », ou bouton 🧠 dans l'app).

```
~/PulseDeck/
  projects/<projet>/project.md          réglages + contexte du projet
  projects/<projet>/features/AFT-1.md
  projects/<projet>/cycles/AFT-2.md
  projects/<projet>/pulses/AFT-3.md
  brain/                                tes notes ; un [[lien]] vers une note depuis un ticket l'injecte dans la session
  brain/journal/                        compte rendu automatique de chaque session
```

Format d'un ticket :

```markdown
---
id: AFT-3
type: pulse
title: Créer le modèle d'inventaire
status: todo            # todo | running | review | done | failed
parent: "[[AFT-2]]"
order: 1
depends_on: ["[[AFT-9]]"]   # aussi : blocks, related, duplicate
---

Description, critères d'acceptation, [[note-du-cerveau]]…
```

Tu peux éditer ces fichiers à la main ou dans Obsidian : l'app relit le disque.

## Permissions des sessions

Les sessions lancées avec ▶ tournent sans terminal (`claude -p`), donc personne ne peut répondre à une demande de
permission. Le mode est réglé par projet (✎ Projet) : « accepte les modifications » par défaut ; « tout autoriser »
laisse aussi Claude lancer des commandes (tests, build). Pour une session où tu veux garder la main, utilise ⌨.

## Architecture

- `src-tauri/src/lib.rs` : accès au vault, lancement de `claude -p --output-format stream-json`, diffusion du flux aux fenêtres.
- `src/lib/vault.ts` : modèle de données Markdown + frontmatter.
- `src/lib/store.tsx` : état de l'app et moteur d'exécution (file de pulses, modes auto / humain, journal).
- `src/lib/prompt.ts` : construction du prompt injecté (projet, feature, cycle, pulse, liens, notes du cerveau).
- `src/lib/ai.ts` : propositions de cycles / pulses.
- `src/lib/codeMapMetrics.ts` & `src/components/CodeMap*.tsx` : calcul des métriques de criticité, cycles, couches DAG, treemap et vues de la carte du code.
- `src/components/` : tableau, modales, sessions (panneau latéral + fenêtre séparée).

## Documentation & Runbook

- **Runbook global (exploitation, procédures, dépannage)** : [docs/runbook.md](docs/runbook.md)
- **Carte du code & Analyse d'impact** : [docs/code-map.md](docs/code-map.md)
- **Serveur MCP (pilotage externe)** : [docs/mcp-server.md](docs/mcp-server.md) (`scripts/mcp-server.mjs`)
