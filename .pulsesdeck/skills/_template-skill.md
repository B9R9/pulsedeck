# Skill : [Nom du Skill — ex: Quasar & Vue 3 Composition API]
- **Version :** `v1`
- **Catégorie :** `frontend_ui`

## Instructions procédurales
1. Utiliser `<script setup lang="ts">` avec typage explicite des props et emits.
2. Isoler la logique de calcul dans un composable `src/composables/use*.ts`.
3. Privilégier les composants Quasar natifs (`q-card`, `q-linear-progress`, `q-badge`) avant de créer du CSS custom.

## Garde-fous (Appris des Drift Audits)
- *[Ajouter ici chaque règle issue d'un retry ou d'une erreur récurrente]*
- Ne jamais muter directement les props dans les composants enfants.
