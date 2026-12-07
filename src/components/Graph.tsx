import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { LinkType, SessionRecord, Ticket } from "../lib/types";
import { isLeaf } from "../lib/types";
import { LINK_LABELS, LINK_TYPES, STATUS_LABELS } from "../lib/types";
import { childrenOf, wikilinks } from "../lib/vault";
import { sessionEvents } from "../lib/workflow";

// Vue réseau : la feature au centre, ses cycles en orbite, les pulses autour,
// les liens entre tickets (avec flèches, couleurs et survol), et ce que fait l'agent en direct.

type Kind = "feature" | "cycle" | "pulse" | "external" | "file" | "note" | "agent";

export interface AgentInfo {
  name: string;
  status: string;
  opus: boolean;
  attempts: number;
  note?: string;
}
interface GNode {
  id: string;
  kind: Kind;
  x: number;
  y: number;
  label: string;
  title: string;
  status?: string;
  ticket?: Ticket;
  write?: boolean;
  conflict?: boolean;
  agent?: AgentInfo;
}
interface GEdge {
  id: string;
  fromId: string;
  toId: string;
  a: { x: number; y: number };
  b: { x: number; y: number };
  kind: "tree" | "link" | "file" | "note" | "agent";
  linkType?: LinkType;
  active?: boolean;
  status?: string;
  /** Niveau du flux : flow→feature, feature→cycle, cycle→pulse, pulse→fichier. */
  tier?: "feature" | "cycle" | "pulse" | "file";
  conflict?: boolean;
}

const R_FEAT = 155;
const R_CYCLE = 165;
const R_CYCLE_FLOW = 270;
const R_PULSE = 285;
const R_PULSE_FLOW = 375;
const R_FILE = 340;
const R_NOTE = 410;
const rad = (deg: number) => (deg * Math.PI) / 180;
const polar = (r: number, deg: number) => ({ x: r * Math.cos(rad(deg)), y: r * Math.sin(rad(deg)) });
const trunc = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** Fichiers touchés par une session, d'après ses appels d'outils. */
export function filesTouched(session: SessionRecord | undefined): { path: string; write: boolean }[] {
  const map = new Map<string, boolean>();
  for (const ev of sessionEvents(session)) {
    if (ev.kind !== "use") continue;
    const p = ev.input?.file_path ?? ev.input?.notebook_path ?? ev.input?.path;
    if (typeof p !== "string") continue;
    const write = /Edit|Write/.test(ev.name);
    const prev = map.get(p) ?? false;
    map.delete(p);
    map.set(p, write || prev);
  }
  return [...map.entries()].map(([path, write]) => ({ path, write })).slice(-10);
}

/** Fichiers modifiés par au moins 2 tickets différents : risque de conflit. */
export function fileConflicts(sessions: SessionRecord[]): { path: string; tickets: string[] }[] {
  const by = new Map<string, Set<string>>();
  for (const ses of sessions)
    for (const f of filesTouched(ses)) if (f.write) by.set(f.path, (by.get(f.path) ?? new Set()).add(ses.meta.ticketId));
  return [...by].filter(([, t]) => t.size > 1).map(([path, t]) => ({ path, tickets: [...t] }));
}

function curve(a: { x: number; y: number }, b: { x: number; y: number }, bend = 0.15) {
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const cx = mx * (1 - bend);
  const cy = my * (1 - bend);
  return {
    d: `M${a.x.toFixed(1)},${a.y.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${b.x.toFixed(1)},${b.y.toFixed(1)}`,
    mid: { x: (a.x + 2 * cx + b.x) / 4, y: (a.y + 2 * cy + b.y) / 4 },
  };
}

/** Courbe avec décalage perpendiculaire pour rendre les liens inter-tickets bien visibles. */
function linkCurve(a: { x: number; y: number }, b: { x: number; y: number }, offset = 36) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const cx = (a.x + b.x) / 2 + nx * offset;
  const cy = (a.y + b.y) / 2 + ny * offset;
  // Raccourcit légèrement l'arrivée pour que la flèche touche le bord du nœud.
  const ex = b.x - (dx / len) * 14;
  const ey = b.y - (dy / len) * 14;
  return {
    d: `M${a.x.toFixed(1)},${a.y.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${ex.toFixed(1)},${ey.toFixed(1)}`,
    mid: { x: (a.x + 2 * cx + ex) / 4, y: (a.y + 2 * cy + ey) / 4 },
  };
}

