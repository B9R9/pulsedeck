import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { api } from "./api";
import type { BugCause, LinkType, Project, Settings, Status, Ticket, TicketType } from "./types";
import { LINK_TYPES } from "./types";
import {
  childrenOf,
  deleteTicket,
  loadProjects,
  loadTickets,
  newTicket,
  rollupStatuses,
  saveTicket,
} from "./vault";

export interface McpRequestEvent {
  id: string;
  method: string | null;
  params: Record<string, unknown>;
}

export interface McpBridgeContext {
  getProjects: () => Project[];
  getActiveSlug: () => string | null;
  getSettings?: () => Settings;
  onTicketsChanged: (slug: string, tickets: Ticket[]) => void;
}

const VALID_TYPES = new Set<TicketType>(["flow", "feature", "cycle", "pulse", "bug"]);
const VALID_STATUSES = new Set<Status>(["todo", "running", "testing", "done", "failed"]);
const VALID_CAUSES = new Set<BugCause>(["known", "unknown"]);
const VALID_LINKS = new Set<string>(LINK_TYPES);

function resolveProject(projects: Project[], activeSlug: string | null, raw?: unknown): Project {
  const key = typeof raw === "string" && raw.trim() ? raw.trim() : activeSlug;
  if (!key) throw new Error("Aucun projet actif et aucun paramètre 'project' fourni.");
  const found =
    projects.find((p) => p.slug === key) ??
    projects.find((p) => p.name.toLowerCase() === key.toLowerCase() || p.prefix.toLowerCase() === key.toLowerCase());
  if (!found) throw new Error(`Projet introuvable: ${key}`);
  return found;
}

function sanitizeLinks(raw: unknown): Partial<Record<LinkType, string[]>> {
  if (!raw || typeof raw !== "object") return {};
  const out: Partial<Record<LinkType, string[]>> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!VALID_LINKS.has(k) || !Array.isArray(v)) continue;
    out[k as LinkType] = v.map(String).map((s) => s.trim()).filter(Boolean);
  }
  return out;
}

function formatTicket(t: Ticket, all?: Ticket[]) {
  return {
    id: t.id,
    project: t.project,
    type: t.type,
    title: t.title,
    status: t.status,
    parent: t.parent,
    order: t.order,
    links: t.links,
    ...(t.cause ? { cause: t.cause } : {}),
    ...(t.workflow ? { workflow: t.workflow } : {}),
    created: t.created,
    description: t.body,
    ...(all ? { children: childrenOf(all, t.id).map((c) => c.id) } : {}),
  };
}

async function findTicket(
  projects: Project[],
  activeSlug: string | null,
  id: string,
  projectParam?: unknown,
): Promise<{ project: Project; all: Ticket[]; ticket: Ticket }> {
  if (typeof projectParam === "string" && projectParam.trim()) {
    const project = resolveProject(projects, activeSlug, projectParam);
    const all = await loadTickets(project.slug);
    const ticket = all.find((t) => t.id === id);
    if (!ticket) throw new Error(`Ticket ${id} introuvable dans le projet ${project.slug}.`);
    return { project, all, ticket };
  }
  // Cherche d'abord dans le projet actif, puis dans les autres projets.
  const ordered = activeSlug
    ? [...projects.filter((p) => p.slug === activeSlug), ...projects.filter((p) => p.slug !== activeSlug)]
    : projects;
  for (const project of ordered) {
    const all = await loadTickets(project.slug);
    const ticket = all.find((t) => t.id === id);
    if (ticket) return { project, all, ticket };
  }
  throw new Error(`Ticket ${id} introuvable.`);
}

