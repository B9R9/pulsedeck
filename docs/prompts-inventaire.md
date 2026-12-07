# Inventaire exhaustif des prompts & textes injectés (PulseDeck)

> Document produit pour le ticket `puls-6` — **inventaire exhaustif, verbatim et classé** de tous les textes injectés dans les sessions IA (`startSession`, `openInTerminal`) et appels IA ponctuels (`askAi`, `localAiAsk`), afin de préparer la décision de **Gate C1** et le lot d'implémentation **C2** (extension de `PromptTrigger` et de `PromptsEditor`).

---

## Sommaire

1. [Légende des décisions & conventions](#1-légende-des-décisions--conventions)
2. [Inventaire par domaine](#2-inventaire-par-domaine)
   - [2.1 Modèles déjà éditables (`src/lib/promptsConfig.ts`)](#21-modèles-déjà-éditables-srclibpromptsconfigts)
   - [2.2 Génération de session & consignes (`prompt.ts`, `consignes.ts`, `proximity.ts`)](#22-génération-de-session--consignes-promptts-consignests-proximityts)
   - [2.3 Appels IA structurés PULSE (`src/lib/ai.ts`)](#23-appels-ia-structurés-pulse-srclibaits)
   - [2.4 Agents d'analyse Feature / Cycle / Pulse (`src/lib/featureAgents.ts`)](#24-agents-danalyse-feature--cycle--pulse-srclibfeatureagentsts)
   - [2.5 Pull Requests GitHub (`src/lib/prAi.ts`)](#25-pull-requests-github-srclibpraits)
   - [2.6 Meetings & Rituels PULSE (`src/lib/pulseMeetings.ts`)](#26-meetings--rituels-pulse-srclibpulsemeetingsts)
   - [2.7 Vue Forgejo (`src/components/ForgejoView.tsx`)](#27-vue-forgejo-srccomponentsforgejoviewtsx)
   - [2.8 Carte du code, Réponse session, Diagnostic local & Agent Rust](#28-carte-du-code-réponse-session-diagnostic-local--agent-rust)
3. [Points d'architecture & risques identifiés](#3-points-darchitecture--risques-identifiés)
   - [3.1 Doublons `FEATURE_AGENTS[].defaultPrompt` (à supprimer en `puls-8`)](#31-doublons-feature_agentsdefaultprompt-à-supprimer-en-puls-8)
   - [3.2 Impact sur `PromptsEditor` (`src/components/Modals.tsx`)](#32-impact-sur-promptseditor-srccomponentsmodalstsx)
   - [3.3 Risque de fallback de `generateSessionPrompt` (`src/lib/prompt.ts`)](#33-risque-de-fallback-de-generatesessionprompt-srclibpromptts)
4. [Couverture complète des appelants & définitions (`askAi`, `localAiAsk`, `openInTerminal`, `startSession`)](#4-couverture-complète-des-appelants--définitions)
5. [Bilan quantitatif pour la Gate C1](#5-bilan-quantitatif-pour-la-gate-c1)

---

## 1. Légende des décisions & conventions

- **`déjà éditable`** : déjà exposé dans `PROMPT_TRIGGERS` (`src/lib/promptsConfig.ts`) et modifiable globalement ou par projet dans `PromptsEditor`.
- **`éditable`** : texte comportemental, rôle métier ou consigne d'analyse à migrer vers `PromptTrigger` en C2.
- **`à trancher (Gate C1)`** : texte mixte (contrat outil/workflow ou structurel vs préférence utilisateur) nécessitant une validation humaine en Gate C1 avant C2.
- **`verrouillé`** : schéma JSON, consigne « Réponds UNIQUEMENT… », noms de champs/enums attendus par un parser, colonnes CSV, mise en forme pure des données injectées, ou contrat technique Rust/CLI.

---

## 2. Inventaire par domaine

### 2.1 Modèles déjà éditables (`src/lib/promptsConfig.ts`)

> **Note sur `SESSION_HEADER` (`src/lib/promptsConfig.ts:10-22`)** : préfixe mutualisé concaténé au début de `defaultValue` des 6 déclencheurs `session_*` (`INV-01` à `INV-06`). Comme il est inclus directement dans la valeur par défaut de chacun de ces déclencheurs, il est déjà modifiable dans `PromptsEditor` :
> ```text
> {{wfPrefix}}Tu travailles sur le projet « {{projectName}} » dans le dossier {{cwd}}.
> Ta tâche : {{ticketType}} {{ticketId}} « {{ticketTitle}} »{{hierarchyContext}}.
>
> {{projectContextSection}}
> {{parentFeatureSection}}
> {{parentCycleSection}}
> {{taskSection}}
> {{childrenSection}}
> {{proximitySection}}
> {{linksSection}}
> {{documentationSection}}
> ```

| ID | Emplacement | Texte (extrait fidèle / verbatim) | Variables interpolées | Décision | Raison | Clé prévue |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **INV-01** | `src/lib/promptsConfig.ts:25-36` | `SESSION_HEADER` +<br>`## Consignes`<br>`- Découpe ce Flow en Features PULSE (<= 3 Cycles chacune) dans \`{{ticketsCsv}}\` (\`type=feature\`, \`parent={{ticketId}}\`, \`depends_on:<id>\`).`<br>`- Liste les fichiers P1/P2 (\`.pulsesdeck/code-graph.json\`), résume les choix dans \`## Réflexion & Décisions\` et sauvegarde toute ADR structurante dans \`brain/adr-<slug>.md\` (Obsidian) avec \`[[adr-<slug>]]\`.`<br>`- N'exécute aucune feature. {{modeNote}}` | `{{wfPrefix}}`, `{{projectName}}`, `{{cwd}}`, `{{ticketType}}`, `{{ticketId}}`, `{{ticketTitle}}`, `{{hierarchyContext}}`, `{{projectContextSection}}`, `{{parentFeatureSection}}`, `{{parentCycleSection}}`, `{{taskSection}}`, `{{childrenSection}}`, `{{proximitySection}}`, `{{linksSection}}`, `{{documentationSection}}`, `{{ticketsCsv}}`, `{{modeNote}}` | `déjà éditable` | Déjà configurable via `PromptsModal` (global / projet). | `session_flow` |
| **INV-02** | `src/lib/promptsConfig.ts:37-49` | `SESSION_HEADER` +<br>`## Consignes`<br>`- Tickets : \`{{ticketsCsv}}\` (\`type=cycle\`, \`parent={{ticketId}}\`, \`workflow=wf-cycle\`, \`depends_on:<id>\`).`<br>`- Graphe : \`.pulsesdeck/code-graph.json\` (\`node scripts/code-graph.mjs --around <fichier> --ticket-block\`).`<br>`- Renseigne \`## Périmètre & Proximité\` (P1/P2/P3) et \`## Réflexion & Décisions\` dans chaque cycle. Si une ADR est prise, écris-la dans \`brain/adr-<slug>.md\` (Obsidian) et cite \`[[adr-<slug>]]\`.`<br>`- Ne lance aucun cycle. {{modeNote}}` | Idem `INV-01` (`SESSION_HEADER` + `{{ticketsCsv}}`, `{{modeNote}}`) | `déjà éditable` | Déjà configurable via `PromptsModal` (global / projet). | `session_feature` |
| **INV-03** | `src/lib/promptsConfig.ts:50-61` | `SESSION_HEADER` +<br>`## Consignes`<br>`- Tickets : \`{{ticketsCsv}}\` (\`type=pulse\`, \`parent={{ticketId}}\`, \`workflow=wf-pulse\`, \`pulse_weight\`, \`pulse_mode\`, \`pulse_skills\`, \`pulse_contract\`).`<br>`- Graphe : \`.pulsesdeck/code-graph.json\`. Renseigne P1/P2/P3 et \`## Réflexion & Décisions\` dans chaque pulse.`<br>`- Arrête-toi après le plan : n'exécute aucune pulse. Termine par \`Prochaine étape : lancer {{ticketId}}\`.` | Idem `SESSION_HEADER` + `{{ticketsCsv}}` (`{{modeNote}}` absent) | `déjà éditable` | Déjà configurable via `PromptsModal` (global / projet). | `session_cycle_plan` |
| **INV-04** | `src/lib/promptsConfig.ts:62-74` | `SESSION_HEADER` +<br>`## Consignes`<br>`- Tickets : \`{{ticketsCsv}}\` \| Graphe : \`.pulsesdeck/code-graph.json\`.`<br>`- Limite : {{maxParallel}} pulse(s) max en parallèle par vague. Respecte \`## Points critiques\`.`<br>`- Évite les chaînes bash (\`;\`, \`&&\`) et les \`grep\` globaux ; utilise \`.pulsesdeck/code-graph.json\` et les fichiers P1.`<br>`- Si une ADR est prise, sauvegarde-la dans \`brain/adr-<slug>.md\` (Obsidian) et cite \`[[adr-<slug>]]\`. {{modeNote}}` | Idem `INV-01` + `{{maxParallel}}` | `déjà éditable` | Déjà configurable via `PromptsModal` (global / projet). | `session_cycle_run` |
| **INV-05** | `src/lib/promptsConfig.ts:75-87` | `SESSION_HEADER` +<br>`## Consignes`<br>`- Tickets : \`{{ticketsCsv}}\` \| Lis en priorité P1/P2 (\`.pulsesdeck/code-graph.json\`).`<br>`- Évite les chaînes bash multi-commandes (\`;\`, \`&&\`) qui se font rejeter ; lance des commandes simples.`<br>`- Mettre à jour le graphe si la structure change (\`npm run code:graph\`) et noter toute décision clé dans \`## Réflexion & Décisions\` (ou \`brain/adr-<slug>.md\` si ADR).`<br>`- {{modeNote}}` | Idem `INV-01` | `déjà éditable` | Déjà configurable via `PromptsModal` (global / projet). | `session_pulse` |
| **INV-06** | `src/lib/promptsConfig.ts:88-99` | `SESSION_HEADER` +<br>`## Consignes`<br>`- Tickets : \`{{ticketsCsv}}\` \| Graphe : \`.pulsesdeck/code-graph.json\`.`<br>`{{debugNote}}`<br>`- {{modeNote}}` | Idem `INV-01` + `{{debugNote}}` | `déjà éditable` | Déjà configurable via `PromptsModal` (global / projet). | `session_bug` |
| **INV-07** | `src/lib/promptsConfig.ts:100-106` | `Découpe ce Flow en 1 à N Features PULSE livrables (<= 3 Cycles chacune). Pour chaque feature : friction (1–5), appetite (1–3), horizon (min), dependsOnIndices, fichiers P1/P2 probables dans description, et rationale (choix, risques, ADR éventuelle). En français, concis.` | `{{ticketId}}` *(transmise par `buildProposeFeaturesPrompt`, non utilisée par défaut)* | `déjà éditable` | Déjà configurable via `PromptsModal`. | `ai_propose_features` |
| **INV-08** | `src/lib/promptsConfig.ts:107-113` | `Découpe cette feature en cycles PULSE convergents (étapes techniques cohérentes avec retryBudget et Gate). Liste les fichiers concernés dans description et remplis rationale (pourquoi cet ordre, risques). En français, concis.` | `{{ticketId}}` *(transmise par `buildProposeCyclesPrompt`, non utilisée par défaut)* | `déjà éditable` | Déjà configurable via `PromptsModal`. | `ai_propose_cycles` |
| **INV-09** | `src/lib/promptsConfig.ts:114-120` | `Propose les pulses atomiques manquantes dans l'ordre : poids (LIGHT/STANDARD/HEAVY), mode (AUTOPILOT/COPILOT), skills, promptContract (contextFiles, objective, constraints, doneCriteria) et rationale. En français, concis.` | `{{ticketId}}` *(transmise par `buildProposePulsesPrompt`, non utilisée par défaut)* | `déjà éditable` | Déjà configurable via `PromptsModal`. | `ai_propose_pulses` |
| **INV-10** | `src/lib/promptsConfig.ts:121-127` | `Relis ce qu'il a écrit, explore le code pour le confirmer et le préciser, puis complète le ticket selon la méthodologie PULSE (Friction 1–5 et Appetite pour une feature ; budget de retries pour un cycle ; poids, mode, skills et promptContract pour une pulse). Garde son intention, ne l'élargis pas. Rédige en français.`<br>`La description est en Markdown avec ces sections : "## Objectif", "## Critères d'acceptation" (liste à cocher), "## Fichiers et zones concernés" (chemins réels trouvés dans le code), "## Points d'attention".` | Aucune (`resolvePrompt` appelé sans `vars` à `ai.ts:363`) | `déjà éditable` | Déjà configurable via `PromptsModal`. | `ai_suggest_ticket` |
| **INV-11** | `src/lib/promptsConfig.ts:128-140` | `Tu es un architecte logiciel senior.`<br>`Analyse cette feature par rapport au code existant :`<br>`1. Modules / fichiers à créer ou modifier et responsabilités de chacun.`<br>`2. Contrats partagés (types, API, schémas, événements) à poser avant de coder.`<br>`3. Choix structurants et couplages à éviter.`<br>`4. Découpage recommandé en étapes (cycles) sans écrire de code.` | `{{ticketId}}` *(transmise par `buildFeatureAgentPrompt`, non utilisée par défaut)* | `déjà éditable` | Déjà configurable via `PromptsModal`. | `agent_architecture` |
| **INV-12** | `src/lib/promptsConfig.ts:141-153` | `Tu es un auditeur sécurité applicative.`<br>`Analyse cette feature sous l'angle sécurité :`<br>`1. Surface d'attaque introduite (entrées utilisateur, IPC, réseau, fichiers, prompts).`<br>`2. Contrôles d'accès, permissions et validations indispensables.`<br>`3. Risques d'injection, fuite de secrets ou contournement.`<br>`4. Mesures concrètes à intégrer dans la spec avant implémentation.` | `{{ticketId}}` | `déjà éditable` | Déjà configurable via `PromptsModal`. | `agent_security` |
| **INV-13** | `src/lib/promptsConfig.ts:154-166` | `Tu es un ingénieur QA / fiabilité.`<br>`Identifie toutes les limites et cas limites de cette feature :`<br>`1. États vides, données invalides, timeouts et pannes partielles.`<br>`2. Concurrence, race conditions, double-clic ou annulation en cours.`<br>`3. Limites de volumétrie / performance et comportement dégradé attendu.`<br>`4. Cas limites à transformer en critères d'acceptation explicites.` | `{{ticketId}}` | `déjà éditable` | Déjà configurable via `PromptsModal`. | `agent_limits` |
| **INV-14** | `src/lib/promptsConfig.ts:167-179` | `Tu es un staff engineer critique et pragmatique.`<br>`Évalue les points forts et les points faibles de cette feature telle que décrite :`<br>`1. Points forts : ce qui est clair, bien aligné avec le produit et le code.`<br>`2. Points faibles : zones floues, sur-ingénierie ou dettes potentielles.`<br>`3. Angles morts et hypothèses implicites à valider.`<br>`4. Alternatives plus simples ou gains rapides possibles.` | `{{ticketId}}` | `déjà éditable` | Déjà configurable via `PromptsModal`. | `agent_strengths_weaknesses` |
| **INV-15** | `src/lib/promptsConfig.ts:180-192` | `Tu es un tech lead qui relit une spécification avant lancement.`<br>`Audite la complétude de cette feature :`<br>`1. Ambiguïtés ou décisions produit non tranchées.`<br>`2. Prérequis techniques ou dépendances manquantes.`<br>`3. Critères d'acceptation mesurables (Definition of Done) à ajouter.`<br>`4. Verdict : prête à découper ou points bloquants à clarifier d'abord.` | `{{ticketId}}` | `déjà éditable` | Déjà configurable via `PromptsModal`. | `agent_audit` |
| **INV-16** | `src/lib/promptsConfig.ts:193-204` | `Tu es un spécialiste qualité et tests.`<br>`Évalue l'impact de cette feature et sa stratégie de vérification :`<br>`1. Fonctionnalités existantes risquant une régression.`<br>`2. Tests unitaires, d'intégration ou E2E à prévoir (cas nominaux + erreurs).`<br>`3. Données ou mocks nécessaires pour tester sereinement.` | `{{ticketId}}` | `déjà éditable` | Déjà configurable via `PromptsModal`. | `agent_tests_impact` |

---

### 2.2 Génération de session & consignes (`prompt.ts`, `consignes.ts`, `proximity.ts`)

| ID | Emplacement | Texte (extrait fidèle / verbatim) | Variables interpolées | Décision | Raison | Clé prévue |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **INV-17** | `src/lib/prompt.ts:28-32` (`buildDocumentationSection`) | `## Documentation`<br>`### Note : ${n.name}`<br>`${n.content.trim()}` | `n.name`, `n.content` | `verrouillé` | Mise en forme pure des notes Obsidian liées via `[[lien]]`. | `-` |
| **INV-18** | `src/lib/prompt.ts:35-59` (`childrenSection`) | `## ${heading}` (`Features existantes & Prochain ID` \| `Cycles existants & Prochain ID` \| `Pulses existantes & Prochain ID`)<br>`- ${c.id} — ${c.title} [${STATUS_LABELS[c.status]}]${deps}` (ou `*(aucune feature/cycle/pulse existante)*`)<br>`Prochain ID libre suggéré : \`${nextIdFor(all, project, childType)}\`` | `heading`, `c.id`, `c.title`, `STATUS_LABELS[c.status]`, `deps`, `nextIdFor(...)` | `verrouillé` | Mise en forme de données issues des tickets + calcul technique du prochain ID libre respectant `project.ticketCodes`. | `-` |
| **INV-19** | `src/lib/prompt.ts:62-76` (`pulseDeckRefsSection`) | `## Repères techniques PulseDeck`<br>`- **Fichier tickets** : \`${csvPath}\``<br>(si feature/cycle) `- **Colonnes CSV** : \`id,type,parent,title,description,status,order,links,cause,workflow,created,updated,pulse_friction,pulse_appetite,pulse_horizon,pulse_review_min,pulse_retry_budget,pulse_cb_tripped,pulse_gate_status,pulse_weight,pulse_mode,pulse_skills,pulse_retries,pulse_duration_s,pulse_contract\``<br>`- **Valeurs attendues (${childType})** : \`type=${childType}\`, \`parent=${ticket.id}\`, \`status=todo\`, \`workflow=${childWf}\`, \`links\` au format \`depends_on:<id>\` séparés par \`;\``<br>`- **Skills PULSE** : \`.pulsesdeck/skills.json\``<br>`- **Graphe de code** : \`.pulsesdeck/code-graph.json\` (ou \`node scripts/code-graph.mjs --around <fichier> --ticket-block\`)` | `csvPath`, `childType`, `ticket.id`, `childWf` | `verrouillé` | Contrat technique strict du schéma CSV (`STD_COLS` dans `csv.ts`) et des fichiers internes PulseDeck ; toute altération casserait le parsing CSV par les agents. | `-` |
| **INV-20** | `src/lib/prompt.ts:102-108` (`assemblePulseExecutionContext` — bloc 1) | `### [1. System Role: Executor]`<br>`Tu exécutes le ticket atomique \`${ticket.id}\` (${ticket.title}) en mode \`${ticket.executionMode ?? "AUTOPILOT"}\` (poids \`${ticket.weight ?? "STANDARD"}\`).`<br>`Respecte strictement le périmètre de fichiers autorisés et les critères de sortie ci-dessous.` | `ticket.id`, `ticket.title`, `ticket.executionMode`, `ticket.weight` *(→ `{{ticketId}}`, `{{ticketTitle}}`, `{{executionMode}}`, `{{weight}}`)* | `éditable` | Rôle et consigne comportementale de l'exécuteur PULSE ; l'utilisateur doit pouvoir ajuster la posture d'exécution sans toucher aux blocs de données. | `session_executor_role` |
| **INV-21** | `src/lib/prompt.ts:110-135` (`assemblePulseExecutionContext` — blocs 2 à 4) | `### [2. Active Skills]` / `#### Skill \`${s.slug}\` (${s.maturity})` / `- Périmètre autorisé :` / `- Commande de vérification :` / `${s.instructionsMd}`<br>`### [3. Minimal Context — Fichiers autorisés]` (`- \`${f}\``)<br>`### [4. Pulse Objective, Constraints & Done Criteria]` (`- **Objectif :**`, `- **Contraintes strictes :**`, `- **Critère de sortie (Done Criteria) :**`) | `skills[]`, `contract.contextFiles`, `contract.objective`, `contract.constraints`, `contract.doneCriteria` | `verrouillé` | Mise en forme structurée du contrat PULSE (`PromptContract`) et des `ProjectSkill` (déjà éditables par ailleurs dans leurs écrans dédiés). | `-` |
| **INV-22** | `src/lib/prompt.ts:182-188` (`generateSessionPrompt` — section Forgejo) | `### Dépôts Forgejo (${fjUrl})`<br>`- \`${r}\``<br>`- Push dépôt principal : \`git push forgejo <branche>\`. Autre dépôt : utilise l'outil MCP \`forgejo_publish\` (ne modifie jamais le remote local).` | `fjUrl`, `fjRepos[]` *(→ `{{forgejoUrl}}`, `{{forgejoRepos}}`)* | `à trancher (Gate C1)` | Contient un contrat technique fort (`git push forgejo`, outil MCP `forgejo_publish`, interdiction de modifier le remote local), mais l'utilisateur peut vouloir adapter la stratégie de push/PR Forgejo. À trancher : verrouillé ou clé dédiée. | `session_forgejo` *(si éditable)* |
| **INV-23** | `src/lib/prompt.ts:175-178, 190-218` (`generateSessionPrompt` — sections contexte) | `, dans le cycle ${cycle.id} « ${cycle.title} »` / ` de la feature ${feature.id} « ${feature.title} »` / ` (flow ${flow.id})` ; `## Contexte du projet` ; `## Feature ${feature.id} — ${feature.title}` ; `## Cycle ${cycle.id} — ${cycle.title}` + `Plan du cycle :` (`${s.order}. ${s.id} ${s.title} — ${STATUS_LABELS[s.status]}${s.id === ticket.id ? "  ← toi" : ""}`) ; `## ${ticket.id} — ${ticket.title} (ta tâche)` (`(pas de description)`) ; `## Liens` (`- ${LINK_LABELS[lt]} ${id}...`) | `cycle`, `feature`, `flow`, `project.body`, `siblings`, `ticket`, `ticket.links` | `verrouillé` | Mise en forme factuelle de la hiérarchie, des descriptions et des liens des tickets. | `-` |
| **INV-24** | `src/lib/prompt.ts:221-223` (`modeNote` — mode `auto`) | `Mode AUTO : va jusqu'au bout — mets à jour le statut dans ${csvPath} (running → testing pendant les vérifications → done une fois validé) et crée la Pull Request si tout est vert (sinon passe à failed avec une note d'échec).` | `csvPath` *(→ `{{ticketsCsv}}`)* | `éditable` | Consigne de pilotage injectée via `{{modeNote}}` ; l'utilisateur doit pouvoir ajuster les règles de passage `running → testing → done` ou de création de PR. | `session_mode_auto` |
| **INV-25** | `src/lib/prompt.ts:224` (`modeNote` — mode `human`) | `Mode MANUEL : mets à jour le statut dans ${csvPath} (running → testing avant ton rapport HITL) et attends la validation humaine avant de passer à done ou créer la PR.` | `csvPath` *(→ `{{ticketsCsv}}`)* | `éditable` | Consigne de pilotage HITL injectée via `{{modeNote}}` en mode manuel. | `session_mode_manual` |
| **INV-26** | `src/lib/prompt.ts:244` (`debugNote` — `wf === "wf-debug"`) | `Cause inconnue : diagnostique sans rien modifier, et termine par la cause racine et le correctif proposé.` | Aucune | `éditable` | Consigne métier injectée dans `session_bug` via `{{debugNote}}` ; identique à `INV-29` (`consignes.ts:30`). | `session_debug_note` |
| **INV-27** | `src/lib/prompt.ts:249-271` (`generateSessionPrompt` — fallback rétrocompatible) | `Tu travailles sur le projet « ${project.name} » dans le dossier ${projectCwd(project)}.`<br>`Ta tâche : ${ticket.type} ${ticket.id} « ${ticket.title} »${hierarchyContext}.`<br>`...` + `pulseDeckRefsSection` + `section(wf ? "Consignes PulseDeck" : "Consignes", consignes(...))` | `wf`, `project`, `ticket`, `hierarchyContext`, sections | `verrouillé` | Garde-fou de rétrocompatibilité si une surcharge utilisateur ne contient ni `taskSection` ni `project.name` (voir §3.3). | `-` |
| **INV-28** | `src/lib/consignes.ts:26` (`consignes` — ticket feuille sans workflow) | `Réalise uniquement cette tâche, sans déborder sur les suivantes du plan.`<br>`Appuie-toi sur le code existant du dépôt et ses conventions.` | Aucune | `éditable` | Consigne comportementale ajoutée en l'absence de workflow `/wf-*` (actuellement atteinte dans le fallback `prompt.ts:267`). | `session_consigne_no_wf` |
| **INV-29** | `src/lib/consignes.ts:30` (`consignes` — `wf === "wf-debug"`) | `Cause inconnue : diagnostique sans rien modifier, et termine par la cause racine et le correctif proposé.` | Aucune | `éditable` | Doublon exact de `INV-26` (`prompt.ts:244`) ; à mutualiser sur la même clé. | `session_debug_note` *(mutualisé avec `INV-26`)* |
| **INV-30** | `src/lib/consignes.ts:31` (`consignes` — clôture HITL avec workflow) | `La validation humaine finale (HITL) se fait dans PulseDeck après la session : termine par ton rapport HITL, sans attendre de réponse.` | Aucune | `éditable` | Consigne de fin de session avec workflow `/wf-*`. | `session_consigne_hitl` |
| **INV-31** | `src/lib/consignes.ts:32` (`consignes` — résumé sans workflow) | `Termine par un résumé court : ce qui a été fait, fichiers modifiés, points à vérifier, ce qui reste.` | Aucune | `éditable` | Format de restitution attendu en l'absence de workflow. | `session_consigne_summary` |
| **INV-32** | `src/lib/proximity.ts:265-285` (`formatProximityMarkdown`) | `## Périmètre & Proximité`<br>`- **P1 (Direct — à modifier)** :`<br>`- **P2 (Impact — appelants / contrats)** :`<br>`- **P3 (Périphérie — contexte / tests)** :`<br>`- **À créer** :`<br>`- **P4 (Hors périmètre)** : ${scope.p4Note}` | `scope.p1`, `scope.p2`, `scope.p3`, `scope.create`, `scope.p4Note` | `verrouillé` | Format couplé aux expressions régulières de `parseProximity` (`src/lib/proximity.ts:65-140`) et aux scripts de graphe. | `-` |

---

### 2.3 Appels IA structurés PULSE (`src/lib/ai.ts`)

| ID | Emplacement | Texte (extrait fidèle / verbatim) | Variables interpolées | Décision | Raison | Clé prévue |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **INV-33** | `src/lib/ai.ts:173-174` (`GROUNDING`) | `Consulte en priorité .pulsesdeck/code-graph.json (ou \`node scripts/code-graph.mjs --query <mot>\`) et n'ouvre que les fichiers P1/P2 utiles. Ne modifie aucun fichier.` | Aucune | `éditable` | Directive de grounding commune à `proposeFeatures`, `proposeCycles`, `proposePulses`, `suggestTicket`, `calibrateFeatureFriction` ; à unifier avec `INV-44` (`featureAgents.ts:22-23`). | `ai_grounding` |
| **INV-34** | `src/lib/ai.ts:124-131, 154-157` (`buildProposeFeaturesPrompt`, `skillsCatalogBlock`) | `Projet : ${project.name}`<br>`${compactText(project.body, 1200)}`<br>`Flow ${flow.id} : ${flow.title}`<br>`${compactText(flow.body, 8000)}`<br>`Skills PULSE disponibles :`<br>`- ${s.slug} (${s.maturity}) : ${s.description}` | `project.name`, `project.body`, `flow.id`, `flow.title`, `flow.body`, `skills[]`, `proximityBlock` | `verrouillé` | Mise en forme de données injectées dans le prompt de découpe de Flow. | `-` |
| **INV-35** | `src/lib/ai.ts:122, 134-135` (`buildProposeFeaturesPrompt` — schéma JSON) | `Réponds UNIQUEMENT avec un tableau JSON, sans texte autour :`<br>`[{"title": "...", "description": "objectif, périmètre, critères de succès", "files": ["src/..."], "rationale": "pourquoi cette frontière de feature, friction choisie, risques et hors-périmètre", "frictionScore": 3, "appetiteMaxCycles": 2, "initialHorizonMinutes": 120, "dependsOnIndices": [0]}]` | Aucune | `verrouillé` | Contrat JSON strict consommé par `extractJson` et `parseFeatureProposal` (`ai.ts:97-112, 148-150`). | `-` |
| **INV-36** | `src/lib/ai.ts:229-231` (`buildProposeCyclesPrompt` — `pulsePart`) | *(si `withPulses`)* `\nUne pulse est une unité de travail atomique PULSE (LIGHT 5m, STANDARD 15m, HEAVY 35m), avec un résultat vérifiable.\nPrévois en général 2 à 5 cycles et 2 à 6 pulses par cycle.`<br>*(sinon)* `\nPrévois en général 2 à 5 cycles (sans détailler les pulses).` | `withPulses` | `à trancher (Gate C1)` | Contient à la fois une définition de référence PULSE (`LIGHT 5m, STANDARD 15m, HEAVY 35m`, liée au schéma) et une heuristique de volumétrie (`2 à 5 cycles`, `2 à 6 pulses par cycle`) potentiellement personnalisable. | `ai_propose_cycles_pulse_part` *(ou variable `{{pulsePart}}`)* |
| **INV-37** | `src/lib/ai.ts:236-243` (`buildProposeCyclesPrompt` — contexte) | `Projet : ${project.name}`<br>`${compactText(project.body, 1200)}`<br>`Feature ${feature.id} : ${feature.title} (Friction F${feature.frictionScore ?? 2})`<br>`${compactText(feature.body, 5000)}` | `project`, `feature`, `skillsCatalogBlock`, `proximityBlock` | `verrouillé` | Mise en forme de données du projet et de la Feature. | `-` |
| **INV-38** | `src/lib/ai.ts:228, 232-234, 246-247` (`buildProposeCyclesPrompt` — schéma JSON) | `Réponds UNIQUEMENT avec un tableau JSON, sans texte autour :`<br>`[{"title": "...", "description": "objectif de l'étape, critère de fin", "files": ["src/..."], "rationale": "pourquoi ce cycle et son ordre, hypothèses clés", "retryBudget": 5, "humanReviewMinutes": 20, "pulses": [{"title": "...", "description": "ce qu'il faut faire, fichiers probables, critère d'acceptation", "rationale": "pourquoi cette pulse et ce découpage, risques ou alternatives écartées", "weight": "LIGHT\|STANDARD\|HEAVY", "executionMode": "AUTOPILOT\|COPILOT", "skillIds": ["slug"], "promptContract": {"contextFiles": ["src/..."], "objective": "...", "constraints": ["..."], "doneCriteria": "npm run build"}}]}]` *(ou sans `"pulses"` si `!withPulses`)* | `withPulses` | `verrouillé` | Contrat JSON strict consommé par `extractJson`, `parseCycleProposal` et `parsePulseProposal` (`ai.ts:63-85, 261-263`). | `-` |
| **INV-39** | `src/lib/ai.ts:277-285` (`buildProposePulsesPrompt` — contexte) | `Projet : ${project.name}`<br>`Feature ${feature.id} : ${feature.title} (Friction F${feature.frictionScore ?? 2})`<br>`Cycle ${cycle.id} : ${cycle.title}`<br>`Pulses déjà prévues dans ce cycle :`<br>`${existing.map((p) => \`- ${p.title}\`).join("\n") \|\| "(aucune)"}` | `project`, `feature`, `cycle`, `existing[]`, `skillsCatalogBlock`, `proximityBlock` | `verrouillé` | Mise en forme des données du cycle et des pulses existantes. | `-` |
| **INV-40** | `src/lib/ai.ts:288` (`buildProposePulsesPrompt` — schéma JSON) | `Réponds UNIQUEMENT avec un tableau JSON : [{"title": "...", "description": "...", "rationale": "pourquoi cette pulse, risques ou choix d'implémentation", "weight": "LIGHT\|STANDARD\|HEAVY", "executionMode": "AUTOPILOT\|COPILOT", "skillIds": ["slug"], "promptContract": {"contextFiles": ["src/..."], "objective": "...", "constraints": ["..."], "doneCriteria": "npm run build"}}]` | Aucune | `verrouillé` | Contrat JSON strict consommé par `extractJson` et `parsePulseProposal` (`ai.ts:63-72, 303-305`). | `-` |
| **INV-41a** | `src/lib/ai.ts:349-361` (`suggestTicket` — contexte) | `Projet : ${project.name}` / `Parent : ${parent.id} ${parent.title}` / `L'utilisateur crée un ticket de type ${kind}. Il a écrit :`<br>`Titre : ${title \|\| "(vide)"}`<br>`Description : ${body \|\| "(vide)"}`<br>`Tickets existants (pour les liens) : ${known}` | `project`, `parent`, `kind`, `title`, `body`, `skillsCatalogBlock`, `proximityBlock`, `known` | `verrouillé` | Mise en forme de l'entrée utilisateur et du contexte projet/tickets. | `-` |
| **INV-41b** | `src/lib/ai.ts:364-379` (`suggestTicket` — consignes champs & schéma JSON) | `Liens : uniquement des identifiants de la liste ci-dessus, type parmi related, depends_on, blocks, duplicate. Aucun lien si rien n'est pertinent.`<br>*(conditionnels selon `type`)* : `Ajoute "cause": "known" \| "unknown"` ; `Ajoute "frictionScore", "appetiteMaxCycles" et "cycles"...` ; `Ajoute "retryBudget" et "humanReviewMinutes"...` ; `Ajoute "weight", "executionMode", "skillIds" et "promptContract"...`<br>`Réponds UNIQUEMENT avec un objet JSON : {"title": "titre amélioré, court", "description": "markdown", ...}` | `type` (`bug` \| `feature` \| `cycle` \| `pulse`) | `verrouillé` | Noms de champs, valeurs énumérées attendues (`related`, `depends_on`, `blocks`, `duplicate`, `known`/`unknown`, `LIGHT`/`STANDARD`/`HEAVY`, `AUTOPILOT`/`COPILOT`) et schéma JSON parsé à `ai.ts:380-412`. | `-` |
| **INV-42** | `src/lib/ai.ts:440-446` (`calibrateFeatureFriction` — rôle Calibrator) | `Tu es **Calibrator**, l'agent de Phase Calibration de la méthode **PULSE**.`<br>`Évalue l'Indice de Friction (1 à 5) et l'Appetite (nombre max de Cycles) pour cette Feature :`<br>`- 1 (Déterministe ×1.0) : spec figée, pattern déjà en place, risque très faible.`<br>`- 2 (Structurée ×1.2) : implémentation standard multi-fichiers bien cadrée.`<br>`- 3 (Exploratoire ×1.5) : zone partiellement connue, arbitrages d'architecture ou d'UI.`<br>`- 4 (Complexe ×1.9) : fort couplage, dépendances multiples, risques de régression.`<br>`- 5 (R&D / Inconnue ×2.5) : prototype, API/infra non maîtrisée, forte incertitude.` | Aucune *(contexte injecté séparément à `448-455`)* | `éditable` | Rôle métier et grille de calibration PULSE de l'agent Calibrator ; personnalisable selon les critères de l'équipe/projet. | `ai_calibrate_friction` |
| **INV-43** | `src/lib/ai.ts:448-458` (`calibrateFeatureFriction` — contexte & schéma JSON) | `Projet : ${project.name}` / `Feature ${feature.id} : ${feature.title}` / `Découpage actuel : ${structure}`<br>`Réponds UNIQUEMENT avec un objet JSON :`<br>`{"frictionScore": 2, "appetiteMaxCycles": 3, "justification": "courte justification factuelle"}` | `project`, `feature`, `structure` | `verrouillé` | Mise en forme des données + schéma JSON strict parsé à `ai.ts:460-473`. | `-` |

---

### 2.4 Agents d'analyse Feature / Cycle / Pulse (`src/lib/featureAgents.ts`)

| ID | Emplacement | Texte (extrait fidèle / verbatim) | Variables interpolées | Décision | Raison | Clé prévue |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **INV-44** | `src/lib/featureAgents.ts:22-23` (`GROUNDING`) | `Consulte en priorité .pulsesdeck/code-graph.json (ou \`node scripts/code-graph.mjs --query <mot>\`) et n'ouvre que les fichiers concernés (P1/P2). Ne modifie aucun fichier.` | Aucune | `éditable` | Quasi-doublon de `INV-33` (`ai.ts:173-174` : `fichiers P1/P2 utiles` vs `fichiers concernés (P1/P2)`). À unifier sur la clé `ai_grounding`. | `ai_grounding` *(unifié avec `INV-33`)* |
| **INV-45** | `src/lib/featureAgents.ts:25-109` (`FEATURE_AGENTS[].defaultPrompt`) | 6 textes d'agents (`architecture`: `31-38`, `security`: `45-52`, `limits`: `59-66`, `strengths_weaknesses`: `73-80`, `audit`: `87-94`, `tests_impact`: `101-107`) identiques à `agent_*` dans `promptsConfig.ts`. | Aucune | `verrouillé` | **Code mort / doublon** : jamais lu par `buildFeatureAgentPrompt` (qui appelle `resolvePrompt("agent_" + agent.id)` à `:124-125`). À supprimer en `puls-8` (voir §3.1). | `-` *(doublon de `INV-11`..`INV-16`)* |
| **INV-46** | `src/lib/featureAgents.ts:128-138` (`buildFeatureAgentPrompt` — adaptations regex cycle/pulse) | *(si `isCycle && !hasOverride`)* : `.replace(/cette feature telle que décrite/g, "ce cycle tel que décrit").replace(/cette feature/g, "ce cycle").replace(/en étapes \(cycles\)/g, "en étapes (pulses)")`<br>*(si `isPulse && !hasOverride`)* : `.replace(/cette feature telle que décrite/g, "cette pulse telle que décrite").replace(/cette feature/g, "cette pulse").replace(/Découpage recommandé en étapes \(cycles\) sans écrire de code\./g, "Étapes d'implémentation recommandées sans écrire de code.")` | `ticket.type`, `hasOverride` | `à trancher (Gate C1)` | Fragile dès qu'un prompt `agent_*` est personnalisé (`!hasOverride` le désactive totalement) ou reformulé. À trancher : remplacer par une variable `{{ticketKind}}` / déclinaisons dédiées, ou garder en l'état. | `{{ticketKind}}` *(ou garder tel quel)* |
| **INV-47** | `src/lib/featureAgents.ts:139-156` (`buildFeatureAgentPrompt` — contexte) | `Projet : ${project.name}`<br>`${TYPE_LABELS[parent.type]} parent ${parent.id} — ${parent.title}`<br>`${TYPE_LABELS[ticket.type]} ${ticket.id} — ${ticket.title}`<br>`Cycles déjà prévus` / `Pulses déjà prévues` + `proximityBlock` | `project`, `parent`, `ticket`, `children`, `proximityBlock` | `verrouillé` | Mise en forme factuelle des données du ticket, de son parent, de ses enfants et de la proximité P1–P4. | `-` |
| **INV-48** | `src/lib/featureAgents.ts:157` (`buildFeatureAgentPrompt` — suffixe de sortie) | `Réponds en français, de façon structurée, concise et actionnable (listes courtes, fichiers exacts si trouvés).` | Aucune | `à trancher (Gate C1)` | Imposé après toute instruction `agent_*` (même surchargée par l'utilisateur). À trancher : en faire une clé globale (`agent_output_format`), l'intégrer dans chaque `agent_*` de `promptsConfig.ts`, ou la laisser verrouillée comme garde-fou de format. | `agent_output_format` *(si éditable)* |

---

### 2.5 Pull Requests GitHub (`src/lib/prAi.ts`)

| ID | Emplacement | Texte (extrait fidèle / verbatim) | Variables interpolées | Décision | Raison | Clé prévue |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **INV-49** | `src/lib/prAi.ts:17-30` (`PR_AI_ACTIONS[0]` — `review`) | `Tu es un reviewer senior exigeant et pragmatique.`<br>`Réalise une revue de code approfondie de cette Pull Request :`<br>`1. Commence par récupérer le diff complet avec \`gh pr diff <PR_NUMBER>\` et inspecte les fichiers modifiés si besoin.`<br>`2. Identifie les bugs potentiels, régressions, cas limites non gérés et problèmes de concurrence.`<br>`3. Signale les problèmes de lisibilité, duplication, typage ou dette technique (avec fichier et ligne précise).`<br>`4. Termine par un verdict clair : APPROVE, REQUEST_CHANGES ou COMMENT, avec la liste priorisée des points bloquants vs suggestions.`<br>`Ne modifie aucun fichier.` | `<PR_NUMBER>` *(remplacé par `String(pr.number)` à `:120` → `{{prNumber}}`)* | `éditable` | Consigne de revue de PR GitHub ; critères et grille de review personnalisables par l'équipe. | `ai_pr_review` *(ou `pr_review`, voir §3.2)* |
| **INV-50** | `src/lib/prAi.ts:32-44` (`PR_AI_ACTIONS[1]` — `testing`) | `Tu es un ingénieur QA / test automation.`<br>`Évalue et vérifie les tests de cette Pull Request :`<br>`1. Inspecte le diff via \`gh pr diff <PR_NUMBER>\` et repère les comportements ajoutés ou modifiés.`<br>`2. Exécute les commandes de test / build du projet si disponibles (sans modifier de fichiers) et rapporte les résultats exacts.`<br>`3. Liste les scénarios non couverts : cas nominaux, cas limites, erreurs, et propose des tests concrets (fichier + cas à ajouter).`<br>`Ne modifie aucun fichier.` | `<PR_NUMBER>` *(→ `{{prNumber}}`)* | `éditable` | Consigne QA / stratégie de test sur PR GitHub. | `ai_pr_testing` *(ou `pr_testing`)* |
| **INV-51** | `src/lib/prAi.ts:46-58` (`PR_AI_ACTIONS[2]` — `security`) | `Tu es un auditeur sécurité applicative.`<br>`Audite les changements de cette Pull Request (\`gh pr diff <PR_NUMBER>\`) :`<br>`1. Contrôle les entrées utilisateur, commandes shell/IPC, chemins de fichiers, requêtes et permissions.`<br>`2. Vérifie l'absence de secrets, tokens, fuites d'informations ou contournements de garde-fous.`<br>`3. Classe les constats par sévérité (Critique / Élevée / Moyenne / RAS) avec remédiation concrète.`<br>`Ne modifie aucun fichier.` | `<PR_NUMBER>` *(→ `{{prNumber}}`)* | `éditable` | Consigne d'audit sécurité sur PR GitHub. | `ai_pr_security` *(ou `pr_security`)* |
| **INV-52** | `src/lib/prAi.ts:60-72` (`PR_AI_ACTIONS[3]` — `summary`) | `Tu es un tech lead qui prépare un merge.`<br>`Résume fidèlement cette Pull Request à partir de \`gh pr diff <PR_NUMBER>\` :`<br>`1. Ce que fait concrètement la PR (en 3-5 puces claires, au-delà du titre).`<br>`2. Modules, contrats ou APIs impactés et effets de bord possibles.`<br>`3. Prérequis ou risques avant merge (migrations, config, conflits, checks CI).`<br>`Ne modifie aucun fichier.` | `<PR_NUMBER>` *(→ `{{prNumber}}`)* | `éditable` | Consigne de synthèse pré-merge sur PR GitHub. | `ai_pr_summary` *(ou `pr_summary`)* |
| **INV-53** | `src/lib/prAi.ts:74-85` (`PR_AI_ACTIONS[4]` — `fix`) | `Tu es un développeur senior chargé de finaliser cette Pull Request.`<br>`1. Vérifie l'état de la PR (\`gh pr view <PR_NUMBER>\`, commentaires, checks en échec, conflits éventuels).`<br>`2. Place-toi sur la branche de la PR (\`gh pr checkout <PR_NUMBER>\` si nécessaire et si le working tree est propre).`<br>`3. Corrige les problèmes demandés / checks en échec / conflits, puis lance les tests et le build pour valider.` | `<PR_NUMBER>` *(→ `{{prNumber}}`)* | `éditable` | Consigne de correction interactive de PR GitHub (mode terminal). | `ai_pr_fix` *(ou `pr_fix`)* |
| **INV-54** | `src/lib/prAi.ts:110-139` (`buildPrAiPrompt` — bloc contexte PR) | `PR #${pr.number} : ${pr.title}`<br>`Auteur : ${pr.author} \| Branches : ${pr.headRef} -> ${pr.baseRef} \| Groupe : ${pr.group} \| CI : ${pr.ci}`<br>`Diff : +${pr.additions} -${pr.deletions} (${pr.changedFiles} fichiers)`<br>`Mergeability`, `Review decision`, `Description`, `Fichiers modifiés`, `Checks en échec`, `Derniers commentaires` | `pr`, `detail` (`GhPrRow`, `GhPrDetail`) | `verrouillé` | Mise en forme factuelle des métadonnées extraites de `gh`. | `-` |

---

### 2.6 Meetings & Rituels PULSE (`src/lib/pulseMeetings.ts`)

| ID | Emplacement | Texte (extrait fidèle / verbatim) | Variables interpolées | Décision | Raison | Clé prévue |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **INV-55** | `src/lib/pulseMeetings.ts:23-49` (`MEETING_META[type].purpose`) | - `PHASE_CALIBRATION` : `Fixer l'intention, l'Appetite, l'Indice de Friction (1–5) et découper en Cycles.`<br>- `PULSE_SHAPING` : `Verrouiller les contrats techniques, sélectionner les Skills et calibrer les Pulses.`<br>- `PULSE_DIGEST` : `Lire l'état réel des graphes, les retries consommés et le Loop Drift en < 90s.`<br>- `GATE_REVIEW` : `Inspecter les preuves, valider les tests/diffs et décider : GO, PATCH ou RECALIBRATE.`<br>- `DRIFT_AUDIT` : `Analyser les boucles/retries et mettre à jour les Skills et Prompts du projet.` | `type` (`PulseRitualType`) | `à trancher (Gate C1)` | Texte affiché dans l'UI de `MeetingsPanel` ET injecté dans le prompt Chronicler (`:313`). À trancher : rester verrouillé comme définition canonique PULSE ou devenir éditable / paramétrable via `{{meetingPurpose}}`. | `ai_meeting_purpose_*` *(ou `{{meetingPurpose}}`)* |
| **INV-56** | `src/lib/pulseMeetings.ts:312-321` (`analyzeMeetingWithAi` — rôle Chronicler) | `Tu es **Chronicler**, l'agent de synthèse et d'observabilité PULSE pour le projet **${project.name}**.`<br>`On prépare le meeting : **${meta.label}** (${meta.purpose}).`<br><br>`Voici la documentation préparée :`<br>`${markdownDoc}`<br><br>`Produis :`<br>`1. Un résumé exécutif court (< 3 phrases, factuel, zéro blabla).`<br>`2. 2 à 4 points d'analyse concrets (risques, dérives, goulots).`<br>`3. 2 à 4 actions prioritaires à mener.` | `project.name`, `meta.label`, `meta.purpose`, `markdownDoc` *(→ `{{projectName}}`, `{{meetingLabel}}`, `{{meetingPurpose}}`, `{{markdownDoc}}`)* | `éditable` | Rôle et consignes rédactionnelles de l'agent Chronicler pour l'analyse IA des 5 rituels. | `ai_meeting_chronicler` |
| **INV-57** | `src/lib/pulseMeetings.ts:323-324` (`analyzeMeetingWithAi` — schéma JSON) | `Réponds UNIQUEMENT avec un objet JSON valide :`<br>`{"summary": "...", "analysis": ["..."], "actions": ["..."]}` | Aucune | `verrouillé` | Contrat JSON strict parsé à `pulseMeetings.ts:327-337`. | `-` |

---

### 2.7 Vue Forgejo (`src/components/ForgejoView.tsx`)

| ID | Emplacement | Texte (extrait fidèle / verbatim) | Variables interpolées | Décision | Raison | Clé prévue |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **INV-58** | `src/components/ForgejoView.tsx:228-247` (`auditPr`) | `Tu audites la Pull Request Forgejo #${prDetail.number} : "${prDetail.title}" (${prDetail.headRef} -> ${prDetail.baseRef}).`<br>`Mission : ${role}`<br>`Réponds en français structuré (Markdown concis).`<br>`Diff :`<br>`\`\`\`diff\n${diffSlice \|\| "(diff vide)"}\n\`\`\``<br>*Variantes `role` (`:230-235`)* :<br>- `review` : `Revue de code senior : bugs, cas limites, architecture, verdict (APPROVE / REQUEST_CHANGES).`<br>- `security` : `Audit sécurité : injections, secrets, permissions, validation des entrées.`<br>- `tests` : `Audit QA & tests : scénarios manquants, cas limites, tests à ajouter.` | `prDetail.number`, `prDetail.title`, `prDetail.headRef`, `prDetail.baseRef`, `role` (`kind`), `diffSlice` | `éditable` | Consignes d'audit PR Forgejo (3 angles : review, sécurité, tests) ; personnalisables selon les standards de l'équipe. *(En C2 : trancher entre 1 clé avec `{{mission}}` ou 3 clés `forgejo_audit_pr_*`.)* | `forgejo_audit_pr` *(ou `forgejo_audit_pr_review` / `_security` / `_tests`)* |
| **INV-59** | `src/components/ForgejoView.tsx:260-274` (`auditBranches`) | `Tu audites les branches du dépôt Forgejo ${overview.owner}/${overview.repoName} (branche par défaut : ${overview.defaultBranch}).`<br>`Branches Forgejo :`<br>`${list}`<br>`Détail git branch -vv : ${shell.stdout.slice(0, 4000)}` *(si dispo)*<br>`Donne un plan d'action clair en français : branches à merger, branches à rebaser, branches obsolètes à supprimer.` | `overview.owner`, `overview.repoName`, `overview.defaultBranch`, `list`, `shell.stdout` | `éditable` | Règles d'hygiène et de nettoyage des branches Forgejo. | `forgejo_audit_branches` |
| **INV-60** | `src/components/ForgejoView.tsx:276-287` (`auditCommit`) | `Tu audites le commit ${c.shortSha} ("${c.message}" par ${c.author}).`<br>`Vérifie : 1) bugs ou régressions potentiels, 2) secrets/données sensibles, 3) qualité & maintenabilité.`<br>`\`\`\`diff\n${patch \|\| "(diff indisponible en local)"}\n\`\`\`` | `c.shortSha`, `c.message`, `c.author`, `patch` | `éditable` | Critères de vérification d'un commit Forgejo. | `forgejo_audit_commit` |
| **INV-61** | `src/components/ForgejoView.tsx:302-309` (`runCiAgent`) | `La commande CI "${ciCmd}" a échoué (code ${res.code}) sur le projet ${project?.name ?? cwd}.`<br>`Analyse l'erreur, identifie la cause racine et propose le correctif exact :`<br>`\`\`\`\n${combined.slice(-10_000)}\n\`\`\`` | `ciCmd`, `res.code`, `project?.name ?? cwd`, `combined` | `éditable` | Consigne de diagnostic en cas d'échec CI locale/Forgejo. | `forgejo_ci_diagnostic` |
| **INV-62** | `src/components/ForgejoView.tsx:316-327` (`runDocSyncAgent`) | `Tu es l'agent Doc Sync du projet ${project?.name ?? cwd}.`<br>`À partir des changements récents ci-dessous, rédige les mises à jour nécessaires pour README.md et docs/ (sections impactées, nouvelles commandes ou comportements).`<br>`\`\`\`\n${(diffRes?.stdout ?? "(aucun diff)").slice(0, 8000)}\n\`\`\`` | `project?.name ?? cwd`, `diffRes?.stdout` | `éditable` | Rôle et cibles documentaires de l'agent Doc Sync (`README.md`, `docs/`). | `forgejo_doc_sync` |
| **INV-63** | `src/components/ForgejoView.tsx:329-340` (`runObsidianBrainAgent`) | `Tu es l'agent Cerveau Obsidian du projet ${project.name} (${project.prefix}).`<br>`Produis une note Markdown synthétique et actionnable pour Obsidian (architecture actuelle, décisions récentes, points de vigilance, liens utiles).`<br>`Commits récents :`<br>`${logRes?.stdout ?? ""}`<br>`PRs ouvertes : ${overview.prs.length}, Branches : ${overview.branches.length}` *(si `overview`)* | `project.name`, `project.prefix`, `logRes?.stdout`, `overview` | `éditable` | Structure et ton de la note de synthèse générée dans `brain/projects/<slug>-cerveau.md`. | `forgejo_obsidian_brain` |

---

### 2.8 Carte du code, Réponse session, Diagnostic local & Agent Rust

| ID | Emplacement | Texte (extrait fidèle / verbatim) | Variables interpolées | Décision | Raison | Clé prévue |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **INV-64** | `src/components/CodeMapView.tsx:227-237` (`runAiAnalysis`) | `Tu es un architecte logiciel. Voici le résumé structurel (graphe de code) du projet :`<br>`\`\`\`json\n${JSON.stringify(summary, null, 2)}\n\`\`\``<br>`Produis une analyse claire et concise en français (Markdown) pour aider le développeur à comprendre rapidement le projet :`<br>`1. Architecture globale & rôle des domaines principaux.`<br>`2. Fichiers pivots (hubs) et pourquoi ils sont centraux.`<br>`3. Fonctions clefs (connexions, complexité, sensibilité) et flux principaux.`<br>`4. Points d'attention lors des modifications.` | `summary` (`project`, `sha`, `stats`, `domains`, `hubFiles`, `keyFunctions`) | `éditable` | Plan d'analyse architecturale sauvegardé dans `.pulsesdeck/code-analysis.md`. | `ai_codemap_analysis` |
| **INV-65** | `src/lib/store.tsx:565-573` (`replyToSession` — sans `--resume`) | *(si `useNativeResume` : `cleanReply` brut envoyé directement)*<br>*(si `!useNativeResume`)* :<br>`Réponse utilisateur sur le ticket ${ticket.id} (${ticket.title}) :`<br><br>`${cleanReply}`<br><br>`Applique cette réponse dans le dépôt et mets à jour le bilan du ticket.` | `ticket.id`, `ticket.title`, `cleanReply` *(→ `{{ticketId}}`, `{{ticketTitle}}`, `{{replyText}}`)* | `éditable` | Encapsulation de relance utilisateur lorsque la reprise native `--resume` est indisponible (ex. moteur local ou absence de `resumeId`). | `session_reply_followup` |
| **INV-66** | `src/lib/store.tsx:911-933` (`openBlankTerminal`) | `prompt: ""` | Aucune *(lancement shell nu ou CLI nu via `launch: "shell" \| "claude"`)* | `verrouillé` | Contrat d'ouverture d'un terminal interactif vierge ; aucun texte à injecter. | `-` |
| **INV-67** | `src/components/Modals.tsx:1427-1431` (`SettingsModal` — test modèle local) | `Réponds uniquement par: OK` | Aucune | `verrouillé` | Sonde technique minimale de connectivité sur l'endpoint OpenAI-compatible local (`cwd` omis). | `-` |
| **INV-68** | `src-tauri/src/local_agent.rs:497-507` (`run_agent_loop`) | *(si `read_only`)* : `Workspace : ${cwd}\nTu es en mode lecture seule : explore de façon économique (list_files avec max_depth=2, grep_search, puis read_file ciblé sur les plages utiles) avant de répondre. N'invente aucun chemin ni script.`<br>*(sinon)* : `Workspace : ${cwd}\nTu es un agent de développement autonome dans le workspace : explore de façon ciblée (list_files, grep_search, read_file par plages), applique tes modifications avec write_file/edit_file et vérifie avec run_command.` | `cwd.display()`, `read_only` | `verrouillé` | Contrat technique Rust couplé aux schémas d'outils JSON exposés par `tool_schemas(read_only)` (`list_files`, `grep_search`, `read_file`, `write_file`, `edit_file`, `run_command`) et au paramètre `max_depth=2`. | `-` |

---

## 3. Points d'architecture & risques identifiés

### 3.1 Doublons `FEATURE_AGENTS[].defaultPrompt` (à supprimer en `puls-8`)

Dans `src/lib/featureAgents.ts:25-109`, chacune des 6 entrées du tableau `FEATURE_AGENTS` (`architecture`, `security`, `limits`, `strengths_weaknesses`, `audit`, `tests_impact`) embarque une propriété `defaultPrompt` (lignes `31-38`, `45-52`, `59-66`, `73-80`, `87-94`, `101-107`) **qui est un doublon strict** des entrées `agent_architecture` à `agent_tests_impact` définies dans `src/lib/promptsConfig.ts:128-204`.

- En pratique, `buildFeatureAgentPrompt` (`src/lib/featureAgents.ts:124-125`) appelle `resolvePrompt(\`agent_${agent.id}\`, ...)`, lequel lit exclusivement `PROMPT_TRIGGERS` dans `promptsConfig.ts`.
- Le champ `FeatureAgent.defaultPrompt` (`src/lib/featureAgents.ts:14`) est donc **du code mort**, présentant un risque de divergence si un développeur modifie l'un sans modifier l'autre.
- **Action prévue (`puls-8`)** : supprimer `defaultPrompt` de l'interface `FeatureAgent` et des 6 objets de `FEATURE_AGENTS`.

### 3.2 Impact sur `PromptsEditor` (`src/components/Modals.tsx`)

Dans `src/components/Modals.tsx:58-62`, `PromptsEditor` construit ses catégories par filtrage strict sur **3 préfixes uniquement** :

```ts
const groups: { title: string; items: typeof PROMPT_TRIGGERS }[] = [
  { title: "Sessions d'exécution", items: PROMPT_TRIGGERS.filter((t) => t.key.startsWith("session_")) },
  { title: "Actions IA", items: PROMPT_TRIGGERS.filter((t) => t.key.startsWith("ai_")) },
  { title: "Actions & Agents", items: PROMPT_TRIGGERS.filter((t) => t.key.startsWith("agent_")) },
];
```

De plus, `PromptsEditor` (`src/components/Modals.tsx:121-126`) utilise `active.key.startsWith("session_")` pour dimensionner le `<textarea>` (18 lignes / 340px + police monospace).

**Conséquences pour C2 :**
1. Toute nouvelle clé ajoutée dans `PromptTrigger` (`src/lib/types.ts:88-104`) et `PROMPT_TRIGGERS` qui ne commence pas par `session_`, `ai_` ou `agent_` (par exemple `pr_*`, `forgejo_*`, `meeting_*`, `consigne_*`) **n'apparaîtra nulle part dans l'UI de `PromptsEditor`** si les groupes ne sont pas mis à jour en parallèle.
2. Passer de 16 à ~38–43 entrées va nécessiter soit :
   - d'introduire de nouveaux groupes explicites dans `PromptsEditor` (ex. `Pull Requests (GitHub)`, `Forgejo`, `Rituels PULSE`, `Consignes & Pilotage`) via une propriété `group` sur `PromptTriggerMeta` (plus robuste qu'un `startsWith`),
   - soit de ranger toutes les nouvelles clés sous `session_` / `ai_` / `agent_` (au risque d'allonger fortement les 3 listes existantes).

### 3.3 Risque de fallback de `generateSessionPrompt` (`src/lib/prompt.ts`)

Dans `src/lib/prompt.ts:249-271`, la condition qui décide si le modèle `resolved` est utilisé ou si l'on bascule sur le générateur legacy est :

```ts
if (resolved.includes(taskSection) || resolved.includes(project.name)) {
  return resolved.replace(/\n{3,}/g, "\n\n").trim() + "\n";
}
// Sinon : fallback rétrocompatible (lignes 254-271)
```

**Risques identifiés :**
1. **Perte silencieuse de personnalisation** : si un utilisateur édite un prompt `session_*` dans `PromptsModal` et supprime à la fois `{{taskSection}}` et `{{projectName}}` (ou si `project.name` n'apparaît pas dans le texte rendu), `generateSessionPrompt` ignore intégralement son template personnalisé sans aucun avertissement et retombe sur le format hardcodé des lignes `254-271` (qui injecte `pulseDeckRefsSection` et `consignes(...)`).
2. **Omission silencieuse de la tâche** : inversement, si un template personnalisé contient `{{projectName}}` mais omet `{{taskSection}}`, la condition passe (`resolved.includes(project.name)` est vrai) et la session démarre sans la description de la tâche (`taskSection`), ni le bloc `assemblePulseExecutionContext`.
3. **Couplage `/wf-*` avec `open_in_terminal` (`src-tauri/src/lib.rs:1162-1164`)** : côté Rust, pour Antigravity (`agy`), `open_in_terminal` détecte le workflow actif via `prompt.strip_prefix("/wf-")`. Un template personnalisé qui supprime `{{wfPrefix}}` en tête de prompt désactive silencieusement le suivi workflow AGY.

---

## 4. Couverture complète des appelants & définitions

Cette section recense **100 % des définitions, wrappers et appelants** de `askAi`, `localAiAsk`, `openInTerminal` et `startSession` dans le dépôt, avec renvoi systématique vers l'entrée correspondante du §2 (« aucun appelant sans ligne »).

### A. `askAi` / `api.aiAsk` / `ai_ask`

| Couche | Emplacement | Rôle / Appelant | Référence(s) inventaire (§2) |
| :--- | :--- | :--- | :--- |
| Commande Rust | `src-tauri/src/lib.rs:1091-1133` | `ai_ask` — exécute `claude -p --output-format json` (`stdin`) ou `agy --output-format json -p="$(cat ...)"` | Transport pur (reçoit `prompt` des appelants ci-dessous) |
| Wrapper API TS | `src/lib/api.ts:185-186` | `api.aiAsk` → `invoke("ai_ask", ...)` | Transport pur |
| Routeur moteur | `src/lib/vault.ts:87-98` | `askAi(cwd, prompt, s)` — route vers `api.localAiAsk` (`local`) ou `api.aiAsk` (`claude`/`agy`) | Routeur vers `ai_ask` ou `local_ai_ask` |
| Appelant via `trackedAsk` | `src/lib/ai.ts:187` → `proposeFeatures` (`:139-152`, appelé `src/lib/store.tsx:210`) | Découpe IA d'un Flow en Features | **INV-07**, **INV-33**, **INV-34**, **INV-35** |
| Appelant via `trackedAsk` | `src/lib/ai.ts:187` → `proposeCycles` (`:251-265`, appelé `src/lib/store.tsx:249`) | Découpe IA d'une Feature en Cycles | **INV-08**, **INV-33**, **INV-36**, **INV-37**, **INV-38** |
| Appelant via `trackedAsk` | `src/lib/ai.ts:187` → `proposePulses` (`:292-307`, appelé `src/lib/store.tsx:287`) | Découpe IA d'un Cycle en Pulses | **INV-09**, **INV-33**, **INV-39**, **INV-40** |
| Appelant via `trackedAsk` | `src/lib/ai.ts:187` → `suggestTicket` (`:326-413`, appelé `src/components/Modals.tsx:608, 1670`) | Suggestion / enrichissement IA d'un ticket | **INV-10**, **INV-33**, **INV-41a**, **INV-41b** |
| Appelant via `trackedAsk` | `src/lib/ai.ts:187` → `calibrateFeatureFriction` (`:422-474`, appelé `src/components/Modals.tsx:595`, `src/components/TicketsView.tsx:416`) | Calibration IA Friction & Appetite (Calibrator) | **INV-33**, **INV-42**, **INV-43** |
| Appelant direct | `src/lib/featureAgents.ts:196` (`runFeatureAgent`, appelé `src/components/FeatureAgentsPanel.tsx:72`) | Exécution des 6 agents d'analyse ticket | **INV-11** à **INV-16**, **INV-44**, **INV-45** *(doublon)*, **INV-46**, **INV-47**, **INV-48** |
| Appelant direct | `src/lib/prAi.ts:149` (`runPrAiAction`, appelé `src/components/GithubView.tsx:294`) | 5 actions IA sur PR GitHub (inline) | **INV-49** à **INV-54** |
| Appelant direct | `src/lib/pulseMeetings.ts:326` (`analyzeMeetingWithAi`, appelé `src/components/MeetingsPanel.tsx:77`) | Analyse Chronicler des 5 rituels PULSE | **INV-55**, **INV-56**, **INV-57** |
| Appelant direct | `src/components/ForgejoView.tsx:216` (`askAgent` si `backend !== "local"`) ← `auditPr` (`:246`), `auditBranches` (`:273`), `auditCommit` (`:286`), `runCiAgent` (`:309`), `runDocSyncAgent` (`:326`), `runObsidianBrainAgent` (`:340`) | 6 agents Forgejo (moteur Claude / AGY) | **INV-58** à **INV-63** |
| Appelant direct | `src/components/CodeMapView.tsx:239` (`runAiAnalysis`) | Analyse architecturale du `code-graph.json` | **INV-64** |

### B. `localAiAsk` / `api.localAiAsk` / `local_ai_ask`

| Couche | Emplacement | Rôle / Appelant | Référence(s) inventaire (§2) |
| :--- | :--- | :--- | :--- |
| Commande Rust | `src-tauri/src/lib.rs:754-789` | `local_ai_ask` — lance `local_agent::run_agent_loop` (`read_only` défaut `true`) si `cwd` valide, sinon `chat_completion` brut | **INV-68** *(si `cwd` fourni)* |
| Wrapper API TS | `src/lib/api.ts:234-235` | `api.localAiAsk` → `invoke("local_ai_ask", ...)` | Transport / délégation vers `INV-68` |
| Appelant direct | `src/lib/vault.ts:89` (`askAi` quand `s.engine === "local"`) | Tous les appelants `askAi` ci-dessus en mode moteur Local | Toutes les références du tableau A + **INV-68** |
| Appelant direct | `src/components/ForgejoView.tsx:215` (`askAgent` quand `backend === "local"`) | 6 actions Forgejo (`:246, 273, 286, 309, 326, 340`) | **INV-58** à **INV-63** + **INV-68** |
| Appelant direct | `src/components/Modals.tsx:1427` (`SettingsModal`, bouton « Tester le modèle local ») | Ping de connectivité OpenAI-compatible (`cwd` omis → sans `INV-68`) | **INV-67** |

### C. `openInTerminal` / `api.openInTerminal` / `open_in_terminal`

| Couche | Emplacement | Rôle / Appelant | Référence(s) inventaire (§2) |
| :--- | :--- | :--- | :--- |
| Commande Rust | `src-tauri/src/lib.rs:1138-1237` | `open_in_terminal` — écrit le prompt dans `.pulsedeck/prompts/<ts>.md`, extrait `/wf-*` pour `agy`, lance PTY ou Terminal/iTerm | Transport CLI/PTY (contraint `{{wfPrefix}}` sur `INV-01`..`INV-06`) |
| Wrapper API TS | `src/lib/api.ts:187-202` | `api.openInTerminal` → `invoke("open_in_terminal", a)` | Transport pur |
| Wrapper Store (`openInTerminal`) | `src/lib/store.tsx:880-909` (`:895`, via `buildSessionPrompt`) ← appelé par `Modals.tsx:544, 1008, 1650, 1732`, `Hud.tsx:572, 908`, `Tree.tsx:219`, `TicketsView.tsx:327, 552` | Ouverture d'une session interactive ticket dans le terminal | **INV-01** à **INV-06**, **INV-17** à **INV-32** *(selon type de ticket, mode, override et fallback)* |
| Wrapper Store (`openBlankTerminal`) | `src/lib/store.tsx:911-933` (`:918`, `prompt: ""`) ← appelé par `Hud.tsx:820`, `store.tsx:992` | Ouverture d'un terminal shell ou CLI vierge | **INV-66** |
| Appelant direct | `src/lib/prAi.ts:154-176` (`:163`, via `buildPrAiPrompt`) ← appelé par `GithubView.tsx:291` | Ouverture d'une action IA PR GitHub en terminal interactif | **INV-49** à **INV-54** |

> *(Note : `src/components/TicketsView.tsx:36, 60` appellent également `generateSessionPrompt` en lecture seule pour afficher/réinitialiser l'aperçu du prompt d'un ticket.)*

### D. `startSession` / `api.startSession` / `start_session`

| Couche | Emplacement | Rôle / Appelant | Référence(s) inventaire (§2) |
| :--- | :--- | :--- | :--- |
| Commande Rust | `src-tauri/src/lib.rs:443-613` | `start_session` — `local_agent::run_agent_loop` (`read_only = false`) si `engine == "local"`, sinon `agy` ou `claude` (`stream-json`) | **INV-68** *(si `engine === "local"`)* ; transport pur sinon |
| Wrapper API TS | `src/lib/api.ts:168-182` | `api.startSession` → `invoke("start_session", ...)` | Transport pur |
| Appelant direct | `src/lib/store.tsx:482` (`startPulse` `:467-498`, prompt via `buildSessionPrompt`) | Exécution automatisée d'une Pulse/Bug | **INV-01** à **INV-06**, **INV-17** à **INV-32**, + **INV-68** si moteur local |
| Appelant direct | `src/lib/store.tsx:601` (`replyToSession` `:543-618`, appelé par `Hud.tsx:480`, `TicketsView.tsx:354`) | Réponse utilisateur dans une session (`cleanReply` brut si `--resume`, sinon prompt contextualisé) | **INV-65** + **INV-68** si moteur local |

---

## 5. Bilan quantitatif pour la Gate C1

Décompte exact des **69 entrées** recensées dans les tableaux du §2 (`INV-01` à `INV-68`, dont `INV-41a` et `INV-41b`) :

| Catégorie | Nb d'entrées | Détail & clés concernées |
| :--- | :---: | :--- |
| **`déjà éditable`** | **16** | `INV-01` à `INV-16` (`6 session_*`, `4 ai_*`, `6 agent_*` dans `src/lib/promptsConfig.ts`) |
| **`éditable`** *(à ajouter en C2)* | **24** | **22 clés uniques** après déduplication :<br>• `ai_grounding` (unifie `INV-33` + `INV-44`)<br>• `session_debug_note` (unifie `INV-26` + `INV-29`)<br>• 1 rôle Executor (`INV-20`), 2 `modeNote` (`INV-24`, `INV-25`), 3 `consignes.ts` (`INV-28`, `INV-30`, `INV-31`)<br>• 1 Calibrator (`INV-42`), 1 Chronicler (`INV-56`), 1 CodeMap (`INV-64`), 1 `replyToSession` (`INV-65`)<br>• 5 actions PR GitHub (`INV-49` à `INV-53`)<br>• 6 actions Forgejo (`INV-58` à `INV-63` — **+2 clés** si `auditPr` est éclaté en `review`/`security`/`tests`, soit **24 clés**) |
| **`à trancher (Gate C1)`** | **5** | 1. `INV-22` : section Forgejo (`prompt.ts:182-188`)<br>2. `INV-36` : `pulsePart` (`ai.ts:229-231`)<br>3. `INV-46` : adaptations regex cycle/pulse (`featureAgents.ts:128-138`)<br>4. `INV-48` : suffixe « Réponds en français… » (`featureAgents.ts:157`)<br>5. `INV-55` : `MEETING_META.purpose` (`pulseMeetings.ts:23-49`) |
| **`verrouillé`** | **24** | Schémas JSON & règles de champs (`INV-35`, `INV-38`, `INV-40`, `INV-41b`, `INV-43`, `INV-57`), mise en forme de données (`INV-17`, `INV-18`, `INV-21`, `INV-23`, `INV-32`, `INV-34`, `INV-37`, `INV-39`, `INV-41a`, `INV-47`, `INV-54`), colonnes CSV (`INV-19`), garde-fou fallback (`INV-27`), doublon mort à supprimer (`INV-45`), contrats techniques CLI/local/Rust (`INV-66`, `INV-67`, `INV-68`) |
| **Total inventorié** | **69** | **100 % des textes injectés et 100 % des appelants couverts** |

### Repère de dimensionnement pour C2 (aide à la décision Gate C1)

- **Volume minimum de C2** *(si les 5 points à trancher restent verrouillés)* : **22 nouvelles clés** `PromptTrigger` (ou **24** si `auditPr` est décliné en 3 clés) + refonte des groupes de `PromptsEditor` (`src/components/Modals.tsx`) + garde-fou sur le fallback de `generateSessionPrompt` (`src/lib/prompt.ts:249`).
- **Volume maximum de C2** *(si les 5 points à trancher deviennent éditables)* : jusqu'à **~27–31 nouvelles clés** (selon le choix unitaire vs par sous-type pour `MEETING_META.purpose` et `auditPr`), portant `PROMPT_TRIGGERS` de **16** à **~38–47 entrées**.
- **Nettoyage indépendant (`puls-8`)** : suppression des 6 doublons `FEATURE_AGENTS[].defaultPrompt` (`INV-45`).

---

## 6. Suivi de migration C2 (`cycl-3`)

Toutes les entrées éditables retenues ont été migrées vers `PROMPT_TRIGGERS` (`src/lib/promptsConfig.ts`) et `PromptTrigger` (`src/lib/types.ts`), portant le registre de **16** à **43 clés** (toutes préfixées par `session_`, `ai_` ou `agent_` pour rester visibles dans `PromptsEditor`) :

- **Décisions sur les 5 points à trancher** :
  - `INV-22` (section Forgejo dans `prompt.ts`) : **verrouillé** (contrat technique `git push forgejo` + MCP `forgejo_publish`).
  - `INV-36` (`pulsePart` dans `ai.ts`) : **éditable** via `ai_propose_cycles_with_pulses` et `ai_propose_cycles_no_pulses`.
  - `INV-46` (adaptations regex cycle/pulse dans `featureAgents.ts`) : **verrouillé** (adaptation grammaticale technique quand `!hasOverride`).
  - `INV-48` (suffixe de formatage dans `featureAgents.ts`) : **éditable** via `agent_output_format`.
  - `INV-55` (`MEETING_META.purpose` dans `pulseMeetings.ts`) : **verrouillé** (définition canonique partagée avec l'UI `MeetingsPanel`, injectée via `{{meetingPurpose}}` dans `ai_meeting_chronicler`).
- **Actions PR GitHub (`ai_pr_*`) vs Forgejo (`ai_forgejo_audit_pr`)** : les 5 actions `ai_pr_*` supportent `<PR_NUMBER>` et `{{prNumber}}` (remplacés après `resolvePrompt`, y compris en surcharge) ; `ai_forgejo_audit_pr` utilise une clé unique avec `{{mission}}`.
- **Repli des anciennes surcharges (`puls-12`)** : la détection du modèle complet dans `generateSessionPrompt` se base sur le modèle brut (`rawPromptFor` : présence de `{{taskSection}}` ou `{{projectName}}`) et `consignes()` traite `flow` via `session_flow` sans `{{…}}` non résolus.
