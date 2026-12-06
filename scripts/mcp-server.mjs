#!/usr/bin/env node
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";

const RUNTIME_FILE = path.join(os.homedir(), ".pulsedeck-runtime.json");

const TOOLS = [
  {
    name: "list_projects",
    description: "Liste les projets configurés dans PulseDeck et indique le projet actif.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "list_tickets",
    description: "Liste les tickets d'un projet PulseDeck (par défaut le projet actif), avec filtres optionnels.",
    inputSchema: {
      type: "object",
      properties: {
        project: { type: "string", description: "Slug, nom ou préfixe du projet (optionnel, défaut: projet actif)." },
        type: { type: "string", enum: ["feature", "cycle", "pulse", "bug"], description: "Filtrer par type de ticket." },
        status: { type: "string", enum: ["todo", "running", "testing", "done", "failed"], description: "Filtrer par statut." },
        parent: { type: ["string", "null"], description: "Filtrer par ID parent (null ou '' pour les tickets racine)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_ticket",
    description: "Récupère le détail complet d'un ticket PulseDeck (description, liens, enfants).",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Identifiant du ticket (ex: PD-12)." },
        project: { type: "string", description: "Slug du projet (optionnel)." },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "create_ticket",
    description: "Crée un nouveau ticket (feature, cycle, pulse ou bug) dans PulseDeck.",
    inputSchema: {
      type: "object",
      properties: {
        project: { type: "string", description: "Slug du projet (optionnel, défaut: projet actif)." },
        type: { type: "string", enum: ["feature", "cycle", "pulse", "bug"], description: "Type de ticket." },
        title: { type: "string", description: "Titre du ticket." },
        description: { type: "string", description: "Description / critères d'acceptation (Markdown)." },
        parent: { type: ["string", "null"], description: "ID du ticket parent (ex: feature pour un cycle, cycle pour une pulse)." },
        status: { type: "string", enum: ["todo", "running", "testing", "done", "failed"], description: "Statut initial (défaut: todo)." },
        order: { type: "number", description: "Ordre d'affichage/exécution." },
        cause: { type: "string", enum: ["known", "unknown"], description: "Pour type='bug' uniquement : cause connue ou inconnue." },
        workflow: { type: "string", description: "Workflow forcé pour ce ticket (ex: wf-pulse)." },
        links: {
          type: "object",
          description: "Liens vers d'autres tickets : { blocks?: string[], depends_on?: string[], related?: string[], duplicate?: string[] }.",
          additionalProperties: { type: "array", items: { type: "string" } },
        },
      },
      required: ["type", "title"],
      additionalProperties: false,
    },
  },
  {
    name: "update_ticket",
    description: "Met à jour un ticket existant dans PulseDeck.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Identifiant du ticket à modifier." },
        project: { type: "string", description: "Slug du projet (optionnel)." },
        title: { type: "string", description: "Nouveau titre." },
        description: { type: "string", description: "Nouvelle description (Markdown)." },
        status: { type: "string", enum: ["todo", "running", "testing", "done", "failed"], description: "Nouveau statut." },
        parent: { type: ["string", "null"], description: "Nouvel ID parent (null pour détacher)." },
        order: { type: "number", description: "Nouvel ordre." },
        cause: { type: ["string", "null"], enum: ["known", "unknown", null], description: "Cause du bug (null pour effacer)." },
        workflow: { type: ["string", "null"], description: "Workflow forcé (null ou '' pour effacer)." },
        links: {
          type: "object",
          description: "Remplace les liens du ticket : { blocks?: string[], depends_on?: string[], related?: string[], duplicate?: string[] }.",
          additionalProperties: { type: "array", items: { type: "string" } },
        },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "delete_ticket",
    description: "Supprime un ticket PulseDeck (déplace son fichier Markdown vers la corbeille / met à jour le CSV).",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Identifiant du ticket à supprimer." },
        project: { type: "string", description: "Slug du projet (optionnel)." },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "forgejo_list_project_repos",
    description: "Liste les dépôts Forgejo attribués à un projet PulseDeck et l'URL de l'instance.",
    inputSchema: {
      type: "object",
      properties: {
        project: { type: "string", description: "Slug, nom ou préfixe du projet (optionnel, défaut: projet actif)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "forgejo_publish",
    description:
      "Publie des fichiers (création/mise à jour/suppression), commite, pousse et ouvre optionnellement une PR sur n'importe quel dépôt Forgejo attribué au projet, sans toucher au dossier local courant ni manipuler de token.",
    inputSchema: {
      type: "object",
      properties: {
        project: { type: "string", description: "Slug du projet (optionnel, défaut: projet actif)." },
        targetRepo: { type: "string", description: "Dépôt cible au format owner/repo (ex: baptiste/PulsesDeck-Documentation)." },
        branch: { type: "string", description: "Branche cible (optionnel, défaut: branche par défaut du dépôt)." },
        commitMessage: { type: "string", description: "Message de commit." },
        files: {
          type: "array",
          description: "Fichiers à créer ou mettre à jour dans le dépôt cible.",
          items: {
            type: "object",
            properties: {
              path: { type: "string", description: "Chemin relatif dans le dépôt (ex: docs/api.md)." },
              content: { type: "string", description: "Contenu UTF-8 complet du fichier." },
            },
            required: ["path", "content"],
            additionalProperties: false,
          },
        },
        deletePaths: {
          type: "array",
          description: "Chemins relatifs à supprimer dans le dépôt cible (optionnel).",
          items: { type: "string" },
        },
        prTitle: { type: "string", description: "Si fourni (et branch != default_branch), ouvre une Pull Request avec ce titre." },
        prBody: { type: "string", description: "Description de la Pull Request (optionnel)." },
      },
      required: ["targetRepo", "commitMessage", "files"],
      additionalProperties: false,
    },
  },
];

function readRuntimePort() {
  if (!fs.existsSync(RUNTIME_FILE)) {
    throw new Error("PulseDeck ne semble pas lancé (~/.pulsedeck-runtime.json introuvable). Lance l'application PulseDeck d'abord.");
  }
  const raw = fs.readFileSync(RUNTIME_FILE, "utf8");
  const data = JSON.parse(raw);
  if (!data?.port) {
    throw new Error("Port PulseDeck invalide dans ~/.pulsedeck-runtime.json.");
  }
  return Number(data.port);
}

function callPulseDeck(method, params) {
  return new Promise((resolve, reject) => {
    let port;
    try {
      port = readRuntimePort();
    } catch (e) {
      reject(e);
      return;
    }

    const payload = Buffer.from(JSON.stringify({ method, params: params ?? {} }), "utf8");
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: "/mcp/rpc",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": payload.length,
        },
        timeout: 12000,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          try {
            const parsed = JSON.parse(text);
            if (!parsed.ok) {
              reject(new Error(parsed.error || `Erreur HTTP ${res.statusCode}`));
            } else {
              resolve(parsed.result);
            }
          } catch {
            reject(new Error(`Réponse invalide de PulseDeck (${res.statusCode}): ${text}`));
          }
        });
      },
    );
    req.on("error", (err) => {
      reject(new Error(`Impossible de joindre PulseDeck sur 127.0.0.1:${port} (${err.message}). Vérifie que l'application est ouverte.`));
    });
    req.on("timeout", () => {
      req.destroy(new Error("Délai dépassé lors de la communication avec PulseDeck."));
    });
    req.write(payload);
    req.end();
  });
}

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function sendResult(id, result) {
  send({ jsonrpc: "2.0", id, result });
}

