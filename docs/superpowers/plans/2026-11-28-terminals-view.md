# Vue Terminaux plein espace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Donner presque tout l'espace au terminal intégré, afficher la description de la pulse liée, et rendre le tiroir de droite repliable.

**Architecture:** `TerminalsView` perd la liste latérale et le volet « Activité » : onglets fins + bandeau repliable (description du ticket) + terminal. `Hud.tsx` masque la zone de commande dans l'onglet Terminaux et ajoute un état « tiroir replié » mémorisé dans `localStorage`, appliqué en CSS par une classe sur `.hud`.

**Tech Stack:** React 18, TypeScript, Vite, xterm.js (déjà installé), CSS dans `src/styles.css`.

**Spec:** `docs/superpowers/specs/2026-11-28-terminals-view-design.md`

## Global Constraints

- Textes d'interface en français.
- `terminalApp`, `startPulse`, `openInTerminal` et le moteur d'exécution ne changent pas.
- Onglets Carte, Workflow, GitHub inchangés.
- `localStorage` : toujours dans un try/catch, la vue marche sans.
- Pas de nouvelle dépendance. Le projet n'a pas de framework de test JS : la vérification est `npm run build` (tsc + vite) plus la vérification manuelle ci-dessous.

## Review Focus

- Ticket de la session introuvable (supprimé, autre projet) : le bandeau affiche seulement le titre de la session, sans erreur.
- Description vide : le bandeau affiche « (pas de description) ».
- Aucun terminal ouvert : message d'aide, pas de bandeau.
- `localStorage` indisponible : le tiroir reste ouvert, pas de crash.
- Tiroir replié puis terminal affiché : le terminal se refit à la nouvelle largeur (le `ResizeObserver` de `TermPane` s'en charge).

---

### Task 1: TerminalsView : onglets, bandeau, plein espace

**Files:**
- Modify: `src/components/TerminalsView.tsx`
- Modify: `src/styles.css` (bloc `.terms*` lignes 1018-1027)

**Interfaces:**
- Consumes: `Ticket` (`src/lib/types.ts`), `SessionRecord` (`meta.sessionId`, `meta.ticketId`, `meta.title`, `running`, `exitCode`).
- Produces: `TerminalsView({ sessions, tickets }: { sessions: SessionRecord[]; tickets: Ticket[] })`.

- [ ] **Step 1: Changer la signature** de `TerminalsView` en `({ sessions, tickets })` et importer le type `Ticket`. Supprimer le state `log`, l'import et l'usage de `SessionLog`, et tout le bloc `<aside className="terms-log">`.
- [ ] **Step 2: Supprimer `<aside className="terms-list">`** sans le remplacer (pas d'onglets). La sélection vient des props : signature finale `TerminalsView({ sessions, tickets, selected, onSelect }: { sessions: SessionRecord[]; tickets: Ticket[]; selected: string | null; onSelect: (id: string) => void })`. `sel` = session de `selected`, sinon la plus récente. L'écoute `pty-opened` appelle `onSelect(newest)` au lieu de `setSelected`. Message d'aide quand la liste est vide : « Aucun terminal. ⌨ sur un ticket en ouvre un ici. » Le bandeau (Step 3) porte le bouton × qui appelle `close(sel)`.
- [ ] **Step 3: Ajouter le bandeau** `<div className="term-brief">` entre les onglets et `.terms-main`, rendu seulement si `sel` existe. `const ticket = tickets.find((t) => t.id === sel.meta.ticketId)`. Contenu : id, titre, statut du ticket (`ticket.status`, sinon « en cours » / « terminé » d'après `sel.running`), et `ticket.body.trim() || "(pas de description)"` dans un `<pre className="term-brief-body">`. Sans ticket : titre de la session seulement. Un bouton ▴/▾ replie le corps ; état `briefOpen`, ouvert par défaut.
- [ ] **Step 4: CSS.** `.terms` passe en `display: flex; flex-direction: column` (garder `position: absolute; inset: 34px 0 0 0; border-top`). `.term-brief` : hauteur max 160px, `overflow-y: auto`, bordure basse. `.terms-main` : `flex: 1; min-height: 0`. Supprimer `.terms-list`, `.term-item*`, `.terms-log*` devenus inutiles.
- [ ] **Step 5: Vérifier le build.**
  Run: `npm run build`
  Expected: sort sans erreur TypeScript (`Hud.tsx` appelle encore `<TerminalsView sessions={sessions} />` : l'erreur « property tickets is missing » est attendue ici, corrigée en Task 2). Si tu préfères un build vert à chaque commit, passe `tickets={tickets}` dans `Hud.tsx` ligne 361 dans cette tâche.
- [ ] **Step 6: Commit**
  ```bash
  git add src/components/TerminalsView.tsx src/components/Hud.tsx src/styles.css
  git commit -m "feat(terminaux): onglets, bandeau de description et terminal plein espace"
  ```

### Task 2: Hud : zone de commande masquée et tiroir repliable

**Files:**
- Modify: `src/components/Hud.tsx` (état, `className="hud"` ligne 198, `.stage-area`/`command-zone` lignes 289-432, `<aside className="hud-right">` ligne 435)
- Modify: `src/components/Tree.tsx` (props `terminals`, `onOpenTerminal`, tag sous le ticket)
- Modify: `src/styles.css` (règles `.hud`, `.hud-right`, `.tree-term`)

**Interfaces:**
- Consumes: `TerminalsView` de la Task 1 avec `tickets`.
- Produces: état `drawerOpen: boolean` dans `Hud`, clé `localStorage` `"pulsesdeck.drawer"` (`"0"` = replié).

- [ ] **Step 1: État du tiroir.** `const [drawerOpen, setDrawerOpen] = useState(() => { try { return localStorage.getItem("pulsesdeck.drawer") !== "0"; } catch { return true; } })`. Fonction `toggleDrawer` qui inverse l'état et écrit `"1"`/`"0"` dans un try/catch.
- [ ] **Step 2: Classe et bouton.** `<div className={`hud ${drawerOpen ? "" : "drawer-closed"}`}>`. Quand le tiroir est ouvert, un bouton `▸` (title « Masquer le flux et le carnet ») dans `.hud-title.tabs` ; quand il est replié, un bouton `◂ FLUX / CARNET` flottant en haut à droite de `.hud-main` pour le rouvrir. Le contenu de `<aside className="hud-right">` n'est rendu que si `drawerOpen`.
- [ ] **Step 3: CSS.** `.hud.drawer-closed { grid-template-columns: 320px 1fr 0; }` (placer après la règle ligne 940 pour qu'elle l'emporte), `.hud.drawer-closed .hud-right { display: none; }`, style du bouton de réouverture (position absolue, `z-index` au-dessus de la toile).
- [ ] **Step 4: Masquer la zone de commande dans Terminaux.** Dans le bloc `command-zone` : ne rendre `WorkflowTrack` et le champ `.command` que si `stageView !== "terminals"`. Les `.chips` (valider / relancer / stop) restent rendus. Passer `tickets={tickets}` à `<TerminalsView>` si ce n'est pas déjà fait.
- [ ] **Step 4b: Tag dans l'arbre.** Dans `Hud.tsx` : `const [termSel, setTermSel] = useState<string | null>(null)` ; `const termByTicket: Record<string, string>` = pour chaque session `running` dont `meta.title` finit par « (Terminal) », `ticketId → sessionId` du plus récent (`startedAt`). Passer `selected={termSel} onSelect={setTermSel}` à `TerminalsView`. Passer à `<Tree>` : `terminals={termByTicket}` et `onOpenTerminal={(sid) => { setTermSel(sid); setStageView("terminals"); }}`. Dans `src/components/Tree.tsx` : ajouter ces deux props ; sous la ligne d'un ticket présent dans `terminals`, rendre `<button className="tree-term" onClick={(e) => { e.stopPropagation(); onOpenTerminal(terminals[t.id]); }}>⌨ terminal</button>`. CSS `.tree-term` : petit tag (taille 10px, bordure `var(--agent)`, comme `.carnet-node`).
- [ ] **Step 5: Vérifier le build.**
  Run: `npm run build`
  Expected: aucune erreur TypeScript.
- [ ] **Step 6: Vérification manuelle** (`npm run app`, projet avec un dossier de code). Attendu :
  - ⌨ sur une pulse : l'onglet Terminaux s'ouvre, le terminal occupe presque toute la zone, le bandeau montre l'id, le titre et la description. Le ticket porte le tag « ⌨ terminal » dans l'arbre.
  - Le bouton ▴/▾ replie le corps du bandeau.
  - Plusieurs terminaux : clic sur le tag d'un ticket bascule le terminal et l'onglet ; × du bandeau ferme, le tag disparaît.
  - Tiroir : `▸` le replie, le terminal s'élargit et se refit ; le bouton de réouverture le rend ; l'état survit à un rechargement.
  - Onglets Carte, Workflow, GitHub : barre de commande et chaîne workflow toujours présentes.
- [ ] **Step 7: Commit**
  ```bash
  git add src/components/Hud.tsx src/components/Tree.tsx src/styles.css
  git commit -m "feat(terminaux): tag terminal dans l'arbre, tiroir de droite repliable, zone de commande masquée dans Terminaux"
  ```
