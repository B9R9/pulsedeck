import type { Project, PromptTemplates, PromptTrigger, Settings } from "./types";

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
    key: "session_feature",
    label: "Session Feature",
    hint: "Prompt complet injecté pour une feature (/wf-feat). Variables : {{wfPrefix}}, {{projectName}}, {{cwd}}, {{ticketId}}, {{ticketTitle}}, {{ticketsCsv}}, {{taskSection}}, {{childrenSection}}, {{proximitySection}}, {{linksSection}}, {{documentationSection}}.",
    defaultValue: [
      SESSION_HEADER,
      "## Repères techniques PulseDeck",
      "",
      "- **Fichier tickets** : `{{ticketsCsv}}`",
      "- **Colonnes CSV** : `id,type,parent,title,description,status,order,links,cause,workflow,created,updated,pulse_friction,pulse_appetite,pulse_horizon,pulse_review_min,pulse_retry_budget,pulse_cb_tripped,pulse_gate_status,pulse_weight,pulse_mode,pulse_skills,pulse_retries,pulse_duration_s,pulse_contract`",
      "- **Valeurs attendues (cycle)** : `type=cycle`, `parent={{ticketId}}`, `status=todo` (`todo|running|testing|done|failed`), `workflow=wf-cycle`, `links` au format `depends_on:<id>` séparés par `;`, `pulse_retry_budget` (défaut 5), `pulse_review_min` (défaut 20), `pulse_gate_status=PENDING`",
      "- **Skills PULSE** : `.pulsesdeck/skills.json`",
      "- **Graphe de code** : `.pulsesdeck/code-graph.json` (ou `node scripts/code-graph.mjs --around <fichier> --ticket-block`)",
      "",
      "## Consignes PulseDeck",
      "",
      "Renseigne dans chaque cycle une section « ## Périmètre & Proximité » (P1 Direct, P2 Impact, P3 Périphérie, À créer) à partir de `.pulsesdeck/code-graph.json` (ou `node scripts/code-graph.mjs --around <fichier> --ticket-block`).",
      "Ne lance aucun cycle. Termine par « Prochaine étape : lancer le cycle <id du premier cycle sans dépendance> ».",
      "{{modeNote}}",
      "La validation humaine finale (HITL) se fait dans PulseDeck après la session : termine par ton rapport HITL, sans attendre de réponse.",
    ].join("\n"),
  },
  {
    key: "session_cycle_plan",
    label: "Session Cycle (sans pulses)",
    hint: "Prompt complet injecté quand un cycle n'a pas encore de pulses (/wf-cycle). Variables : {{ticketId}}, {{ticketsCsv}}, {{childrenSection}}, {{documentationSection}}…",
    defaultValue: [
      SESSION_HEADER,
      "## Repères techniques PulseDeck",
      "",
      "- **Fichier tickets** : `{{ticketsCsv}}`",
      "- **Colonnes CSV** : `id,type,parent,title,description,status,order,links,cause,workflow,created,updated,pulse_friction,pulse_appetite,pulse_horizon,pulse_review_min,pulse_retry_budget,pulse_cb_tripped,pulse_gate_status,pulse_weight,pulse_mode,pulse_skills,pulse_retries,pulse_duration_s,pulse_contract`",
      "- **Valeurs attendues (pulse)** : `type=pulse`, `parent={{ticketId}}`, `status=todo`, `workflow=wf-pulse`, `links` au format `depends_on:<id>` séparés par `;`, `pulse_weight` (`LIGHT|STANDARD|HEAVY`), `pulse_mode` (`AUTOPILOT|COPILOT`), `pulse_skills` (`slug1;slug2`), `pulse_contract` (JSON)",
      "- **Skills PULSE** : `.pulsesdeck/skills.json`",
      "- **Graphe de code** : `.pulsesdeck/code-graph.json` (ou `node scripts/code-graph.mjs --around <fichier> --ticket-block`)",
      "",
      "## Consignes PulseDeck",
      "",
      "Aucune pulse : renseigne dans chaque pulse créée une section « ## Périmètre & Proximité » (P1 Direct, P2 Impact, P3 Périphérie, À créer) depuis `.pulsesdeck/code-graph.json`.",
      "Arrête-toi après le plan : n'exécute aucune pulse.",
      "Termine par « Prochaine étape : lancer le cycle {{ticketId}} ».",
      "La validation humaine finale (HITL) se fait dans PulseDeck après la session : termine par ton rapport HITL, sans attendre de réponse.",
    ].join("\n"),
  },
  {
    key: "session_cycle_run",
    label: "Session Cycle (avec pulses)",
    hint: "Prompt complet injecté quand un cycle a déjà ses pulses (/wf-cycle). Variable spécifique : {{maxParallel}}.",
    defaultValue: [
      SESSION_HEADER,
      "## Repères techniques PulseDeck",
      "",
      "- **Fichier tickets** : `{{ticketsCsv}}`",
      "- **Colonnes CSV** : `id,type,parent,title,description,status,order,links,cause,workflow,created,updated,pulse_friction,pulse_appetite,pulse_horizon,pulse_review_min,pulse_retry_budget,pulse_cb_tripped,pulse_gate_status,pulse_weight,pulse_mode,pulse_skills,pulse_retries,pulse_duration_s,pulse_contract`",
      "- **Valeurs attendues (pulse)** : `type=pulse`, `parent={{ticketId}}`, `status=todo` (`todo|running|testing|done|failed`), `workflow=wf-pulse`, `links` au format `depends_on:<id>` séparés par `;`, `pulse_weight` (`LIGHT|STANDARD|HEAVY`), `pulse_mode` (`AUTOPILOT|COPILOT`)",
      "- **Skills PULSE** : `.pulsesdeck/skills.json`",
      "- **Graphe de code** : `.pulsesdeck/code-graph.json` (ou `node scripts/code-graph.mjs --around <fichier> --ticket-block`)",
      "",
      "## Consignes PulseDeck",
      "",
      "Limite stricte du projet : {{maxParallel}} pulse(s) maximum en parallèle par vague (coupe toute vague plus grande).",
      "Respecte les « ## Points critiques » du cycle.",
      "{{modeNote}}",
      "La validation humaine finale (HITL) se fait dans PulseDeck après la session : termine par ton rapport HITL, sans attendre de réponse.",
    ].join("\n"),
  },
  {
    key: "session_pulse",
    label: "Session Pulse",
    hint: "Prompt complet injecté au lancement d'une pulse (/wf-pulse).",
    defaultValue: [
      SESSION_HEADER,
      "## Repères techniques PulseDeck",
      "",
      "- **Fichier tickets** : `{{ticketsCsv}}`",
      "- **Graphe de code** : `.pulsesdeck/code-graph.json` (ou `node scripts/code-graph.mjs --around <fichier> --ticket-block`)",
      "",
      "## Consignes PulseDeck",
      "",
      "Lis en priorité les fichiers P1 (à modifier) et P2 (impactés) de « ## Périmètre & Proximité » (ou `node scripts/code-graph.mjs --around <fichier>`) au lieu de scanner tout le dépôt.",
      "{{modeNote}}",
      "La validation humaine finale (HITL) se fait dans PulseDeck après la session : termine par ton rapport HITL, sans attendre de réponse.",
    ].join("\n"),
  },
  {
    key: "session_bug",
    label: "Session Fix / Bug",
    hint: "Prompt complet injecté au lancement d'un ticket bug/fix (/wf-fix ou /wf-debug). Variable spécifique : {{debugNote}}.",
    defaultValue: [
      SESSION_HEADER,
      "## Repères techniques PulseDeck",
      "",
      "- **Fichier tickets** : `{{ticketsCsv}}`",
      "- **Graphe de code** : `.pulsesdeck/code-graph.json` (ou `node scripts/code-graph.mjs --around <fichier> --ticket-block`)",
      "",
      "## Consignes PulseDeck",
      "",
      "Lis en priorité les fichiers P1 (à modifier) et P2 (impactés) de « ## Périmètre & Proximité » (ou `node scripts/code-graph.mjs --around <fichier>`) au lieu de scanner tout le dépôt.",
      "{{debugNote}}",
      "{{modeNote}}",
      "La validation humaine finale (HITL) se fait dans PulseDeck après la session : termine par ton rapport HITL, sans attendre de réponse.",
    ].join("\n"),
  },
  {
    key: "ai_propose_cycles",
    label: "Découpe IA en cycles",
    hint: "Consigne métier ajoutée lors de la découpe automatique d'une feature en cycles.",
    defaultValue:
      "Découpe cette feature selon la méthodologie PULSE en cycles convergents. Un cycle est une ÉTAPE technique cohérente (pas un sprint) dotée d'un budget de retries et d'une Gate de revue. Rédige en français.",
  },
  {
    key: "ai_propose_pulses",
    label: "Découpe IA en pulses",
    hint: "Consigne métier ajoutée lors de la découpe d'un cycle en pulses.",
    defaultValue:
      "Propose les pulses atomiques manquantes, dans l'ordre d'exécution. Chaque pulse doit préciser son poids PULSE (LIGHT 5m / STANDARD 15m / HEAVY 35m), son mode (AUTOPILOT / COPILOT), ses skills pertinents et son contrat de prompt (contextFiles, objective, constraints, doneCriteria). En français.",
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
];

const BY_KEY = new Map(PROMPT_TRIGGERS.map((t) => [t.key, t]));

/** Valeur par défaut intégrée d'un déclencheur. */
export function defaultPromptFor(key: PromptTrigger): string {
  return BY_KEY.get(key)?.defaultValue ?? "";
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
  const raw =
    project?.prompts?.[key]?.trim() ||
    settings?.prompts?.[key]?.trim() ||
    defaultPromptFor(key);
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
