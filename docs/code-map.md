# Carte du code & Analyse d'impact (`CodeMapView`)

La vue **Carte** de PulseDeck permet d'explorer l'architecture d'un projet, d'évaluer le rayon d'impact avant une modification et de repérer les points critiques (hubs, goulots, cycles d'imports, dépendances à contresens).

---

## 1. Génération et stockage

- **Graphe source** : `.pulsesdeck/code-graph.json` dans le dossier du projet, généré par `scripts/code-graph.mjs` (ou via les boutons **`↺ EXPLORER (GRAPHE)`** pour une mise à jour incrémentale et **`⟳ COMPLET`** pour une ré-analyse complète).
- **Synthèse IA** : `.pulsesdeck/code-analysis.md`, générée via **`✨ ANALYSE IA`** à partir du résumé structurel du graphe (domaines, hubs, fonctions clefs).

---

## 2. Les 7 vues de la carte

| Onglet | Approche visuelle | Comment lire l'importance | Idéal pour |
| :--- | :--- | :--- | :--- |
| **◎ Gravité** | Graphe orienté force-directed avec gravité centrale (`CodeMapGravity.tsx`) | Le rayon du nœud et l'épaisseur des liens reflètent le **fan-in** (nombre de dépendants entrants). Les nœuds les plus lourds gravitent au centre ; les cycles d'imports (Tarjan SCC) sont mis en rouge. | Repérer les hubs critiques, les goulots d'étranglement et isoler les cycles d'imports (`↺ Cycles`). |
| **▥ Couches** | Vue hiérarchique en couches DAG (`CodeMapLayers.tsx`) | De bas en haut : **`C0 · Fondations`** (types, utilitaires sans import local) soutient les couches supérieures jusqu'aux **Entrées / UI**. Plus un nœud est bas et relié, plus il est structurant. | Comprendre l'architecture en couches et détecter les imports **« à contresens »** (flèches rouges pointillées, filtre `⚠ Contresens`). |
| **▦ Heatmap** | Treemap groupée par domaine (`CodeMapHeatmap.tsx`) | La **surface** représente la taille (lignes, nb fonctions ou fan-in) et la **couleur** représente une métrique de risque (criticité structurelle, criticité d'orchestration, complexité cyclomatique ou zones sensibles `🛡`). | Voir d'un coup d'œil les zones sensibles ou à risque d'un module ou dossier. |
| **⌖ Focus+** | Vue hybride « Focus + Contexte » (`CodeMapFocusContext.tsx`) | Le graphe global reste **fixe** (ne se recentre pas au clic). Cliquer sur un fichier met en surbrillance ses **ancêtres** (ambre : qui l'utilisent) et ses **descendants** (cyan : ce qu'il utilise). Bascule entre criticité structurelle et d'orchestration. | Combiner vision globale et analyse d'impact ciblée avant modification. |
| **❖ 3D** | Sphère 3D interactive par domaines (`CodeMap3D.tsx`) | Les nœuds sont regroupés par dossier/domaine sur une sphère 3D ; le rayon reflète le degré total de connexions. | Explorer visuellement les clusters de domaines et naviguer librement en 3D. |
| **◈ Domaines** | Grille par dossiers + Fiche P1 / P2 (`CodeMapView.tsx`) | Classement des fichiers par domaine avec compteurs `↙` (appelants) et `↗` (imports). Cliquer un fichier ouvre sa fiche 3 colonnes : **P2 Appelants** · **P1 Cible** (exports, fonctions, complexité) · **P2 Dépendances**. | Inspecter en détail les fonctions, exports et voisins directs d'un fichier. |
| **⇶ Flux** | Traceur de flux d'exécution (`codeFlow.ts`) | Suit la chaîne d'appels de fonction en fonction depuis un point d'entrée, avec profondeur d'appel, tags sensibles (`🛡`) et détection de cycles. | Comprendre l'ordre exact d'exécution d'une fonctionnalité (ex: `login`, `saveTicket`). |

---

## 3. Les 2 axes de criticité

Calculés pour chaque fichier dans `src/lib/codeMapMetrics.ts` (`computeFileMetrics`) et affichés dans le panneau latéral lors de la sélection :

1. **Criticité structurelle (fan-in élevé)** : mesure combien d'autres fichiers dépendent de cet élément (`importedBy`). Un score élevé signifie qu'une modification ou régression casse de nombreux endroits.
2. **Criticité d'orchestration (fan-out élevé / point d'entrée)** : mesure combien de modules il coordonne (`imports`), sa surface publique (`exports`) et s'il s'agit d'un point d'entrée (`fanIn === 0 && fanOut > 0`).

---

## 4. Navigation & aide à la compréhension

- **Barre d'onglets séparée** : bascule instantanée entre les 7 vues tout en conservant le fichier sélectionné, le filtre texte et le filtre par domaine.
- **Historique `←` / `→` et fil d'Ariane** : permet de revenir en arrière/avant dans la navigation entre fichiers et d'ouvrir directement la fiche **`◈ P1/P2`** ou l'analyse **`⌖ Impact`** de la cible active.
- **Contrôles Canvas / SVG** :
  - **Gravité & Focus+** : glisser pour déplacer, molette pour zoomer **vers le curseur**, clic pour inspecter, double-clic pour centrer, bouton **`⊡`** pour ajuster à l'écran.
  - **Couches** : zoom `−` / `100%` / `+` et filtre des imports à contresens.
- **Guide de lecture (`? GUIDE`)** : bandeau contextuel expliquant pour la vue active comment lire l'importance et dans quel cas l'utiliser.
- **Diagnostic « Comprendre ce graphe »** (panneau latéral) :
  - Badges cliquables vers les vues concernées : **cycles d'imports** (→ Gravité), **imports à contresens** (→ Couches), **fichiers sensibles** (→ Heatmap).
  - **Piliers structurels** (top 3 `fan-in`) et **Chefs d'orchestre** (top 3 `fan-out`) cliquables.
  - **Interprétation du rôle** du fichier sélectionné en langage clair (ex. *Pivot structurel*, *Point d'entrée*, *Fondation C0*, *Impliqué dans un cycle d'imports*).