function sendError(id, code, message) {
  send({ jsonrpc: "2.0", id, error: { code, message } });
}

async function handleMessage(msg) {
  const { id, method, params } = msg;
  const isNotification = id === undefined || id === null;

  try {
    if (method === "initialize") {
      const clientProto = typeof params?.protocolVersion === "string" ? params.protocolVersion : "2024-11-05";
      return sendResult(id, {
        protocolVersion: clientProto,
        capabilities: { tools: {} },
        serverInfo: { name: "pulsedeck", version: "0.1.0" },
      });
    }

    if (method === "notifications/initialized" || method === "notifications/cancelled") {
      return;
    }

    if (method === "ping") {
      if (!isNotification) sendResult(id, {});
      return;
    }

    if (method === "tools/list") {
      return sendResult(id, { tools: TOOLS });
    }

    if (method === "tools/call") {
      const name = params?.name;
      const args = params?.arguments ?? {};
      if (!TOOLS.some((t) => t.name === name)) {
        return sendResult(id, {
          content: [{ type: "text", text: `Outil inconnu: ${String(name)}` }],
          isError: true,
        });
      }
      try {
        const result = await callPulseDeck(name, args);
        return sendResult(id, {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        });
      } catch (e) {
        return sendResult(id, {
          content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }],
          isError: true,
        });
      }
    }

    if (!isNotification) {
      sendError(id, -32601, `Méthode non supportée: ${String(method)}`);
    }
  } catch (e) {
    if (!isNotification) {
      sendError(id, -32603, e instanceof Error ? e.message : String(e));
    }
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const msg = JSON.parse(trimmed);
    void handleMessage(msg);
  } catch (e) {
    sendError(null, -32700, `JSON invalide: ${e instanceof Error ? e.message : String(e)}`);
  }
});
