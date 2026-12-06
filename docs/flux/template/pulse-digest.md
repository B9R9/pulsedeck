## ⚡ Pulse Digest — [Nom de la Feature] | [Date]
**Cycle actif :** `C[X] - [Nom du Cycle]` | **Friction :** `[1-5]/5`
**État du Span :** `[Temps écoulé]` / `[Projected Span]` *(Dérive : `[+0m / +45m]`)*

### 1. Pulses consolidés (24h)
* ✅ **Passés du 1er coup :** `[Pulse A]`, `[Pulse B]`
* 🔄 **Passés après retry :** `[Pulse C]` *(2 retries — cause : typage strict Supabase)*
* ⏳ **En cours :** `[Pulse D]` *(Mode : Autopilot)*

### 2. Alertes de dérive (Loop Drift)
* ⚠️ **[Nom du Pulse ou Nœud]** : `[X]/[Max]` retries consommés.
  * *Diagnostic agent :* [Ex: Conflit de schéma entre la table `cycles` et l'API REST].

### 3. Décision / Action humaine requise
* [ ] **[Action concrète]** *(ex: Valider le contrat JSON du Pulse D ou autoriser +2 retries)*.
* *(Si rien : "Aucune action requise — flux nominal en Autopilot.")*
