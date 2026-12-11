# Skill : Agents IA & Prompts Structurés (`skill-ai-agents`)
- **Version :** `v1`
- **Catégorie :** `ai_agents`
- **Maturité :** `DRAFT` *(recette `puls-20` sur moteur configuré + modèle local)*

## Instructions procédurales
1. **Schéma JSON strict :** Toujours exiger un objet ou tableau JSON unique et parser via `extractJson` (qui tolère les blocs ```json```) en rejetant toute réponse non structurée.
2. **Contexte borné :** Limiter le contexte injecté aux fichiers du `promptContract` et borner les corps longs (`compactText`).
3. **Isolation du prompt relu :** Encadrer tout prompt soumis à une revue IA par des balises inertes (`<PROMPT_A_RELIRE>...</PROMPT_A_RELIRE>`) avec consigne explicite de ne **pas** exécuter ses instructions.
4. **Validation des variables `{{...}}` :** Avant toute proposition à l'utilisateur, vérifier `diffVariables(original, suggested)` (`missing.length === 0 && added.length === 0`) et rejeter toute variante qui supprime ou invente une variable.
5. **Application explicite & fraîcheur :** Ne jamais écraser un prompt sans clic utilisateur ; comparer la clé et le texte courant avant d'afficher/appliquer une réponse asynchrone pour ignorer les résultats périmés.

## Garde-fous (Appris des Drift Audits & Recette `puls-20`)
- **Dépassement du plafond par les modèles locaux :** Lors de la recette `puls-20` sur `qwen2.5-coder:14b` (Ollama `/v1/chat/completions`), les deux revues ont produit un JSON valide sans perdre de variable `{{...}}`, mais **ont dépassé la cible de tokens demandée** :
  - Prompt de session riche (`session_feature`, 15 variables `{{...}}`, cible `180` tokens) : `200` tokens estimés (`50.7s`) — hors budget.
  - Prompt court (`ai_propose_pulses`, 0 variable, cible `40` tokens) : `51` tokens estimés (`8.8s`) — hors budget.
  - Sur `claude` CLI (`claude -p --output-format json`), les deux cas sont passés sous la cible (`173/180` en `18.1s` et `40/40` en `16.9s`, `missing: []`, `added: []`).
  - **Règle :** Ne jamais supposer qu'une proposition IA respecte la limite demandée ; toujours recalculer `estimateTokens(suggested)` côté client, afficher l'estimation avant/après dans la comparaison et signaler si le plafond reste dépassé.
- **Tolérance JSON & texte parasite :** Les modèles locaux peuvent entourer le JSON de prose ou de fences Markdown ; utiliser `extractJson` et journaliser l'échec via `recordAiEvent` (`aiTelemetry.ts`) sans crasher l'éditeur.
- **Zéro exécution involontaire :** Les prompts `session_*` contiennent des consignes impératives (« Tickets : ... », « Graphe : ... ») ; sans délimiteur explicite, un modèle peut tenter d'exécuter la tâche au lieu de relire le modèle.