export async function handleMcpRpc(
  method: string | null,
  params: Record<string, unknown>,
  ctx: McpBridgeContext,
): Promise<unknown> {
  const projects = ctx.getProjects().length ? ctx.getProjects() : await loadProjects();
  const activeSlug = ctx.getActiveSlug();

  switch (method) {
    case "list_projects": {
      return {
        activeProject: activeSlug,
        projects: projects.map((p) => ({
          slug: p.slug,
          name: p.name,
          prefix: p.prefix,
          repo: p.repo,
          mode: p.mode,
          workflow: p.workflow,
          active: p.slug === activeSlug,
        })),
      };
    }

    case "list_tickets": {
      const project = resolveProject(projects, activeSlug, params.project);
      let all = await loadTickets(project.slug);
      if (typeof params.type === "string" && params.type) {
        if (!VALID_TYPES.has(params.type as TicketType)) throw new Error(`Type invalide: ${params.type}`);
        all = all.filter((t) => t.type === params.type);
      }
      if (typeof params.status === "string" && params.status) {
        if (!VALID_STATUSES.has(params.status as Status)) throw new Error(`Statut invalide: ${params.status}`);
        all = all.filter((t) => t.status === params.status);
      }
      if (params.parent !== undefined) {
        const wantParent = params.parent === null || params.parent === "" ? null : String(params.parent);
        all = all.filter((t) => (t.parent ?? null) === wantParent);
      }
      all.sort((a, b) => a.order - b.order);
      return {
        project: project.slug,
        count: all.length,
        tickets: all.map((t) => formatTicket(t)),
      };
    }

    case "get_ticket": {
      const id = String(params.id ?? "").trim();
      if (!id) throw new Error("Paramètre 'id' requis.");
      const { all, ticket } = await findTicket(projects, activeSlug, id, params.project);
      return formatTicket(ticket, all);
    }

    case "create_ticket": {
      const project = resolveProject(projects, activeSlug, params.project);
      const type = String(params.type ?? "") as TicketType;
      if (!VALID_TYPES.has(type)) throw new Error(`Type invalide '${params.type}'. Attendu: feature | cycle | pulse | bug.`);
      const title = String(params.title ?? "").trim();
      if (!title) throw new Error("Paramètre 'title' requis.");

      const all = await loadTickets(project.slug);
      const body = typeof params.description === "string" ? params.description : typeof params.body === "string" ? params.body : "";
      const parent = params.parent === undefined || params.parent === null || params.parent === "" ? null : String(params.parent).trim();
      if (parent && !all.some((t) => t.id === parent)) {
        throw new Error(`Ticket parent introuvable: ${parent}`);
      }

      const ticket = newTicket(project, all, type, { title, body, parent });
      if (params.status !== undefined) {
        const st = String(params.status) as Status;
        if (!VALID_STATUSES.has(st)) throw new Error(`Statut invalide: ${st}`);
        ticket.status = st;
      }
      if (typeof params.order === "number" && Number.isFinite(params.order)) {
        ticket.order = params.order;
      }
      if (params.cause !== undefined && type === "bug") {
        const cause = String(params.cause) as BugCause;
        if (!VALID_CAUSES.has(cause)) throw new Error(`Cause invalide: ${cause}`);
        ticket.cause = cause;
      }
      if (typeof params.workflow === "string" && params.workflow.trim()) {
        ticket.workflow = params.workflow.trim();
      }
      if (params.links !== undefined) {
        ticket.links = sanitizeLinks(params.links);
      }

      await saveTicket(ticket);
      const next = [...all, ticket];
      for (const rolled of rollupStatuses(next)) await saveTicket(rolled);
      ctx.onTicketsChanged(project.slug, next);
      return formatTicket(ticket, next);
    }

    case "update_ticket": {
      const id = String(params.id ?? "").trim();
      if (!id) throw new Error("Paramètre 'id' requis.");
      const { project, all, ticket } = await findTicket(projects, activeSlug, id, params.project);

      if (params.title !== undefined) {
        const title = String(params.title).trim();
        if (!title) throw new Error("Le titre ne peut pas être vide.");
        ticket.title = title;
      }
      if (params.description !== undefined) ticket.body = String(params.description);
      else if (params.body !== undefined) ticket.body = String(params.body);

      if (params.status !== undefined) {
        const st = String(params.status) as Status;
        if (!VALID_STATUSES.has(st)) throw new Error(`Statut invalide: ${st}`);
        ticket.status = st;
      }
      if (params.parent !== undefined) {
        const parent = params.parent === null || params.parent === "" ? null : String(params.parent).trim();
        if (parent === ticket.id) throw new Error("Un ticket ne peut pas être son propre parent.");
        if (parent && !all.some((t) => t.id === parent)) throw new Error(`Ticket parent introuvable: ${parent}`);
        ticket.parent = parent;
      }
      if (typeof params.order === "number" && Number.isFinite(params.order)) {
        ticket.order = params.order;
      }
      if (params.cause !== undefined) {
        if (params.cause === null || params.cause === "") delete ticket.cause;
        else {
          const cause = String(params.cause) as BugCause;
          if (!VALID_CAUSES.has(cause)) throw new Error(`Cause invalide: ${cause}`);
          ticket.cause = cause;
        }
      }
      if (params.workflow !== undefined) {
        const wf = params.workflow === null ? "" : String(params.workflow).trim();
        if (wf) ticket.workflow = wf;
        else delete ticket.workflow;
      }
      if (params.links !== undefined) {
        ticket.links = sanitizeLinks(params.links);
      }

      await saveTicket(ticket);
      for (const rolled of rollupStatuses(all)) await saveTicket(rolled);
      ctx.onTicketsChanged(project.slug, [...all]);
      return formatTicket(ticket, all);
    }

    case "delete_ticket": {
      const id = String(params.id ?? "").trim();
      if (!id) throw new Error("Paramètre 'id' requis.");
      const { project, all, ticket } = await findTicket(projects, activeSlug, id, params.project);
      await deleteTicket(ticket);
      const next = all.filter((t) => t.id !== ticket.id);
      for (const rolled of rollupStatuses(next)) await saveTicket(rolled);
      ctx.onTicketsChanged(project.slug, next);
      return { deleted: ticket.id, project: project.slug };
    }

    case "forgejo_list_project_repos": {
      const project = resolveProject(projects, activeSlug, params.project);
      const settings = ctx.getSettings?.();
      const forgejoUrl = (project.forgejoUrl || settings?.forgejoUrl || "http://localhost:3000").trim().replace(/\/+$/, "");
      return {
        project: project.slug,
        forgejoUrl,
        repos: project.forgejoRepos ?? [],
      };
    }

    case "forgejo_publish": {
      const project = resolveProject(projects, activeSlug, params.project);
      const settings = ctx.getSettings?.();
      const url = (project.forgejoUrl || settings?.forgejoUrl || "http://localhost:3000").trim();
      const token = (project.forgejoToken || settings?.forgejoToken || "").trim();
      if (!token) throw new Error("Token Forgejo manquant dans les réglages PulseDeck.");

      const targetRepo = String(params.targetRepo ?? params.repo ?? "").trim();
      if (!targetRepo) throw new Error("Paramètre 'targetRepo' requis (ex: owner/repo).");
      const allowed = project.forgejoRepos ?? [];
      if (allowed.length > 0 && !allowed.includes(targetRepo)) {
        throw new Error(`Le dépôt « ${targetRepo} » n'est pas attribué au projet ${project.slug} (autorisés : ${allowed.join(", ")}).`);
      }

      const commitMessage = String(params.commitMessage ?? "").trim();
      if (!commitMessage) throw new Error("Paramètre 'commitMessage' requis.");

      const rawFiles = Array.isArray(params.files) ? params.files : [];
      const files = rawFiles.map((f) => {
        const obj = f as Record<string, unknown>;
        return {
          path: String(obj.path ?? ""),
          content: String(obj.content ?? ""),
        };
      });
      const deletePaths = Array.isArray(params.deletePaths) ? params.deletePaths.map(String) : undefined;

      return await api.forgejoPublish({
        url,
        token,
        targetRepo,
        branch: typeof params.branch === "string" ? params.branch : undefined,
        commitMessage,
        files,
        deletePaths,
        prTitle: typeof params.prTitle === "string" ? params.prTitle : undefined,
        prBody: typeof params.prBody === "string" ? params.prBody : undefined,
      });
    }

    default:
      throw new Error(`Méthode MCP inconnue: ${String(method)}`);
  }
}

export function attachMcpBridge(ctx: McpBridgeContext): () => void {
  const unlistenPromise = listen<McpRequestEvent>("mcp-request", async (ev) => {
    const { id, method, params } = ev.payload;
    try {
      const result = await handleMcpRpc(method, params ?? {}, ctx);
      await invoke("mcp_reply", { id, payload: JSON.stringify({ ok: true, result }) });
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      await invoke("mcp_reply", { id, payload: JSON.stringify({ ok: false, error }) });
    }
  });
  return () => {
    unlistenPromise.then((fn) => fn()).catch(() => {});
  };
}
