# Méthodologie PULSE
**Guide officiel de gestion de projet et d'orchestration hybride (Humains × Agents IA)**

---

## 1. Philosophie et Manifeste

Les méthodes agiles traditionnelles (*Scrum*, *Kanban*, *Shape Up*) ont été conçues pour résoudre un problème de **coordination humaine** : synchroniser des développeurs autour de boîtes de temps rigides (*Sprints*) et mesurer une *vélocité* d'écriture de code.

À l'ère de l'orchestration d'agents IA, le goulot d'étranglement n'est plus la frappe du code, mais **la clarté de l'intention, le contrôle des boucles d'erreur (*retries*), la gestion du contexte (Skills/Prompts) et l'attention humaine**.

### L'Acronyme PULSE
* **P — Paced :** Avancement par **Cycles** convergents, rythmé par des *Appetites* et des *Circuit Breakers*, sans sprints calendaires artificiels.
* **U — Unified :** Orchestration claire entre l'intention humaine et des **Agents** spécialisés (*Calibrator, Executor, Sentinel, Chronicler*).
* **L — Loop-bounded :** Chaque exécution est encadrée par un **Budget de Retries** et un suivi temps réel du *Loop Drift*.
* **S — Shaped & Skilled :** Chaque Cycle est verrouillé par un **Contrat** strict avant exécution et équipé uniquement des **Skills** pertinents.
* **E — Evidenced :** Pilotage par les traces (*Pulse Digest*), validation sur preuves (*Gate Review*) et amélioration continue des **Skills & Prompts** (*Drift Audit*).

---

## 2. Héritage et Emprunts Méthodologiques

**PULSE** combine les meilleures mécaniques éprouvées en ingénierie produit et les adapte au travail hybride :

