# Piloter PulseDeck via MCP (Model Context Protocol)

PulseDeck embarque un serveur **MCP stdio** qui permet à un assistant IA (Claude Code, Antigravity, Cursor, Claude Desktop…) de lire et gérer les tickets directement dans l’application ouverte, avec synchronisation temps réel sur l’interface, le fichier `tickets.csv` et le vault Obsidian.

---

## Prérequis

1. **Node.js 20+** installé (`node --version`).
2. **PulseDeck lancé** (`npm run app` ou `PulseDeck.app`).
   Au démarrage, l’application ouvre un bridge local sur `127.0.0.1` et écrit le port actif dans `~/.pulsedeck-runtime.json`.

> Aucune dépendance npm supplémentaire ni clé API n’est nécessaire pour le serveur MCP.

---

## Configuration dans ton client MCP

Ajoute cette entrée dans la configuration MCP de ton outil (en adaptant le chemin vers `scripts/mcp-server.mjs`) :

```json
{
  "mcpServers": {
    "pulsedeck": {
      "command": "node",
      "args": ["/chemin/vers/pulsesdeck/scripts/mcp-server.mjs"]
    }
  }
}
```

### Exemples selon l’outil

- **Claude Code** :
  ```bash
  claude mcp add pulsedeck -- node /chemin/vers/pulsesdeck/scripts/mcp-server.mjs
  ```
- **Cursor / Antigravity / Claude Desktop** : coller le bloc JSON ci-dessus dans le fichier de configuration MCP (`mcpServers`).

Redémarre ensuite ton client MCP (ou recharge les serveurs MCP), puis vérifie que PulseDeck est bien ouvert.

---

## Outils disponibles

### 1. `list_projects`
Liste tous les projets configurés dans PulseDeck et indique lequel est actuellement actif.
- **Paramètres** : aucun.

### 2. `list_tickets`
Liste les tickets d’un projet (par défaut le projet actif), triés par `order`.
- **Paramètres (tous optionnels)** :
  - `project` (`string`) : slug, nom ou préfixe du projet.
  - `type` (`"feature" | "cycle" | "pulse" | "bug"`) : filtrer par type.
  - `status` (`"todo" | "running" | "testing" | "done" | "failed"`) : filtrer par statut.
  - `parent` (`string | null`) : filtrer par ID du parent (`null` ou `""` pour les tickets racine).

### 3. `get_ticket`
Retourne le détail complet d’un ticket (description Markdown, liens, statut, liste des IDs enfants).
- **Paramètres** :
  - `id` (`string`, requis) : identifiant du ticket (ex. `PD-12`).
  - `project` (`string`, optionnel) : slug du projet.

### 4. `create_ticket`
Crée un nouveau ticket et met à jour l’interface, le CSV et les statuts parents.
- **Paramètres** :
  - `type` (`"feature" | "cycle" | "pulse" | "bug"`, requis).
  - `title` (`string`, requis).
  - `project` (`string`, optionnel, défaut : projet actif).
  - `description` (`string`, optionnel) : description / critères d’acceptation en Markdown.
  - `parent` (`string | null`, optionnel) : ID du parent (`feature` pour un `cycle`, `cycle` pour une `pulse`).
  - `status` (`"todo" | "running" | "testing" | "done" | "failed"`, optionnel, défaut : `"todo"`).
  - `order` (`number`, optionnel).
  - `cause` (`"known" | "unknown"`, optionnel, pour `type: "bug"`).
  - `workflow` (`string`, optionnel) : workflow forcé (ex. `"wf-pulse"`).
  - `links` (`object`, optionnel) : `{ blocks?: string[], depends_on?: string[], related?: string[], duplicate?: string[] }`.

### 5. `update_ticket`
Met à jour un ticket existant et recalcule les statuts parents si besoin.
- **Paramètres** :
  - `id` (`string`, requis).
  - `project` (`string`, optionnel).
  - `title`, `description`, `status`, `parent`, `order`, `cause`, `workflow`, `links` (tous optionnels).

### 6. `delete_ticket`
Supprime un ticket (déplace sa note Markdown vers la corbeille et met à jour `tickets.csv`).
- **Paramètres** :
  - `id` (`string`, requis).
  - `project` (`string`, optionnel).

---

## Exemples de prompts à utiliser

- *« Liste les tickets `todo` du projet actif dans PulseDeck. »*
- *« Crée une feature "Système de notifications" puis découpe-la en 2 cycles et 4 pulses dans PulseDeck. »*
- *« Passe le ticket `PD-14` en `done` et ajoute un lien `depends_on` sur `PD-15` vers `PD-14`. »*
- *« Montre-moi le détail du ticket `PD-8` et de ses sous-tâches. »*

---

## Dépannage rapide

- **`~/.pulsedeck-runtime.json introuvable` ou `Impossible de joindre PulseDeck`** : l’application PulseDeck n’est pas lancée. Ouvre PulseDeck puis réessaie.
- **Port obsolète après un crash** : relance simplement PulseDeck, le fichier `~/.pulsedeck-runtime.json` est réécrit automatiquement au démarrage.
