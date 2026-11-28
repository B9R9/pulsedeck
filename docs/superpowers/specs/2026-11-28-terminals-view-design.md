# Vue Terminaux : terminal plein espace et description de la pulse

Conception courte (petit changement). Date : 2026-11-28.

## Intention

Quand on lance une pulse, le terminal s'ouvre dans l'onglet Terminaux et on interagit dedans : c'est ce qui plaît, on le garde. Problème : le terminal est trop petit et on ne voit pas de quelle pulse il s'agit. Le but : donner presque tout l'espace au terminal, et montrer la description de la pulse liée.

## Constat (code actuel)

- `src/components/TerminalsView.tsx` : liste des terminaux à gauche (`terms-list`), terminal au centre, volet « Activité » à droite (`terms-log`, `SessionLog`).
- Le volet « Activité » double le panneau FLUX du tiroir de droite (`hud-right`, `Hud.tsx`).
- `Hud.tsx` affiche sous la toile `WorkflowTrack` et la barre « Que construit-on ? » (`command-zone`), même dans l'onglet Terminaux.
- Réglage `terminalApp` : absent de `~/PulseDeck/.pulsedeck/settings.json`, donc défaut `"integrated"`. Rien à corriger.

## Objectifs

- Terminal xterm sur tout l'espace disponible de l'onglet.
- Description de la pulse visible à côté du terminal sélectionné.
- Flux et carnet restent dans le tiroir de droite, que l'utilisateur affiche ou masque.

## Hors périmètre

- Pas de changement du moteur d'exécution : ▶ continue de lancer `claude -p` (`startPulse`), ⌨ ouvre le terminal intégré. Faire que ▶ ouvre un terminal interactif est un autre sujet (la fin de pulse AUTO dépend du flux `stream-json`).
- Pas de changement des onglets Carte, Workflow, GitHub.

## Approches

1. **Bandeau au-dessus du terminal (retenu).** Pleine largeur, repliable : id, titre, statut, description. Le terminal garde toute la largeur.
2. Colonne à gauche, toujours visible. Écartée : réduit la largeur du terminal, ce qui est le problème de départ.
3. Description dans le tiroir de droite. Écartée : loin du terminal, et le tiroir est déjà chargé.

## Conception

- `TerminalsView` : supprime le volet `terms-log`, le state `log` et la liste `terms-list` (pas de rangée d'onglets : décision de l'utilisateur, pour gagner de la place). Le terminal sélectionné est piloté de l'extérieur (`selected`, `onSelect`) ; défaut : le plus récent. Un bandeau repliable au-dessus du terminal affiche id, titre, statut et description du ticket de la session sélectionnée, et un bouton × pour fermer le terminal. Reçoit `tickets` pour retrouver le ticket par `sel.meta.ticketId`. Ticket introuvable : le bandeau affiche seulement le titre de la session.
- Arbre de gauche (`Tree.tsx`) : sous chaque ticket qui a un terminal actif (session dont le titre finit par « (Terminal) » et `running`), un tag « ⌨ terminal ». Clic sur le tag : sélectionne ce terminal et passe sur l'onglet Terminaux. C'est le seul moyen de changer de terminal. Plusieurs terminaux sur un même ticket : le tag pointe sur le plus récent. `Hud` calcule `Record<ticketId, sessionId>` depuis `sessions` et le passe à `Tree`.
- `Hud.tsx` : quand `stageView === "terminals"`, ne rend ni `WorkflowTrack` ni la barre « Que construit-on ? » (ni les chips de validation, qui restent utiles : à garder si `run.awaiting` ou `run.error`).
- Tiroir de droite : bouton pour replier ou déplier `hud-right`, valable pour toutes les vues. État mémorisé dans `localStorage` (essai/catch), ouvert par défaut. Replié, la colonne centrale prend la place libérée.
- Le `ResizeObserver` de `TermPane` refit déjà le terminal quand l'espace change.

## Laissé au constructeur

Styles exacts (hauteurs, largeur du tiroir replié), libellés, raccourci clavier éventuel.

## Vérification

`npm run build` sans erreur. À la main dans `npm run app` : ⌨ sur une pulse ouvre le terminal, le bandeau montre la bonne description, le tiroir se replie et le terminal s'agrandit, les autres onglets sont inchangés.
