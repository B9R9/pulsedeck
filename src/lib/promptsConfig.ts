import type { Project, PromptLimits, PromptTemplates, PromptTrigger, Settings } from "./types";

export interface PromptTriggerMeta {
  key: PromptTrigger;
  label: string;
  hint: string;
  defaultValue: string;
}

const SESSION_HEADER = [
  "{{wfPrefix}}Tu travailles sur le projet « {{projectName}} » dans le dossier {{cwd}}.",
  "Ta tâche : {{ticketType}} {{ticketId}} « {{ticketTitle}} »{{hierarchyContext}}.",
  "",
  "{{projectContextSection}}",
  "{{parentFeatureSection}}",
  "{{parentCycleSection}}",
  "{{taskSection}}",
  "{{childrenSection}}",
  "{{proximitySection}}",
  "{{linksSection}}",
  "{{documentationSection}}",
].join("\n");

export const PROMPT_TRIGGERS: PromptTriggerMeta[] = [
  {
    key: "session_flow",
    label: "Session Flow",
    hint: "Prompt injecté pour découper un Flow en Features PULSE.",
    defaultValue: [
      SESSION_HEADER,
      "## Consignes",
      "- Découpe ce Flow en Features PULSE (<= 3 Cycles chacune) dans `{{ticketsCsv}}` (`type=feature`, `parent={{ticketId}}`, `depends_on:<id>`).",
      "- Liste les fichiers P1/P2 (`.pulsesdeck/code-graph.json`), résume les choix dans `## Réflexion & Décisions` et sauvegarde toute ADR structurante dans `brain/adr-<slug>.md` (Obsidian) avec `[[adr-<slug>]]`.",
      "- N'exécute aucune feature. {{modeNote}}",
    ].join("\n"),
  },
  {
    key: "session_feature",
    label: "Session Feature",
    hint: "Prompt complet injecté pour une feature (/wf-feat). Variables : {{wfPrefix}}, {{projectName}}, {{cwd}}, {{ticketId}}, {{ticketTitle}}, {{ticketsCsv}}, {{taskSection}}, {{childrenSection}}, {{proximitySection}}, {{linksSection}}, {{documentationSection}}.",
    defaultValue: [
      SESSION_HEADER,
      "## Consignes",
      "- Tickets : `{{ticketsCsv}}` (`type=cycle`, `parent={{ticketId}}`, `workflow=wf-cycle`, `depends_on:<id>`).",
      "- Graphe : `.pulsesdeck/code-graph.json` (`node scripts/code-graph.mjs --around <fichier> --ticket-block`).",
      "- Renseigne `## Périmètre & Proximité` (P1/P2/P3) et `## Réflexion & Décisions` dans chaque cycle. Si une ADR est prise, écris-la dans `brain/adr-<slug>.md` (Obsidian) et cite `[[adr-<slug>]]`.",
      "- Ne lance aucun cycle. {{modeNote}}",
    ].join("\n"),
  },
  {
    key: "session_cycle_plan",
    label: "Session Cycle (sans pulses)",
    hint: "Prompt complet injecté quand un cycle n'a pas encore de pulses (/wf-cycle). Variables : {{ticketId}}, {{ticketsCsv}}, {{childrenSection}}, {{documentationSection}}…",
    defaultValue: [
      SESSION_HEADER,
      "## Consignes",
      "- Tickets : `{{ticketsCsv}}` (`type=pulse`, `parent={{ticketId}}`, `workflow=wf-pulse`, `pulse_weight`, `pulse_mode`, `pulse_skills`, `pulse_contract`).",
      "- Graphe : `.pulsesdeck/code-graph.json`. Renseigne P1/P2/P3 et `## Réflexion & Décisions` dans chaque pulse.",
      "- Arrête-toi après le plan : n'exécute aucune pulse. Termine par `Prochaine étape : lancer {{ticketId}}`.",
    ].join("\n"),
  },
  {
    key: "session_cycle_run",
    label: "Session Cycle (avec pulses)",
    hint: "Prompt complet injecté quand un cycle a déjà ses pulses (/wf-cycle). Variable spécifique : {{maxParallel}}.",
    defaultValue: [
      SESSION_HEADER,
      "## Consignes",
      "- Tickets : `{{ticketsCsv}}` | Graphe : `.pulsesdeck/code-graph.json`.",
      "- Limite : {{maxParallel}} pulse(s) max en parallèle par vague. Respecte `## Points critiques`.",
      "- Évite les chaînes bash (`;`, `&&`) et les `grep` globaux ; utilise `.pulsesdeck/code-graph.json` et les fichiers P1.",
      "- Si une ADR est prise, sauvegarde-la dans `brain/adr-<slug>.md` (Obsidian) et cite `[[adr-<slug>]]`. {{modeNote}}",
    ].join("\n"),
  },
  {
    key: "session_pulse",
    label: "Session Pulse",
    hint: "Prompt complet injecté au lancement d'une pulse (/wf-pulse).",
    defaultValue: [
      SESSION_HEADER,
      "## Consignes",
      "- Tickets : `{{ticketsCsv}}` | Lis en priorité P1/P2 (`.pulsesdeck/code-graph.json`).",
      "- Évite les chaînes bash multi-commandes (`;`, `&&`) qui se font rejeter ; lance des commandes simples.",
      "- Mettre à jour le graphe si la structure change (`npm run code:graph`) et noter toute décision clé dans `## Réflexion & Décisions` (ou `brain/adr-<slug>.md` si ADR).",
      "- {{modeNote}}",
    ].join("\n"),
  },
  {
    key: "session_bug",
    label: "Session Fix / Bug",
    hint: "Prompt complet injecté au lancement d'un ticket bug/fix (/wf-fix ou /wf-debug). Variable spécifique : {{debugNote}}.",
    defaultValue: [
      SESSION_HEADER,
      "## Consignes",
      "- Tickets : `{{ticketsCsv}}` | Graphe : `.pulsesdeck/code-graph.json`.",
      "{{debugNote}}",
      "- {{modeNote}}",
    ].join("\n"),
  },
  {
    key: "ai_propose_features",
    label: "Découpe IA d'un Flow en features",
    hint: "Consigne métier ajoutée lors de la découpe automatique d'un flow en features PULSE.",
    defaultValue:
      "Découpe ce Flow en 1 à N Features PULSE livrables (<= 3 Cycles chacune). Pour chaque feature : friction (1–5), appetite (1–3), horizon (min), dependsOnIndices, fichiers P1/P2 probables dans description, et rationale (choix, risques, ADR éventuelle). En français, concis.",
  },
  {
    key: "ai_propose_cycles",
    label: "Découpe IA en cycles",
    hint: "Consigne métier ajoutée lors de la découpe automatique d'une feature en cycles.",
    defaultValue:
      "Découpe cette feature en cycles PULSE convergents (étapes techniques cohérentes avec retryBudget et Gate). Liste les fichiers concernés dans description et remplis rationale (pourquoi cet ordre, risques). En français, concis.",
  },
  {
    key: "ai_propose_pulses",
    label: "Découpe IA en pulses",
    hint: "Consigne métier ajoutée lors de la découpe d'un cycle en pulses.",
    defaultValue:
      "Propose les pulses atomiques manquantes dans l'ordre : poids (LIGHT/STANDARD/HEAVY), mode (AUTOPILOT/COPILOT), skills, promptContract (contextFiles, objective, constraints, doneCriteria) et rationale. En français, concis.",
  },
  {
    key: "ai_suggest_ticket",
    label: "Enrichissement IA d'un ticket",
    hint: "Consigne métier ajoutée lors du bouton « Suggestion IA » à la création d'un ticket.",
    defaultValue:
      'Relis ce qu\'il a écrit, explore le code pour le confirmer et le préciser, puis complète le ticket selon la méthodologie PULSE (Friction 1–5 et Appetite pour une feature ; budget de retries pour un cycle ; poids, mode, skills et promptContract pour une pulse). Garde son intention, ne l\'élargis pas. Rédige en français.\nLa description est en Markdown avec ces sections : "## Objectif", "## Critères d\'acceptation" (liste à cocher), "## Fichiers et zones concernés" (chemins réels trouvés dans le code), "## Points d\'attention".',
  },
  {
    key: "agent_architecture",
    label: "🏛 Architecture",
    hint: "Agent d'analyse architecture dans Actions & Agents.",
    defaultValue: [
      "Tu es un architecte logiciel senior.",
      "Analyse cette feature par rapport au code existant :",
      "1. Modules / fichiers à créer ou modifier et responsabilités de chacun.",
      "2. Contrats partagés (types, API, schémas, événements) à poser avant de coder.",
      "3. Choix structurants et couplages à éviter.",
      "4. Découpage recommandé en étapes (cycles) sans écrire de code.",
    ].join("\n"),
  },
  {
    key: "agent_security",
    label: "🛡 Sécurité",
    hint: "Agent d'audit sécurité dans Actions & Agents.",
    defaultValue: [
      "Tu es un auditeur sécurité applicative.",
      "Analyse cette feature sous l'angle sécurité :",
      "1. Surface d'attaque introduite (entrées utilisateur, IPC, réseau, fichiers, prompts).",
      "2. Contrôles d'accès, permissions et validations indispensables.",
      "3. Risques d'injection, fuite de secrets ou contournement.",
      "4. Mesures concrètes à intégrer dans la spec avant implémentation.",
    ].join("\n"),
  },
  {
    key: "agent_limits",
    label: "🚧 Limites",
    hint: "Agent QA / cas limites dans Actions & Agents.",
    defaultValue: [
      "Tu es un ingénieur QA / fiabilité.",
      "Identifie toutes les limites et cas limites de cette feature :",
      "1. États vides, données invalides, timeouts et pannes partielles.",
      "2. Concurrence, race conditions, double-clic ou annulation en cours.",
      "3. Limites de volumétrie / performance et comportement dégradé attendu.",
      "4. Cas limites à transformer en critères d'acceptation explicites.",
    ].join("\n"),
  },
  {
    key: "agent_strengths_weaknesses",
    label: "⚖ Forces / Faiblesses",
    hint: "Agent staff engineer dans Actions & Agents.",
    defaultValue: [
      "Tu es un staff engineer critique et pragmatique.",
      "Évalue les points forts et les points faibles de cette feature telle que décrite :",
      "1. Points forts : ce qui est clair, bien aligné avec le produit et le code.",
      "2. Points faibles : zones floues, sur-ingénierie ou dettes potentielles.",
      "3. Angles morts et hypothèses implicites à valider.",
      "4. Alternatives plus simples ou gains rapides possibles.",
    ].join("\n"),
  },
  {
    key: "agent_audit",
    label: "🔎 Audit spec",
    hint: "Agent tech lead / audit de spec dans Actions & Agents.",
    defaultValue: [
      "Tu es un tech lead qui relit une spécification avant lancement.",
      "Audite la complétude de cette feature :",
      "1. Ambiguïtés ou décisions produit non tranchées.",
      "2. Prérequis techniques ou dépendances manquantes.",
      "3. Critères d'acceptation mesurables (Definition of Done) à ajouter.",
      "4. Verdict : prête à découper ou points bloquants à clarifier d'abord.",
    ].join("\n"),
  },
  {
    key: "agent_tests_impact",
    label: "🧪 Impact & Tests",
    hint: "Agent qualité et stratégie de tests dans Actions & Agents.",
    defaultValue: [
      "Tu es un spécialiste qualité et tests.",
      "Évalue l'impact de cette feature et sa stratégie de vérification :",
      "1. Fonctionnalités existantes risquant une régression.",
      "2. Tests unitaires, d'intégration ou E2E à prévoir (cas nominaux + erreurs).",
      "3. Données ou mocks nécessaires pour tester sereinement.",
    ].join("\n"),
  },
  {
    key: "ai_grounding",
    label: "Grounding IA structurée (fragment)",
    hint: "Directive d'exploration préalable injectée en tête des appels IA structurés (ai.ts).",
    defaultValue:
      "Consulte en priorité .pulsesdeck/code-graph.json (ou `node scripts/code-graph.mjs --query <mot>`) et n'ouvre que les fichiers P1/P2 utiles. Ne modifie aucun fichier.",
  },
  {
    key: "ai_propose_cycles_with_pulses",
    label: "Découpe Cycles — consigne avec pulses (fragment)",
    hint: "Consigne ajoutée à ai_propose_cycles lorsque les pulses détaillées sont demandées.",
    defaultValue: [
      "Une pulse est une unité de travail atomique PULSE (LIGHT 5m, STANDARD 15m, HEAVY 35m), avec un résultat vérifiable.",
      "Prévois en général 2 à 5 cycles et 2 à 6 pulses par cycle.",
    ].join("\n"),
  },
  {
    key: "ai_propose_cycles_no_pulses",
    label: "Découpe Cycles — consigne sans pulses (fragment)",
    hint: "Consigne ajoutée à ai_propose_cycles lorsque les pulses ne sont pas détaillées.",
    defaultValue: "Prévois en général 2 à 5 cycles (sans détailler les pulses).",
  },
  {
    key: "ai_calibrate_friction",
    label: "Calibrator — grille de Friction & Appetite",
    hint: "Rôle et barème F1–F5 de l'agent Calibrator (contexte projet et schéma JSON ajoutés automatiquement).",
    defaultValue: [
      "Tu es **Calibrator**, l'agent de Phase Calibration de la méthode **PULSE**.",
      "Évalue l'Indice de Friction (1 à 5) et l'Appetite (nombre max de Cycles) pour cette Feature :",
      "- 1 (Déterministe ×1.0) : spec figée, pattern déjà en place, risque très faible.",
      "- 2 (Structurée ×1.2) : implémentation standard multi-fichiers bien cadrée.",
      "- 3 (Exploratoire ×1.5) : zone partiellement connue, arbitrages d'architecture ou d'UI.",
      "- 4 (Complexe ×1.9) : fort couplage, dépendances multiples, risques de régression.",
      "- 5 (R&D / Inconnue ×2.5) : prototype, API/infra non maîtrisée, forte incertitude.",
    ].join("\n"),
  },
  {
    key: "ai_meeting_chronicler",
    label: "Chronicler — analyse des rituels PULSE",
    hint: "Variables : {{projectName}}, {{meetingLabel}}, {{meetingPurpose}}, {{markdownDoc}} (schéma JSON ajouté automatiquement).",
    defaultValue: [
      "Tu es **Chronicler**, l'agent de synthèse et d'observabilité PULSE pour le projet **{{projectName}}**.",
      "On prépare le meeting : **{{meetingLabel}}** ({{meetingPurpose}}).",
      "",
      "Voici la documentation préparée :",
      "{{markdownDoc}}",
      "",
      "Produis :",
      "1. Un résumé exécutif court (< 3 phrases, factuel, zéro blabla).",
      "2. 2 à 4 points d'analyse concrets (risques, dérives, goulots).",
      "3. 2 à 4 actions prioritaires à mener.",
    ].join("\n"),
  },
  {
    key: "agent_grounding",
    label: "Grounding Agents d'analyse (fragment)",
    hint: "Directive d'exploration préalable injectée en tête des 6 agents d'analyse (featureAgents.ts).",
    defaultValue:
      "Consulte en priorité .pulsesdeck/code-graph.json (ou `node scripts/code-graph.mjs --query <mot>`) et n'ouvre que les fichiers concernés (P1/P2). Ne modifie aucun fichier.",
  },
  {
    key: "agent_output_format",
    label: "Format de sortie Agents d'analyse (fragment)",
    hint: "Suffixe de formatage imposé en fin de prompt pour les 6 agents d'analyse.",
    defaultValue: "Réponds en français, de façon structurée, concise et actionnable (listes courtes, fichiers exacts si trouvés).",
  },
  {
    key: "session_executor_role",
    label: "Rôle Executor PULSE (fragment)",
    hint: "Variables : {{ticketId}}, {{ticketTitle}}, {{executionMode}}, {{weight}}.",
    defaultValue: [
      "### [1. System Role: Executor]",
      "Tu exécutes le ticket atomique `{{ticketId}}` ({{ticketTitle}}) en mode `{{executionMode}}` (poids `{{weight}}`).",
      "Respecte strictement le périmètre de fichiers autorisés et les critères de sortie ci-dessous.",
    ].join("\n"),
  },
  {
    key: "session_mode_auto",
    label: "Note de mode AUTO (fragment)",
    hint: "Injectée via {{modeNote}} en mode auto. Variable : {{ticketsCsv}}.",
    defaultValue:
      "Mode AUTO : va jusqu'au bout — mets à jour le statut dans {{ticketsCsv}} (running → testing pendant les vérifications → done une fois validé) et crée la Pull Request si tout est vert (sinon passe à failed avec une note d'échec).",
  },
  {
    key: "session_mode_manual",
    label: "Note de mode MANUEL (fragment)",
    hint: "Injectée via {{modeNote}} en mode manuel. Variable : {{ticketsCsv}}.",
    defaultValue:
      "Mode MANUEL : mets à jour le statut dans {{ticketsCsv}} (running → testing avant ton rapport HITL) et attends la validation humaine avant de passer à done ou créer la PR.",
  },
  {
    key: "session_debug_note",
    label: "Note de diagnostic wf-debug (fragment)",
    hint: "Injectée via {{debugNote}} et dans consignes() pour les bugs à cause inconnue.",
    defaultValue: "Cause inconnue : diagnostique sans rien modifier, et termine par la cause racine et le correctif proposé.",
  },
  {
    key: "session_consigne_no_wf",
    label: "Consigne sans workflow (fragment)",
    hint: "Injectée en mode repli pour une pulse/bug sans workflow /wf-*.",
    defaultValue: [
      "Réalise uniquement cette tâche, sans déborder sur les suivantes du plan.",
      "Appuie-toi sur le code existant du dépôt et ses conventions.",
    ].join("\n"),
  },
  {
    key: "session_consigne_hitl",
    label: "Consigne clôture HITL (fragment)",
    hint: "Injectée en mode repli lorsqu'un workflow /wf-* est actif.",
    defaultValue: "La validation humaine finale (HITL) se fait dans PulseDeck après la session : termine par ton rapport HITL, sans attendre de réponse.",
  },
  {
    key: "session_consigne_summary",
    label: "Consigne résumé final (fragment)",
    hint: "Injectée en mode repli lorsqu'aucun workflow /wf-* n'est actif.",
    defaultValue: "Termine par un résumé court : ce qui a été fait, fichiers modifiés, points à vérifier, ce qui reste.",
  },
  {
    key: "session_reply_followup",
    label: "Relance session sans --resume (modèle complet)",
    hint: "Variables : {{ticketId}}, {{ticketTitle}}, {{replyText}}.",
    defaultValue: [
      "Réponse utilisateur sur le ticket {{ticketId}} ({{ticketTitle}}) :",
      "",
      "{{replyText}}",
      "",
      "Applique cette réponse dans le dépôt et mets à jour le bilan du ticket.",
    ].join("\n"),
  },
  {
    key: "ai_pr_review",
    label: "PR GitHub — Review",
    hint: "Variables : <PR_NUMBER> ou {{prNumber}} (contexte PR ajouté automatiquement).",
    defaultValue: [
      "Tu es un reviewer senior exigeant et pragmatique.",
      "Réalise une revue de code approfondie de cette Pull Request :",
      "1. Commence par récupérer le diff complet avec `gh pr diff <PR_NUMBER>` et inspecte les fichiers modifiés si besoin.",
      "2. Identifie les bugs potentiels, régressions, cas limites non gérés et problèmes de concurrence.",
      "3. Signale les problèmes de lisibilité, duplication, typage ou dette technique (avec fichier et ligne précise).",
      "4. Termine par un verdict clair : APPROVE, REQUEST_CHANGES ou COMMENT, avec la liste priorisée des points bloquants vs suggestions.",
      "Ne modifie aucun fichier.",
    ].join("\n"),
  },
  {
    key: "ai_pr_testing",
    label: "PR GitHub — Tests",
    hint: "Variables : <PR_NUMBER> ou {{prNumber}} (contexte PR ajouté automatiquement).",
    defaultValue: [
      "Tu es un ingénieur QA / test automation.",
      "Évalue et vérifie les tests de cette Pull Request :",
      "1. Inspecte le diff via `gh pr diff <PR_NUMBER>` et repère les comportements ajoutés ou modifiés.",
      "2. Exécute les commandes de test / build du projet si disponibles (sans modifier de fichiers) et rapporte les résultats exacts.",
      "3. Liste les scénarios non couverts : cas nominaux, cas limites, erreurs, et propose des tests concrets (fichier + cas à ajouter).",
      "Ne modifie aucun fichier.",
    ].join("\n"),
  },
  {
    key: "ai_pr_security",
    label: "PR GitHub — Sécurité",
    hint: "Variables : <PR_NUMBER> ou {{prNumber}} (contexte PR ajouté automatiquement).",
    defaultValue: [
      "Tu es un auditeur sécurité applicative.",
      "Audite les changements de cette Pull Request (`gh pr diff <PR_NUMBER>`) :",
      "1. Contrôle les entrées utilisateur, commandes shell/IPC, chemins de fichiers, requêtes et permissions.",
      "2. Vérifie l'absence de secrets, tokens, fuites d'informations ou contournements de garde-fous.",
      "3. Classe les constats par sévérité (Critique / Élevée / Moyenne / RAS) avec remédiation concrète.",
      "Ne modifie aucun fichier.",
    ].join("\n"),
  },
  {
    key: "ai_pr_summary",
    label: "PR GitHub — Résumé & Impact",
    hint: "Variables : <PR_NUMBER> ou {{prNumber}} (contexte PR ajouté automatiquement).",
    defaultValue: [
      "Tu es un tech lead qui prépare un merge.",
      "Résume fidèlement cette Pull Request à partir de `gh pr diff <PR_NUMBER>` :",
      "1. Ce que fait concrètement la PR (en 3-5 puces claires, au-delà du titre).",
      "2. Modules, contrats ou APIs impactés et effets de bord possibles.",
      "3. Prérequis ou risques avant merge (migrations, config, conflits, checks CI).",
      "Ne modifie aucun fichier.",
    ].join("\n"),
  },
  {
    key: "ai_pr_fix",
    label: "PR GitHub — Corriger",
    hint: "Variables : <PR_NUMBER> ou {{prNumber}} (contexte PR ajouté automatiquement).",
    defaultValue: [
      "Tu es un développeur senior chargé de finaliser cette Pull Request.",
      "1. Vérifie l'état de la PR (`gh pr view <PR_NUMBER>`, commentaires, checks en échec, conflits éventuels).",
      "2. Place-toi sur la branche de la PR (`gh pr checkout <PR_NUMBER>` si nécessaire et si le working tree est propre).",
      "3. Corrige les problèmes demandés / checks en échec / conflits, puis lance les tests et le build pour valider.",
    ].join("\n"),
  },
  {
    key: "ai_forgejo_audit_pr",
    label: "Forgejo — Audit PR",
    hint: "Variables : {{prNumber}}, {{prTitle}}, {{headRef}}, {{baseRef}}, {{mission}}, {{diff}}.",
    defaultValue: [
      'Tu audites la Pull Request Forgejo #{{prNumber}} : "{{prTitle}}" ({{headRef}} -> {{baseRef}}).',
      "Mission : {{mission}}",
      "Réponds en français structuré (Markdown concis).",
      "Diff :",
      "```diff",
      "{{diff}}",
      "```",
    ].join("\n"),
  },
  {
    key: "ai_forgejo_audit_branches",
    label: "Forgejo — Audit branches",
    hint: "Variables : {{owner}}, {{repoName}}, {{defaultBranch}}, {{branchesList}}, {{gitBranchDetail}}.",
    defaultValue: [
      "Tu audites les branches du dépôt Forgejo {{owner}}/{{repoName}} (branche par défaut : {{defaultBranch}}).",
      "Branches Forgejo :",
      "{{branchesList}}",
      "{{gitBranchDetail}}",
      "\nDonne un plan d'action clair en français : branches à merger, branches à rebaser, branches obsolètes à supprimer.",
    ].join("\n"),
  },
  {
    key: "ai_forgejo_audit_commit",
    label: "Forgejo — Audit commit",
    hint: "Variables : {{shortSha}}, {{message}}, {{author}}, {{patch}}.",
    defaultValue: [
      'Tu audites le commit {{shortSha}} ("{{message}}" par {{author}}).',
      "Vérifie : 1) bugs ou régressions potentiels, 2) secrets/données sensibles, 3) qualité & maintenabilité.",
      "```diff",
      "{{patch}}",
      "```",
    ].join("\n"),
  },
  {
    key: "ai_forgejo_ci_diagnostic",
    label: "Forgejo — Diagnostic CI/CD",
    hint: "Variables : {{ciCmd}}, {{exitCode}}, {{projectName}}, {{output}}.",
    defaultValue: [
      'La commande CI "{{ciCmd}}" a échoué (code {{exitCode}}) sur le projet {{projectName}}.',
      "Analyse l'erreur, identifie la cause racine et propose le correctif exact :",
      "```",
      "{{output}}",
      "```",
    ].join("\n"),
  },
  {
    key: "ai_forgejo_doc_sync",
    label: "Forgejo — Agent Doc Sync",
    hint: "Variables : {{projectName}}, {{diffStat}}.",
    defaultValue: [
      "Tu es l'agent Doc Sync du projet {{projectName}}.",
      "À partir des changements récents ci-dessous, rédige les mises à jour nécessaires pour README.md et docs/ (sections impactées, nouvelles commandes ou comportements).",
      "```",
      "{{diffStat}}",
      "```",
    ].join("\n"),
  },
  {
    key: "ai_forgejo_obsidian_brain",
    label: "Forgejo — Agent Cerveau Obsidian",
    hint: "Variables : {{projectName}}, {{projectPrefix}}, {{recentCommits}}, {{repoStats}}.",
    defaultValue: [
      "Tu es l'agent Cerveau Obsidian du projet {{projectName}} ({{projectPrefix}}).",
      "Produis une note Markdown synthétique et actionnable pour Obsidian (architecture actuelle, décisions récentes, points de vigilance, liens utiles).",
      "Commits récents :",
      "{{recentCommits}}",
      "{{repoStats}}",
    ].join("\n"),
  },
  {
    key: "ai_codemap_analysis",
    label: "Carte du code — Analyse IA",
    hint: "Variable : {{summaryJson}} (résumé JSON du graphe de code).",
    defaultValue: [
      "Tu es un architecte logiciel. Voici le résumé structurel (graphe de code) du projet :",
      "```json",
      "{{summaryJson}}",
      "```",
      "Produis une analyse claire et concise en français (Markdown) pour aider le développeur à comprendre rapidement le projet :",
      "1. Architecture globale & rôle des domaines principaux.",
      "2. Fichiers pivots (hubs) et pourquoi ils sont centraux.",
      "3. Fonctions clefs (connexions, complexité, sensibilité) et flux principaux.",
      "4. Points d'attention lors des modifications.",
    ].join("\n"),
  },
];