| Source | Concept emprunté | Adaptation dans **PULSE** |
| :--- | :--- | :--- |
| **Shape Up** *(Basecamp)* | **Appetite & Circuit Breaker** | On fixe un budget d'effort (*ex: 3 Cycles max, 8 retries tolérés*). Si le *Circuit Breaker* saute, on stoppe l'exécution automatique et on recalibre au lieu de brûler des tokens. |
| **Kanban** *(Flow)* | **WIP Limits (Limite d'en-cours)** | Limiter les **Cycles actifs simultanés** (ex: max 2 Cycles *Autopilot* + 1 *Co-pilot*) pour ne pas saturer l'attention humaine aux *Gates*. |
| **Spec-Driven Dev** | **Contract-First** | Aucun agent ne code tant que les interfaces, schémas et critères de sortie ne sont pas verrouillés lors du *Pulse Shaping*. |
| **SRE / Observabilité** | **Error Budget & Post-Mortem** | Chaque Cycle dispose d'un **Budget de Retries**. Le *Drift Audit* agit comme un *blameless post-mortem* qui enrichit directement les *Skills* du projet. |

---

## 3. Architecture du Travail & Couche Cognitive

### 3.1 Hiérarchie d'Exécution
| Niveau | Définition | Unité de mesure | Rôle |
| :--- | :--- | :--- | :--- |
| **Feature** | L'objectif fonctionnel ou produit complet. | **Indice de Friction (`1` à `5`)** + **Appetite** | Porte la vision, le périmètre et le risque global. |
| **Cycle** | Une boucle de convergence technique cohérente (ex: *C1 Data & API*, *C2 Engine*, *C3 UI*). | **Projected Span** (Temps Agent + Temps Humain) + **Budget de Retries** | Structure la progression sans contrainte calendaire rigide. |
| **Pulse** | L'unité atomique d'exécution confiée à un agent (Contrat + Contexte + Validation). | **Mass / Poids** (`Light`, `Standard`, `Heavy`) + **Mode** (`Autopilot` / `Co-pilot`) | Granularité d'exécution, de log et de reprise sur erreur. |

### 3.2 Architecture Cognitive : Agents, Skills & Prompts
Dans **PULSE**, on ne gère pas seulement des tâches, on orchestre trois couches exécutables :

1. **Les Agents (Les Rôles — « Qui exécute ? ») :**
   * **Calibrator (Planner) :** Analyse la Feature, évalue l'Indice de Friction (`1–5`), suggère les *Skills* et découpe en Cycles.
   * **Executor (Worker) :** Exécute les Pulses atomiques dans un périmètre de fichiers restreint.
   * **Sentinel (Verifier) :** Exécute les vérifications déterministes (tests, types, lint), gère le budget de retries et déclenche le *Circuit Breaker* en cas de dérive.
   * **Chronicler (Observer) :** Agrège les traces en *Pulse Digest*, *Gate Review* et *Drift Audit*.
2. **Les Skills (Les Savoir-Faire — « Comment faire ? ») :**
   * Modules de connaissance procédurale réutilisables (ex: `skill-supabase-migration`, `skill-vue-quasar-ui`, `skill-mcp-server`).
   * Attachés sélectivement au Cycle lors du *Shaping* pour éviter de polluer la fenêtre de contexte.
3. **Les Contrats de Prompt (Le Carburant — « Quoi produire ? ») :**
   * Chaque Pulse reçoit un prompt structuré en 4 blocs stricts :
     1. **Contexte minimal** *(fichiers autorisés en lecture/écriture)*.
     2. **Skills actifs** *(conventions et règles métier injectées)*.
     3. **Livrable attendu** *(artefact précis à produire)*.
     4. **Critère de sortie (Done Criteria)** *(commande déterministe de validation)*.

---

## 4. Les 5 Rituels de Communication

| Rituel | Déclencheur | Participants | Objectif |
| :--- | :--- | :--- | :--- |
| **1. Phase Calibration** | Création d'une Feature | Product / Tech Lead (+ **Calibrator**) | Fixer l'intention, l'**Appetite**, l'**Indice de Friction (`1–5`)** et découper en Cycles. |
| **2. Pulse Shaping** | Avant le démarrage d'un Cycle | Tech Lead / Dev (+ **Calibrator**) | Verrouiller les contrats techniques, sélectionner les **Skills** et calibrer les **Pulses**. |
| **3. Pulse Digest** | Quotidien (Asynchrone) ou reprise de session | Équipe / Pilotage (généré par **Chronicler**) | Lire l'état réel des graphes, les retries consommés et le *Loop Drift* en < 90 secondes. |
| **4. Gate Review** | Fin de chaque Cycle | Dev / Reviewer (+ **Sentinel / Chronicler**) | Inspecter les preuves, valider les tests/diffs et décider : `GO`, `PATCH` ou `RECALIBRATE`. |
| **5. Drift Audit** | Clôture de Feature ou déclenchement *Circuit Breaker* | Équipe / Pilotage (+ **Chronicler**) | Analyser les boucles/retries et **mettre à jour les Skills et Prompts** du projet. |

---

## 5. Templates Opérationnels PULSE

### Template A : Phase Calibration (Feature)
```markdown
# [FEATURE-ID] Nom de la Feature
- **Statut :** Calibration | In Flow | At Gate | Completed
- **Indice de Friction :** [1 - Déterministe | 2 - Structurée | 3 - Exploratoire | 4 - Complexe | 5 - R&D]
- **Appetite & Circuit Breaker :** Max [X] Cycles | Seuil d'alerte : [Y] retries cumulés
- **Justification de la Friction :** (ex: Couplage fort avec le moteur d'exécution, absence de tests E2E sur ce module)
- **Projected Span Global :** ~Xh Agent Compute / ~Xh Human Attention

## Intention & Critères de Succès
- **Problème résolu :** 
- **Definition of Done globale :**
  - [ ] Critère fonctionnel 1
  - [ ] Critère technique / performance 2

## Découpage en Cycles & Skills pressentis
1. **Cycle 1 — [Nom, ex: Schéma & Core]** | Skills : `[skill-db, skill-ts]` | Gate : Migration + tests unitaires verts.
2. **Cycle 2 — [Nom, ex: Orchestration]** | Skills : `[skill-agent-graph]` | Gate : Exécution nominale + gestion d'erreur.
3. **Cycle 3 — [Nom, ex: UI Séquenceur]** | Skills : `[skill-ui-components]` | Gate : Revue visuelle + validation UX.
```

---

### Template B : Pulse Shaping (Contrat de Cycle)
```markdown
# Cycle [N] : [Nom du Cycle]
- **Feature parente :** [FEATURE-ID]
- **Skills injectés :** `[skill-1]`, `[skill-2]`
- **Budget de Retries (Circuit Breaker) :** [ex: 4 retries max]
- **Temps de Gate estimé :** [ex: 20 min]

## Contrat & Garde-fous (Contexte Agent)
- **Périmètre fichiers autorisés :** `src/modules/...`
- **Contraintes strictes :** (ex: Validation Zod obligatoire, pas de modification des migrations existantes)
- **Commande de vérification automatique :** `npm run typecheck && npm run test:unit`

## Liste des Pulses (Contrats atomiques)
| ID | Titre du Pulse | Mass | Mode | Skill principal | Critère de sortie déterministe |
| :--- | :--- | :--- | :--- | :--- | :--- |
| P1 | Générer la migration et les types | Light | Autopilot | `skill-db` | `db:migrate` OK + types exportés |
| P2 | Implémenter le calculateur Span | Heavy | Co-pilot | `skill-ts` | 100% coverage sur `span.spec.ts` |
| P3 | Exposer l'endpoint API | Standard | Autopilot | `skill-api` | Tests d'intégration 200/422 OK |
```

---

### Template C : Pulse Digest (Daily Asynchrone)
```markdown
## ⚡ Pulse Digest — [Nom de la Feature] | [Date]
**Cycle actif :** `C[X] - [Nom du Cycle]` | **Friction :** `[1-5]/5`
**État du Span :** `[Temps écoulé]` / `[Projected Span]` *(Dérive : `[+0m / +35m]`)*

### 1. Pulses consolidés (24h)
* ✅ **Passés du 1er coup :** `[P1]`, `[P2]`
* 🔄 **Passés après retry :** `[P3]` *(2 retries — cause : typage strict API)*
* ⏳ **En cours :** `[P4]` *(Mode : Autopilot)*

### 2. Alertes de dérive (Loop Drift)
* ⚠️ **[Nom du Pulse ou Nœud]** : `[X]/[Max]` retries consommés.
  * *Diagnostic Sentinel :* [Ex: Conflit de schéma entre la table `cycles` et le validateur].

### 3. Décision / Action humaine requise
* [ ] **[Action concrète]** *(ex: Valider le contrat du Pulse P4 ou relever le Circuit Breaker de +2 retries)*.
* *(Si rien : "Aucune action requise — flux nominal en Autopilot.")*
```

---

### Template D : Gate Review (Validation de Fin de Cycle)
```markdown
## 🚦 Gate Review — `C[X] : [Nom du Cycle]`
**Feature :** `[Nom de la Feature]` | **Date :** `[Date]`

### 1. Bilan d'exécution du Cycle
* **Pulses :** `[X]/[Total]` validés | **Retries totaux :** `[N]` / `[Budget max]`
* **Temps réel vs Projeté :**
  * 🤖 *Agent Compute :* `[X min]` *(estimé : `[Y min]`)*
  * 🧠 *Attention Humaine :* `[X min]` *(estimé : `[Y min]`)*
* **Impact sur les Cycles suivants :** `[Aucun décalage / Décalage de +30m sur C3]`

### 2. Livrables & Preuves (Artifacts)
* **Code / PR :** `[Lien PR ou commit]`
* **Vérifications Sentinel :** `[Tests OK / Lint OK / Build OK]`
* **Point d'attention trace :** [Ex: L'agent a ajouté un index SQL pour stabiliser la requête].

### 3. Décision de Gate
* [ ] **🟢 GO** — Cycle validé. Ouverture immédiate du `Cycle [X+1]`.
* [ ] **🟡 PATCH** — Lancement d'un sous-cycle correctif ciblé (`[1-2 pulses max]`) sur : *[préciser]*.
* [ ] **🔴 RECALIBRATE** — Circuit Breaker déclenché. Friction sous-estimée (`[Ancienne]` → `[Nouvelle]`) ; retour en *Phase Calibration*.
```

---

### Template E : Drift Audit (Post-Mortem & Capitalisation Skills)
```markdown
# Drift Audit — [FEATURE-ID]
- **Friction Initiale :** [1-5] → **Friction Ressentie :** [1-5]
- **Projected Span Initial :** [Xh] → **Span Réel :** [Yh]

## Analyse des Boucles (Top 3 des Retries)
1. **Pulse [ID] :** [X retries] — *Cause racine :* (ex: Règle de nommage absente du Skill)
2. **Pulse [ID] :** [X retries] — *Cause racine :* (ex: Contexte trop large, fichiers parasites inclus)

## Capitalisation Système (Mise à jour Agents, Skills & Prompts)
- [ ] **Skill mis à jour :** `[Nom du Skill]` → Règle ajoutée : *[description précise]*
- [ ] **Template de Prompt ajusté :** *[ex: Ajouter systématiquement le fichier `types.ts` en contexte]*
- [ ] **Garde-fou Sentinel ajouté :** *[ex: Vérification lint spécifique]*
```