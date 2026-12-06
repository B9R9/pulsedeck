# Spécification Produit & Technique : Rituels PULSE & Couche Cognitive (Agents, Skills, Prompts)
**Projet :** PulseDeck  
**Module :** `pulse-rituals` & `cognitive-registry`

---

## 1. Objectif Produit
Intégrer nativement les **5 rituels de communication PULSE** et la gestion de la **couche cognitive (Agents, Skills, Contrats de Prompts)** dans **PulseDeck**.

Le système garantit une boucle d'amélioration continue : les rituels *Phase Calibration* et *Pulse Shaping* injectent les bons *Skills* et contrats avant l'exécution, tandis que *Gate Review* et *Drift Audit* capitalisent les apprentissages pour renforcer les futurs Cycles.

---

## 2. Modèle de Données : Skills, Contrats & Rituels

```sql
-- 1. Registre des Skills réutilisables du projet
CREATE TABLE project_skills (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  slug TEXT NOT NULL, -- ex: 'supabase-migrations', 'quasar-components'
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  instructions_md TEXT NOT NULL, -- Règles procédurales injectées dans le prompt
  allowed_file_patterns TEXT[] NOT NULL DEFAULT '{}',
  verification_command TEXT NULL,
  maturity TEXT NOT NULL DEFAULT 'DRAFT' CHECK (maturity IN ('DRAFT', 'VERIFIED', 'DEPRECATED')),
  usage_count INTEGER NOT NULL DEFAULT 0,
  avg_retry_rate NUMERIC(4,2) NOT NULL DEFAULT 0.0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(project_id, slug)
);

-- 2. Contrats de Prompt structurés par Pulse
ALTER TABLE pulses
  ADD COLUMN prompt_contract JSONB NOT NULL DEFAULT '{
    "context_files": [],
    "objective": "",
    "constraints": [],
    "done_criteria": ""
  }'::jsonb;

-- 3. Table unifiée des 5 Rituels PULSE
CREATE TYPE pulse_ritual_type AS ENUM (
  'PHASE_CALIBRATION',
  'PULSE_SHAPING',
  'PULSE_DIGEST',
  'GATE_REVIEW',
  'DRIFT_AUDIT'
);

CREATE TYPE pulse_ritual_status AS ENUM (
  'PENDING',
  'DRAFT_GENERATED',
  'VALIDATED',
  'SKIPPED'
);

CREATE TABLE pulse_rituals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  feature_id UUID NOT NULL REFERENCES features(id) ON DELETE CASCADE,
  cycle_id UUID NULL REFERENCES cycles(id) ON DELETE CASCADE,
  type pulse_ritual_type NOT NULL,
  status pulse_ritual_status NOT NULL DEFAULT 'PENDING',
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  decision TEXT NULL, -- 'GO', 'PATCH', 'RECALIBRATE'
  validated_by UUID NULL REFERENCES users(id),
  validated_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

---

## 3. Orchestration des 4 Agents Système PULSE

| Agent Système | Rôle dans PULSE | Entrées | Sorties / Actions |
| :--- | :--- | :--- | :--- |
| **Calibrator** | Anime la *Phase Calibration* et assiste le *Pulse Shaping*. | Intention Feature, arborescence repo, catalogue `project_skills`. | Propose `friction_score`, découpage en Cycles, sélection des `skill_ids` et contrats initiaux des Pulses. |
| **Executor** | Exécute chaque Pulse atomique. | `prompt_contract` + `instructions_md` des Skills liés (uniquement). | Génère le code/artefact dans le périmètre `allowed_file_patterns`. |
| **Sentinel** | Vérifie les livrables et protège le *Circuit Breaker*. | Output de l'Executor + `verification_command` + `retry_budget`. | Valide le Pulse (`PASSED`), déclenche un retry ciblé avec trace d'erreur, ou active le *Circuit Breaker*. |
| **Chronicler** | Génère la communication asynchrone et les bilans. | Logs d'exécution, métriques de Span, retries et diffs. | Génère `PULSE_DIGEST`, pré-remplit `GATE_REVIEW` et produit les propositions du `DRIFT_AUDIT`. |

---

## 4. Workflow Détaillé des 5 Rituels dans PulseDeck

### 4.1 Phase Calibration (Initialisation de Feature)
* **Déclencheur :** Création d'une Feature.
* **Comportement :** L'agent **Calibrator** évalue l'Indice de Friction (`1–5`), fixe l'*Appetite* (nombre max de Cycles) et associe les `project_skills` recommandés. La validation humaine crée les Cycles dans le Séquenceur.

### 4.2 Pulse Shaping (Verrouillage avant Cycle)
* **Déclencheur :** Passage d'un Cycle en `SHAPING`.
* **Règle Contract-First :** Un Cycle ne peut pas démarrer (`IN_FLOW`) tant que chaque Pulse n'a pas son `prompt_contract` complet (`context_files`, `done_criteria`) et ses `skill_ids` validés (sauf *Fast-Track* autorisé pour Friction 1).

### 4.3 Pulse Digest (Observabilité Asynchrone)
* **Déclencheur :** Ouverture de session, Cron quotidien ou alerte *Circuit Breaker*.
* **Comportement :** **Chronicler** produit un rapport concis (< 90s de lecture) affichant la météo du flux, le *Loop Drift* et les seules décisions humaines bloquantes.

### 4.4 Gate Review (Point de Contrôle de Fin de Cycle)
* **Déclencheur :** Tous les Pulses du Cycle sont `PASSED` (statut `GATE_READY`).
* **Décisions explicites :**
  * **`GO` :** Débloque automatiquement le Cycle $C_{n+1}$.
  * **`PATCH` :** Injecte 1 à 2 Pulses correctifs ciblés avant de refermer la Gate.
  * **`RECALIBRATE` :** Met à jour la Friction de la Feature, recalcule le *Projected Span* global et renvoie en *Calibration*.

### 4.5 Drift Audit (Boucle d'Apprentissage & Mise à jour des Skills)
* **Déclencheur :** Approbation de la dernière Gate d'une Feature (ou déclenchement critique du *Circuit Breaker*).
* **Comportement :**
  1. **Chronicler** identifie les Pulses ayant consommé le plus de retries et extrait la cause racine.
  2. Il génère des **diffs de mise à jour sur `project_skills`** (ajout d'une règle, d'un exemple ou d'une commande de vérification) et sur les templates de prompts.
  3. En un clic sur **"Capitaliser dans les Skills"**, PulseDeck met à jour `instructions_md` et incrémente la maturité du Skill vers `VERIFIED`.