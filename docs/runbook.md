# Runbook Global — PulseDeck

Guide opérationnel complet pour installer, configurer, exploiter et dépanner PulseDeck au quotidien.

---

## 1. Prérequis & Démarrage

### Prérequis machine (macOS)
- **Outils Apple & Rust** : `xcode-select --install` et Rust (`rustup`).
- **Node.js 20+** : `brew install node` (ou via `nvm`).
- **Claude Code CLI ou Antigravity CLI** : `claude --version` ou `agy` doit fonctionner (PulseDeck utilise l'abonnement local, sans clé API).
  > ⚠ **Important** : sans Claude CLI (`claude`) ni Antigravity CLI (`agy`), **les actions IA ne fonctionneront pas** (exécution de pulses/features, `✨ Suggestion IA`, `✨ Analyse IA`). Les fonctionnalités locales (tickets CSV, Carte du code hors Analyse IA, onglet GitHub via `gh`, Obsidian) restent utilisables.
- **GitHub CLI (optionnel, pour l'onglet GitHub)** : `brew install gh` puis `gh auth login`.
- **Obsidian (optionnel, pour le vault cerveau)** : enregistré automatiquement dans `obsidian.json` par PulseDeck.

### Commandes principales
```bash
npm install          # Installer les dépendances JS
npm run app          # Lancer PulseDeck en développement (Tauri + Vite)
npm run build        # Vérifier TypeScript (tsc --noEmit) et build Vite
npm run bundle       # Construire PulseDeck.app (src-tauri/target/release/bundle/macos/)
npm run code:graph   # Générer/mettre à jour .pulsesdeck/code-graph.json en CLI
npm run mcp          # Lancer le serveur MCP stdio (scripts/mcp-server.mjs)
```

---

## 2. Onboarding & Gestion des Projets

1. **Ajouter / ouvrir un projet** : cliquer sur 📁 dans le sélecteur de projet pour choisir un dossier local.
   - PulseDeck détecte automatiquement le nom, la branche Git, la stack, `README.md`, `CLAUDE.md`, les workflows `/wf-*` et `docs/runs/`.
2. **Source de vérité des tickets** :
   - **Avec dossier de code** : `<projet>/.pulsesdeck/tickets/tickets.csv` (versionnable avec le code, synchronisé dans les deux sens en ≤ 2 s).
   - **Miroir Obsidian** : `~/PulseDeck/projects/<projet>/` (modifiable via `PULSEDECK_VAULT` ou ⚙ Réglages → `~/.pulsedeck.json`).
   - **Notes du cerveau** : `~/PulseDeck/brain/` — tout `[[lien]]` dans un ticket est injecté automatiquement dans le prompt de la session.

---

## 3. Exécution de Features → Cycles → Pulses

### Création & Découpage
- **Barre du bas** : saisir une demande libre pour lancer le découpage et l'exécution en chaîne.
- **Panneau de gauche** : `+ FEATURE / CYCLE / PULSE / FIX` (avec **✨ Suggestion IA** pour pré-remplir et proposer le découpage).
- **Fix (`bug`)** : cause connue → `/wf-fix`, cause inconnue → `/wf-debug` (diagnostic en lecture seule).

### Contrôle de l'exécution
- **Mode `AUTO`** (par défaut) : les pulses s'enchaînent automatiquement jusqu'à la fin ou au premier échec.
- **Mode Humain** : pause après chaque pulse pour validation ou relance.
- **Commandes rapides dans la barre** : `pause`, `go`, `valide`, `relance`, `stop`.
- **Session interactive (`⌨ Terminal`)** : ouvre Claude Code dans Terminal avec le contexte du ticket lorsque l'interaction humaine est préférable à `claude -p`.

### Suivi en direct & Carnet
- **Hooks locaux** : chaque session reçoit des hooks `--settings` pointant vers un serveur HTTP local (`127.0.0.1`, port aléatoire). Aucun identifiant ni donnée ne sort de la machine.
- **Carnet de suivi** : onglet **CARNET** à droite, suivant le fichier de run le plus récent (par défaut `docs/runs/run-AAAAMMJJ-HHMMSS.md`).

---

## 4. Procédure Carte du Code & Analyse d'Impact

Avant de modifier un module sensible ou structurant, ouvrir la vue **Carte** (documentation détaillée dans [docs/code-map.md](code-map.md)) :

1. **Mettre à jour le graphe** :
   - Cliquer **`↺ EXPLORER (GRAPHE)`** (incrémental, rapide) ou **`⟳ COMPLET`** après une grosse refactorisation.
2. **Lire le diagnostic automatique (« Comprendre ce graphe »)** :
   - Vérifier les **cycles d'imports** (`↺` → vue **◎ Gravité**).
   - Vérifier les **imports à contresens** (`⚠` → vue **▥ Couches**).
   - Repérer les **piliers structurels** (`fan-in` élevé) et **chefs d'orchestre** (`fan-out` élevé).
3. **Évaluer le rayon d'impact avant édition** :
   - Passer en vue **⌖ Focus+** et cliquer le fichier cible : les **ancêtres** (ambre) montrent tout ce qui peut casser ; les **descendants** (cyan) montrent ses dépendances.
   - Ouvrir **◈ Domaines** (`◈ P1/P2`) pour inspecter les exports, fonctions et appelants directs, ou **⇶ Flux** pour tracer l'ordre d'exécution.
   - Consulter **▦ Heatmap** pour identifier les fichiers à forte complexité ou contenant des tags sensibles (`🛡`).

---

## 5. Onglet GitHub & Pull Requests

- **Prérequis** : `gh auth login` actif dans le terminal.
- **PRs** : inspection des checks, commentaires, description ; actions : marquer prête, merger / squash / rebase, fermer.
- **Branches** : distinction actives / inactives (> 30 jours sans commit) / mergées / archivées (`.pulsesdeck/archived-branches.json`).
- **Garde-fous côté Rust** : impossible de supprimer ou archiver la branche par défaut, la branche courante ou une branche liée à une PR ouverte. Les actions destructives demandent un second clic **« Confirmer ? »**.

---

## 6. Multi-écran & Serveur MCP

- **Multi-écran** : il est possible de détacher des panneaux (Carte 3D / Carte du code, Workflow, Flux & Carnet) dans des fenêtres dédiées (`PanelWindow.tsx` / `MultiscreenModal.tsx`).
- **Serveur MCP (`scripts/mcp-server.mjs`)** : permet à Claude Code, Antigravity ou Cursor de piloter PulseDeck via stdio (voir [docs/mcp-server.md](mcp-server.md)).

---

## 7. Dépannage (Troubleshooting)

| Symptôme | Cause probable | Action recommandée |
| :--- | :--- | :--- |
| « Aucune carte de code trouvée » | `.pulsesdeck/code-graph.json` absent | Cliquer **`↺ EXPLORER (GRAPHE)`** ou exécuter `npm run code:graph` dans le projet. |
| La carte ne reflète pas les derniers fichiers | Graphe obsolète | Cliquer **`⟳ COMPLET`** pour forcer la ré-analyse complète. |
| Lien `obsidian://` en échec | Vault non enregistré dans `obsidian.json` | Ouvrir **⚙ Réglages** et lancer le diagnostic Obsidian. |
| Onglet GitHub vide ou en erreur | `gh` absent ou non connecté | Exécuter `gh auth status` puis `gh auth login`. |
| Sessions `▶` bloquées sur une permission | Mode de permission trop restrictif | Dans **✎ Projet**, passer à « tout autoriser » si la pulse doit lancer des tests/builds, ou utiliser `⌨ Terminal`. |
| Erreur de build Rust/Vite | Dépendances ou cible périmées | Lancer `npm install` puis `npm run build` pour isoler les erreurs TypeScript/Vite avant `npm run app`. |