export function Graph({
  feature,
  tickets,
  sessions,
  currentId,
  agents = [],
  onOpen,
  onOpenFile,
  core,
}: {
  feature: Ticket;
  tickets: Ticket[];
  sessions: SessionRecord[];
  currentId: string | null;
  agents?: AgentInfo[];
  onOpen: (t: Ticket) => void;
  /** Cœur (Reactor) : suit le zoom et le déplacement de la carte. */
  core?: ReactNode;
  onOpenFile?: (path: string) => void;
}) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  // Zoom (molette, vers le curseur) et déplacement (glisser) : transform appliqué au contenu du svg.
  const [view, setView] = useState({ k: 1, x: 0, y: 0 });
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ px: number; py: number; moved: boolean } | null>(null);
  // Zoom centré sur l'origine du graphe (le centre).
  const zoomBy = (v: { k: number; x: number; y: number }, f: number) => {
    const k = Math.min(4, Math.max(0.4, v.k * f));
    return { k, x: (v.x * k) / v.k, y: (v.y * k) / v.k };
  };
  const toSvg = (cx: number, cy: number) => {
    const svg = svgRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = cx;
    pt.y = cy;
    return pt.matrixTransform(svg.getScreenCTM()!.inverse());
  };
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const p = toSvg(ev.clientX, ev.clientY);
      setView((v) => {
        const k = Math.min(4, Math.max(0.4, v.k * Math.exp(-ev.deltaY * 0.0015)));
        return { k, x: p.x - ((p.x - v.x) * k) / v.k, y: p.y - ((p.y - v.y) * k) / v.k };
      });
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, []);

  const { nodes, edges, maxR } = useMemo(() => {
    const nodes: GNode[] = [];
    const edges: GEdge[] = [];
    const pos = new Map<string, { x: number; y: number; angle: number }>();
    const byId = new Map(tickets.map((t) => [t.id, t]));
    const center = { x: 0, y: 0 };
    pos.set(feature.id, { ...center, angle: -90 });
    let maxR = R_PULSE;

    const addLeaf = (pl: Ticket, a: number, fromId: string, from: { x: number; y: number }, r: number) => {
      if (r > maxR) maxR = r;
      const pp = polar(r, a);
      pos.set(pl.id, { ...pp, angle: a });
      nodes.push({ id: pl.id, kind: "pulse", ...pp, label: trunc(pl.title, 22), title: `${pl.id} · ${pl.title}`, status: pl.status, ticket: pl });
      edges.push({ id: `t-${pl.id}`, fromId, toId: pl.id, a: from, b: pp, kind: "tree", tier: "pulse", active: pl.id === currentId || pl.status === "running", status: pl.status });
    };

    const flowFeatures = feature.type === "flow" ? childrenOf(tickets, feature.id).filter((t) => t.type === "feature") : [];
    const directCycles =
      feature.type === "flow" || feature.type === "feature"
        ? childrenOf(tickets, feature.id).filter((t) => t.type === "cycle")
        : [];
    const directLeaves =
      feature.type === "flow" || feature.type === "feature"
        ? childrenOf(tickets, feature.id).filter(isLeaf)
        : [];

    if (feature.type === "cycle") {
      const leaves = childrenOf(tickets, feature.id).filter(isLeaf);
      const rBase = leaves.length > 8 ? R_CYCLE + 75 : R_CYCLE + 45;
      leaves.forEach((pl, k) => {
        const ring = leaves.length > 10 && k % 2 === 1 ? rBase + 50 : rBase;
        addLeaf(pl, -90 + (360 * k) / Math.max(leaves.length, 1), feature.id, center, ring);
      });
    } else if (isLeaf(feature)) {
      addLeaf(feature, -90, feature.id, center, R_CYCLE + 40);
    } else if (feature.type === "flow" && flowFeatures.length > 0) {
      // Hiérarchie complète 3 anneaux : Flow (centre) → Features → Cycles → Pulses.
      const topItems = flowFeatures.length + directCycles.length + (directLeaves.length ? 1 : 0);
      const sector = 360 / Math.max(topItems, 1);
      flowFeatures.forEach((f, fi) => {
        const fAngle = -90 + fi * sector;
        const fp = polar(R_FEAT, fAngle);
        pos.set(f.id, { ...fp, angle: fAngle });
        const fCycles = childrenOf(tickets, f.id).filter((t) => t.type === "cycle");
        const fDirectLeaves = childrenOf(tickets, f.id).filter(isLeaf);
        const fPulsesAll = [
          ...fDirectLeaves,
          ...fCycles.flatMap((c) => childrenOf(tickets, c.id).filter(isLeaf)),
        ];
        const fLive = f.id === currentId || fCycles.some((c) => c.id === currentId) || fPulsesAll.some((x) => x.id === currentId);
        nodes.push({
          id: f.id,
          kind: "feature",
          ...fp,
          label: `${f.id} ${trunc(f.title, 22)}`,
          title: `${f.id} · ${f.title}`,
          status: f.status,
          ticket: f,
        });
        edges.push({ id: `t-${f.id}`, fromId: feature.id, toId: f.id, a: center, b: fp, kind: "tree", tier: "feature", active: fLive, status: f.status });
        maxR = Math.max(maxR, R_FEAT);

        const cSpan = Math.min(sector * 0.84, 34 * Math.max(fCycles.length - 1, 1));
        fCycles.forEach((c, ci) => {
          const cAngle = fCycles.length === 1 ? fAngle : fAngle - cSpan / 2 + (cSpan * ci) / (fCycles.length - 1);
          const cp = polar(R_CYCLE_FLOW, cAngle);
          pos.set(c.id, { ...cp, angle: cAngle });
          const cPulses = childrenOf(tickets, c.id).filter(isLeaf);
          const cLive = c.id === currentId || cPulses.some((x) => x.id === currentId);
          nodes.push({
            id: c.id,
            kind: "cycle",
            ...cp,
            label: `${String(ci + 1).padStart(2, "0")} ${trunc(c.title, 22)}`,
            title: `${c.id} · ${c.title}`,
            status: c.status,
            ticket: c,
          });
          edges.push({ id: `t-${c.id}`, fromId: f.id, toId: c.id, a: fp, b: cp, kind: "tree", tier: "cycle", active: cLive, status: c.status });
          maxR = Math.max(maxR, R_CYCLE_FLOW);

          const pSector = fCycles.length ? Math.max(16, (sector * 0.88) / fCycles.length) : sector * 0.84;
          const pSpan = Math.min(pSector, 16 * Math.max(cPulses.length - 1, 1));
          const dense = cPulses.length > 4 || (cPulses.length > 1 && pSpan / (cPulses.length - 1) < 12);
          cPulses.forEach((pl, k) => {
            const pa = cPulses.length === 1 ? cAngle : cAngle - pSpan / 2 + (pSpan * k) / (cPulses.length - 1);
            const pr = dense ? R_PULSE_FLOW + (k % 2) * 44 : R_PULSE_FLOW;
            addLeaf(pl, pa, c.id, cp, pr);
          });
        });

        if (fDirectLeaves.length) {
          const lSpan = Math.min(sector * 0.72, 20 * Math.max(fDirectLeaves.length - 1, 1));
          fDirectLeaves.forEach((pl, k) => {
            const pa = fDirectLeaves.length === 1 ? fAngle : fAngle - lSpan / 2 + (lSpan * k) / (fDirectLeaves.length - 1);
            addLeaf(pl, pa, f.id, fp, R_CYCLE_FLOW + (k % 2) * 38);
          });
        }
      });

      directCycles.forEach((c, i) => {
        const angle = -90 + (flowFeatures.length + i) * sector;
        const p = polar(R_CYCLE, angle);
        pos.set(c.id, { ...p, angle });
        nodes.push({ id: c.id, kind: "cycle", ...p, label: `${String(i + 1).padStart(2, "0")} ${trunc(c.title, 24)}`, title: `${c.id} · ${c.title}`, status: c.status, ticket: c });
        const pulses = childrenOf(tickets, c.id).filter(isLeaf);
        const live = c.id === currentId || pulses.some((x) => x.id === currentId);
        edges.push({ id: `t-${c.id}`, fromId: feature.id, toId: c.id, a: center, b: p, kind: "tree", tier: "cycle", active: live, status: c.status });
        const span = Math.min(sector * 0.84, 24 * Math.max(pulses.length - 1, 1));
        const dense = pulses.length > 5 || (pulses.length > 1 && span / (pulses.length - 1) < 16);
        pulses.forEach((pl, k) => {
          const a = pulses.length === 1 ? angle : angle - span / 2 + (span * k) / (pulses.length - 1);
          const r = dense ? R_PULSE + (k % 2) * 48 : R_PULSE;
          addLeaf(pl, a, c.id, p, r);
        });
      });

      if (directLeaves.length) {
        const baseAngle = -90 + (flowFeatures.length + directCycles.length) * sector;
        const span = Math.min(sector * 0.84, 24 * Math.max(directLeaves.length - 1, 1));
        directLeaves.forEach((pl, k) => {
          const a = directLeaves.length === 1 ? baseAngle : baseAngle - span / 2 + (span * k) / (directLeaves.length - 1);
          const r = directLeaves.length > 6 && k % 2 === 1 ? R_CYCLE + 70 : R_CYCLE + 25;
          addLeaf(pl, a, feature.id, center, r);
        });
      }
    } else {
      const n = Math.max(directCycles.length + (directLeaves.length ? 1 : 0), 1);
      const sector = 360 / n;

      directCycles.forEach((c, i) => {
      const angle = -90 + i * sector;
      const p = polar(R_CYCLE, angle);
      pos.set(c.id, { ...p, angle });
      nodes.push({ id: c.id, kind: "cycle", ...p, label: `${String(i + 1).padStart(2, "0")} ${trunc(c.title, 24)}`, title: `${c.id} · ${c.title}`, status: c.status, ticket: c });
      const pulses = childrenOf(tickets, c.id).filter(isLeaf);
      const live = pulses.some((x) => x.id === currentId);
      edges.push({ id: `t-${c.id}`, fromId: feature.id, toId: c.id, a: center, b: p, kind: "tree", tier: "cycle", active: live, status: c.status });
      const span = Math.min(sector * 0.84, 24 * Math.max(pulses.length - 1, 1));
      const dense = pulses.length > 5 || (pulses.length > 1 && span / (pulses.length - 1) < 16);
      pulses.forEach((pl, k) => {
        const a = pulses.length === 1 ? angle : angle - span / 2 + (span * k) / (pulses.length - 1);
        const r = dense ? R_PULSE + (k % 2) * 48 : R_PULSE;
        addLeaf(pl, a, c.id, p, r);
      });
    });

      // Pulses ou bugs directement rattachés à la feature (sans cycle).
      if (directLeaves.length) {
        const baseAngle = directCycles.length ? -90 + directCycles.length * sector : -90;
        const span = directCycles.length ? Math.min(sector * 0.84, 24 * Math.max(directLeaves.length - 1, 1)) : 360 * (1 - 1 / Math.max(directLeaves.length, 1));
        directLeaves.forEach((pl, k) => {
          const a = directLeaves.length === 1 ? baseAngle : baseAngle - span / 2 + (span * k) / Math.max(directLeaves.length - 1, 1);
          const r = directLeaves.length > 6 && k % 2 === 1 ? R_CYCLE + 70 : R_CYCLE + 25;
          addLeaf(pl, a, feature.id, center, r);
        });
      }
    }

    // Liens entre tickets (bloque, dépend de, …) — y compris vers des tickets hors de la feature courante.
    let extIdx = 0;
    const ensurePos = (targetId: string, anchorAngle: number) => {
      const existing = pos.get(targetId);
      if (existing) return existing;
      const t = byId.get(targetId);
      if (!t) return undefined;
      const a = anchorAngle + 14 + (extIdx++ % 5) * 14;
      const r = maxR + 85;
      maxR = Math.max(maxR, r);
      const pp = polar(r, a);
      const entry = { ...pp, angle: a };
      pos.set(targetId, entry);
      nodes.push({ id: t.id, kind: "external", ...pp, label: `${t.id} ${trunc(t.title, 18)}`, title: `${t.id} · ${t.title} (hors focus)`, status: t.status, ticket: t });
      return entry;
    };

    for (const t of tickets) {
      const from = pos.get(t.id);
      if (!from) continue;
      for (const lt of LINK_TYPES) {
        for (const target of t.links[lt] ?? []) {
          const to = ensurePos(target, from.angle);
          if (to) {
            edges.push({
              id: `l-${t.id}-${lt}-${target}`,
              fromId: t.id,
              toId: target,
              a: from,
              b: to,
              kind: "link",
              linkType: lt,
              status: LINK_LABELS[lt],
            });
          }
        }
      }
    }

    // Fichiers : un seul nœud par chemin, relié à chaque pulse (ou cycle) qui le touche.
    // Quand une session tourne sur un cycle (/wf-cycle), on rattache aussi le fichier aux pulses enfants
    // dont le contrat ou la description mentionne ce fichier, pour visualiser l'avancement par pulse.
    const fileMap = new Map<string, { write: boolean; links: { ticketId: string; active: boolean }[] }>();
    for (const ses of sessions) {
      const anchorId = ses.meta.ticketId;
      if (!pos.has(anchorId)) continue;
      const anchorTicket = byId.get(anchorId);
      const childPulses =
        anchorTicket?.type === "cycle"
          ? childrenOf(tickets, anchorId).filter((t) => isLeaf(t) && pos.has(t.id))
          : [];
      const files = filesTouched(ses);
      files.forEach((f, k) => {
        const e = fileMap.get(f.path) ?? { write: false, links: [] };
        e.write ||= f.write;
        const active = !!ses.running && k === files.length - 1;
        const matchedPulses = childPulses.filter((p) => {
          const base = f.path.split("/").pop() ?? "";
          const rel = f.path.replace(/^.*\/(src|scripts|docs|\.pulsesdeck)\//, "$1/");
          if (p.promptContract?.contextFiles.some((cf) => f.path.endsWith(cf) || cf.endsWith(rel))) return true;
          return (rel && p.body.includes(rel)) || (base.length > 4 && p.body.includes(base));
        });
        const targets = matchedPulses.length ? matchedPulses.map((p) => p.id) : [anchorId];
        for (const tid of targets) {
          const l = e.links.find((x) => x.ticketId === tid);
          if (l) l.active ||= active;
          else e.links.push({ ticketId: tid, active });
        }
        fileMap.set(f.path, e);
      });
    }
    const conflicts = new Set(fileConflicts(sessions).map((c) => c.path));
    // Angle d'un fichier = moyenne vectorielle des pulses qui le touchent ; on écarte ensuite les voisins.
    const filePlaced = [...fileMap].map(([path, e]) => {
      const v = e.links.reduce((acc, l) => {
        const r = (pos.get(l.ticketId)!.angle * Math.PI) / 180;
        return { x: acc.x + Math.cos(r), y: acc.y + Math.sin(r) };
      }, { x: 0, y: 0 });
      return { path, e, angle: (Math.atan2(v.y, v.x) * 180) / Math.PI };
    }).sort((x, y) => x.angle - y.angle);
    const GAP = 7;
    // Rayon de référence stable (uniquement basé sur la structure des tickets, jamais sur les agents éphémères)
    // pour éviter tout effet de zoom/redimensionnement brusque quand les agents apparaissent/disparaissent.
    const stableMaxR = maxR;

    const rFileBase = Math.max(R_FILE, stableMaxR + 48);
    filePlaced.forEach((f, k) => {
      if (k > 0 && f.angle < filePlaced[k - 1].angle + GAP) f.angle = filePlaced[k - 1].angle + GAP;
      const p = polar(rFileBase + (k % 3) * 34, f.angle);
      const id = `f-${f.path}`;
      nodes.push({ id, kind: "file", ...p, label: `${conflicts.has(f.path) ? "⚠ " : ""}${trunc(f.path.split("/").pop() ?? f.path, 18)}`, title: f.path, write: f.e.write, conflict: conflicts.has(f.path) });
      for (const l of f.e.links) edges.push({ id: `e-${id}-${l.ticketId}`, fromId: l.ticketId, toId: id, a: pos.get(l.ticketId)!, b: p, kind: "file", tier: "file", conflict: conflicts.has(f.path) && f.e.write, active: l.active });
    });

    // Agents du workflow en cours : dédupliqués et placés sur une orbite dédiée à l'extérieur sans modifier stableMaxR.
    const uniqueAgents = Array.from(new Map(agents.map((ag) => [ag.name, ag])).values());
    const live = currentId ? pos.get(currentId) : undefined;
    if (live && uniqueAgents.length) {
      const liveR = Math.hypot(live.x, live.y);
      const baseAngle = liveR < 10 ? -90 : live.angle;
      const baseR = liveR < 10 ? Math.max(stableMaxR + 70, R_CYCLE + 115) : Math.max(liveR + 96, stableMaxR + 65);
      const step = uniqueAgents.length > 4 ? 22 : 28;
      const span = Math.min(step * (uniqueAgents.length - 1), 140);
      uniqueAgents.forEach((ag, k) => {
        const a = uniqueAgents.length === 1 ? baseAngle : baseAngle - span / 2 + (span * k) / (uniqueAgents.length - 1);
        const r = baseR + (uniqueAgents.length > 2 ? (k % 2) * 38 : 0);
        const p = polar(r, a);
        const id = `a-${ag.name}`;
        nodes.push({ id, kind: "agent", ...p, label: ag.name, title: `Agent ${ag.name}${ag.note ? ` — ${ag.note}` : ""}`, status: ag.status, agent: ag });
        edges.push({ id: `e-${id}`, fromId: currentId!, toId: id, a: live, b: p, kind: "agent", active: ag.status === "running" || ag.status === "waiting" });
      });
    }

    // Notes du cerveau citées par la feature, un cycle ou une pulse.
    const ids = new Set(tickets.map((t) => t.id));
    const sources: [Ticket, { x: number; y: number; angle: number }][] = [[feature, { ...center, angle: 90 }]];
    for (const t of tickets) {
      const p = pos.get(t.id);
      if (p) sources.push([t, p]);
    }
    const placed = new Map<string, { x: number; y: number }>();
    let free = 0;
    for (const [t, p] of sources) {
      for (const name of wikilinks(t.body)) {
        if (ids.has(name)) continue;
        let np = placed.get(name);
        if (!np) {
          const a = t === feature ? 90 + (free++ - 1) * 24 : p.angle + 9;
          np = polar(R_NOTE + (t === feature ? -20 : 40), a);
          placed.set(name, np);
          nodes.push({ id: `n-${name}`, kind: "note", ...np, label: trunc(name, 22), title: `Note du cerveau : ${name}` });
        }
        edges.push({ id: `nl-${t.id}-${name}`, fromId: t.id, toId: `n-${name}`, a: { x: p.x, y: p.y }, b: np, kind: "note" });
      }
    }
    return { nodes, edges, maxR };
  }, [feature, tickets, sessions, currentId, agents]);

  // Nœuds connectés par un lien au nœud survolé (pour mise en valeur interactive).
  const connected = useMemo(() => {
    if (!hoveredId) return null;
    const set = new Set<string>([hoveredId]);
    for (const e of edges) {
      if (e.kind === "link" && (e.fromId === hoveredId || e.toId === hoveredId)) {
        set.add(e.fromId);
        set.add(e.toId);
      }
    }
    return set;
  }, [hoveredId, edges]);

  // ViewBox stable (basé sur la hiérarchie + marge fixe pour fichiers/agents, sans saut de zoom en cours de run).
  const pad = Math.max(0, maxR - R_PULSE) + 95;
  const vx = 560 + pad;
  const vy = 470 + pad * 0.85;

  return (
    <>
    <svg
      ref={svgRef}
      className="graph"
      viewBox={`${-vx} ${-vy} ${vx * 2} ${vy * 2}`}
      preserveAspectRatio="xMidYMid meet"
      onPointerDown={(e) => {
        drag.current = { px: e.clientX, py: e.clientY, moved: false };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || !(e.buttons & 1)) return;
        const dx = e.clientX - d.px;
        const dy = e.clientY - d.py;
        if (!d.moved && Math.hypot(dx, dy) < 4) return;
        d.moved = true;
        const a = toSvg(d.px, d.py);
        const b = toSvg(e.clientX, e.clientY);
        d.px = e.clientX;
        d.py = e.clientY;
        setView((v) => ({ ...v, x: v.x + b.x - a.x, y: v.y + b.y - a.y }));
      }}
      onPointerUp={() => requestAnimationFrame(() => (drag.current = null))}
      onClickCapture={(e) => {
        if (drag.current?.moved) e.stopPropagation(); // fin d'un glisser : pas de clic sur un nœud
      }}
    >
      <defs>
        {(["blocks", "depends_on", "related", "duplicate"] as LinkType[]).map((lt) => (
          <marker key={lt} id={`arrow-${lt}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 1.5 L 8 5 L 0 8.5 z" className={`arrow-head lt-${lt}`} />
          </marker>
        ))}
      </defs>
      <g transform={`translate(${view.x.toFixed(1)},${view.y.toFixed(1)}) scale(${view.k.toFixed(3)})`}>

      <g className="web">
        {/* Toile : anneaux polygonaux reliés par des rayons. */}
        {[95, 165, 225, 285, 345, 405, 455].map((r) => (
          <polygon
            key={r}
            points={Array.from({ length: 12 }, (_, i) => {
              const p = polar(r, i * 30);
              return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
            }).join(" ")}
          />
        ))}
        {Array.from({ length: 12 }, (_, i) => {
          const p = polar(455, i * 30);
          return <line key={i} x1={0} y1={0} x2={p.x} y2={p.y} />;
        })}
      </g>

      {edges.map((e) => {
        const isLink = e.kind === "link";
        const { d, mid } = isLink ? linkCurve(e.a, e.b, e.linkType === "depends_on" ? -34 : 34) : curve(e.a, e.b, 0.12);
        const touchHovered = hoveredId && (e.fromId === hoveredId || e.toId === hoveredId);
        const dim = hoveredId && !touchHovered;
        const showLabel = isLink && (touchHovered || e.linkType === "blocks" || e.linkType === "depends_on");
        return (
          <g
            key={e.id}
            className={`edge ${e.kind} ${e.linkType ? `lt-${e.linkType}` : ""} ${e.active ? "active" : ""} ${e.tier ? `tier-${e.tier}` : ""} ${e.conflict ? "conflict" : ""} ${touchHovered ? "highlighted" : ""} ${dim ? "dimmed" : ""} s-${e.status ?? ""}`}
          >
            <path d={d} markerEnd={isLink && e.linkType ? `url(#arrow-${e.linkType})` : undefined}>
              {isLink && <title>{`${e.fromId} ${e.status} ${e.toId}`}</title>}
            </path>
            {showLabel && (
              <g transform={`translate(${mid.x.toFixed(1)},${mid.y.toFixed(1)})`}>
                <text className="edge-label" textAnchor="middle" dy="3">
                  {e.status}
                </text>
              </g>
            )}
            {e.active && (
              <circle r="3.2" className="particle">
                <animateMotion dur={e.kind === "file" ? "1.1s" : "1.6s"} repeatCount="indefinite" path={d} />
              </circle>
            )}
          </g>
        );
      })}

      {nodes.map((n) => {
        const dim = connected && !connected.has(n.id);
        return (
          <g
            key={n.id}
            className={`gnode ${n.kind} ${n.status ?? ""} ${n.id === currentId ? "current" : ""} ${n.write ? "write" : ""} ${n.conflict ? "conflict" : ""} ${dim ? "dimmed" : ""}`}
            transform={`translate(${n.x.toFixed(1)},${n.y.toFixed(1)})`}
            onMouseEnter={() => (n.ticket || n.kind === "agent") && setHoveredId(n.id)}
            onMouseLeave={() => (n.ticket || n.kind === "agent") && setHoveredId((cur) => (cur === n.id ? null : cur))}
            onClick={() => (n.ticket ? onOpen(n.ticket) : n.kind === "file" && onOpenFile?.(n.title))}
          >
            <title>{n.status ? `${n.title} — ${STATUS_LABELS[n.status as keyof typeof STATUS_LABELS] ?? n.status}` : n.title}</title>
            <g className="pop">
              {n.kind === "feature" && (
                <>
                  <polygon points="0,-24 21,-12 21,12 0,24 -21,12 -21,-12" className="feat-hex" />
                  <polygon points="0,-14 12,-7 12,7 0,14 -12,7 -12,-7" className="feat-inner" />
                </>
              )}
              {n.kind === "cycle" && <circle r="22" />}
              {n.kind === "cycle" && <circle r="31" className="halo" />}
              {n.kind === "cycle" && <circle r="12" className="inner" />}
              {n.kind === "pulse" && n.ticket?.type !== "bug" && <rect x="-12" y="-12" width="24" height="24" transform="rotate(45)" />}
              {n.kind === "pulse" && n.ticket?.type === "bug" && <polygon className="bugmark" points="0,-17 16,11 -16,11" />}
              {n.kind === "external" && <rect x="-7" y="-7" width="14" height="14" rx="3" className="ext-box" />}
              {n.kind === "pulse" && n.id === currentId && <circle r="30" className="ping" />}
              {n.kind === "file" && <rect x="-5" y="-6" width="10" height="12" rx="1.5" />}
              {n.kind === "note" && <polygon points="0,-8 7,-4 7,4 0,8 -7,4 -7,-4" />}
              {n.kind === "agent" && (() => {
                const ag = n.agent;
                const nameText = trunc(n.label, 20);
                const subParts: string[] = [];
                if (ag?.opus) subParts.push("OPUS");
                if ((ag?.attempts ?? 0) > 1) subParts.push(`↻${(ag?.attempts ?? 1) - 1}`);
                if (ag?.note) subParts.push(trunc(ag.note, 26));
                const subText = subParts.join(" · ");
                const pillW = Math.max(132, Math.min(230, Math.max(nameText.length * 7.6 + 38, subText.length * 6.0 + 26)));
                const pillH = subText ? 40 : 28;
                const x0 = -pillW / 2;
                const y0 = -pillH / 2;
                const isRunning = ag?.status === "running";
                return (
                  <g className={`agent-pill ${ag?.opus ? "opus" : ""} st-${ag?.status ?? "running"}`}>
                    <rect x={x0} y={y0} width={pillW} height={pillH} rx={10} className="agent-card" />
                    {isRunning && <circle cx={x0 + 14} cy={subText ? y0 + 14 : 0} r="7" className="agent-dot-ping" />}
                    <circle cx={x0 + 14} cy={subText ? y0 + 14 : 0} r="3.8" className="agent-dot" />
                    <text
                      className="agent-title"
                      x={x0 + 26}
                      y={subText ? y0 + 18 : 4}
                      textAnchor="start"
                    >
                      {nameText}
                    </text>
                    {subText && (
                      <text className="agent-sub" x={x0 + 14} y={y0 + 32} textAnchor="start">
                        {subText}
                      </text>
                    )}
                  </g>
                );
              })()}
              {n.kind !== "agent" && (
                <text
                  className="glabel"
                  x={n.kind === "cycle" || n.kind === "feature" ? 0 : n.x >= 0 ? 24 : -24}
                  y={n.kind === "feature" ? -34 : n.kind === "cycle" ? -38 : 4}
                  textAnchor={n.kind === "cycle" || n.kind === "feature" ? "middle" : n.x >= 0 ? "start" : "end"}
                >
                  {n.kind === "pulse" ? `${n.id}  ${n.label}` : n.label}
                </text>
              )}
            </g>
          </g>
        );
      })}
      </g>
    </svg>
    {core && (
      <div
        className="graph-core"
        style={{ transform: `translate(${view.x * (svgRef.current?.getScreenCTM()?.a ?? 1)}px,${view.y * (svgRef.current?.getScreenCTM()?.a ?? 1)}px) scale(${view.k})` }}
      >
        {core}
      </div>
    )}
    <div className="graph-zoom">
      <button title="Zoom +" onClick={() => setView((v) => zoomBy(v, 1.3))}><svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M8 3v10M3 8h10" /></svg></button>
      <button title="Zoom −" onClick={() => setView((v) => zoomBy(v, 1 / 1.3))}><svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M3 8h10" /></svg></button>
      <button title="Recentrer" onClick={() => setView({ k: 1, x: 0, y: 0 })}><svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><circle cx="8" cy="8" r="2" /><path d="M8 1.5v3M8 11.5v3M1.5 8h3M11.5 8h3" /></svg></button>
    </div>
    </>
  );
}