const BY_KEY = new Map(PROMPT_TRIGGERS.map((t) => [t.key, t]));

/** Valeur par défaut intégrée d'un déclencheur. */
export function defaultPromptFor(key: PromptTrigger): string {
  return BY_KEY.get(key)?.defaultValue ?? "";
}

/** Surcharge brute (projet puis globale) si non vide, sinon undefined. */
export function overridePromptFor(key: PromptTrigger, project?: Project | null, settings?: Settings | null): string | undefined {
  return project?.prompts?.[key]?.trim() || settings?.prompts?.[key]?.trim() || undefined;
}

/** Modèle brut effectif (surcharge projet, puis globale, sinon valeur par défaut intégrée). */
export function rawPromptFor(key: PromptTrigger, project?: Project | null, settings?: Settings | null): string {
  return overridePromptFor(key, project, settings) ?? defaultPromptFor(key);
}

/**
 * Résout le prompt effectif pour un déclencheur :
 * 1. Surcharge projet (si non vide)
 * 2. Réglage global (si non vide)
 * 3. Valeur par défaut intégrée
 * Puis interpole les variables `{{clé}}`.
 */
export function resolvePrompt(
  key: PromptTrigger,
  project?: Project | null,
  settings?: Settings | null,
  vars?: Record<string, string | number>,
): string {
  const raw = rawPromptFor(key, project, settings);
  if (!vars) return raw;
  return raw.replace(/\{\{(\w+)\}\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{{${k}}}`));
}

/** Nettoie une map de prompts en retirant les entrées vides (retourne undefined si tout est vide). */
export function cleanPromptTemplates(raw: unknown): PromptTemplates | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const out: PromptTemplates = {};
  for (const t of PROMPT_TRIGGERS) {
    const v = (raw as Record<string, unknown>)[t.key];
    if (typeof v === "string" && v.trim()) out[t.key] = v.trim();
  }
  return Object.keys(out).length ? out : undefined;
}

/** Estime le nombre de tokens d'un texte (~4 caractères par token). */
export function estimateTokens(text: string): number {
  return text.length === 0 ? 0 : Math.ceil(text.length / 4);
}

function extractVariableNames(text: string): Set<string> {
  const names = new Set<string>();
  for (const match of text.matchAll(/\{\{(\w+)\}\}/g)) {
    names.add(match[1]);
  }
  return names;
}

/**
 * Compare les variables `{{clé}}` entre deux textes et retourne les variables
 * disparues (`missing`) et apparues (`added`) dans l'ordre de première apparition.
 */
export function diffVariables(before: string, after: string): { missing: string[]; added: string[] } {
  const beforeVars = extractVariableNames(before);
  const afterVars = extractVariableNames(after);
  return {
    missing: [...beforeVars].filter((name) => !afterVars.has(name)),
    added: [...afterVars].filter((name) => !beforeVars.has(name)),
  };
}

export type PromptProposalValidation =
  | { ok: true; tokens: number }
  | { ok: false; reason: string };

/**
 * Valide une proposition de prompt générée par l'IA :
 * - refuse une proposition vide,
 * - refuse toute perte ou invention de variable `{{clé}}`,
 * - refuse tout dépassement de `limit` si une limite positive est définie.
 */
export function validatePromptProposal(
  original: string,
  proposal: string,
  limit?: number,
): PromptProposalValidation {
  const trimmed = proposal.trim();
  if (!trimmed) {
    return { ok: false, reason: "La proposition de l'IA est vide." };
  }

  const { missing, added } = diffVariables(original, trimmed);
  if (missing.length > 0 || added.length > 0) {
    const parts: string[] = [];
    if (missing.length > 0) {
      parts.push(`manquantes (${missing.map((v) => `{{${v}}}`).join(", ")})`);
    }
    if (added.length > 0) {
      parts.push(`inventées (${added.map((v) => `{{${v}}}`).join(", ")})`);
    }
    return { ok: false, reason: `Variables modifiées dans la proposition : ${parts.join(", ")}.` };
  }

  const tokens = estimateTokens(trimmed);
  if (limit !== undefined && limit > 0 && tokens > limit) {
    return {
      ok: false,
      reason: `La proposition (${tokens} tokens est.) dépasse la limite de ${limit} tokens.`,
    };
  }

  return { ok: true, tokens };
}

/**
 * Nettoie une map de limites de tokens par déclencheur : ne conserve que les
 * clés connues avec un entier strictement positif (retourne undefined si vide).
 */
export function cleanPromptLimits(raw: unknown): PromptLimits | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const record = raw as Record<string, unknown>;
  const out: PromptLimits = {};
  for (const t of PROMPT_TRIGGERS) {
    if (!Object.prototype.hasOwnProperty.call(raw, t.key)) continue;
    const v = record[t.key];
    if (typeof v === "number" && Number.isInteger(v) && v > 0) {
      out[t.key] = v;
    }
  }
  return Object.keys(out).length ? out : undefined;
}
