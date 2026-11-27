import { useMemo } from "react";
import type { SessionRecord, Ticket } from "../lib/types";
import { isLeaf } from "../lib/types";
import { LINK_LABELS, LINK_TYPES, STATUS_LABELS } from "../lib/types";
import { childrenOf, wikilinks } from "../lib/vault";
import { sessionEvents } from "../lib/workflow";

// Vue réseau : la feature au centre, ses cycles en orbite, les pulses autour,
// les liens entre tickets, et ce que fait l'agent en direct (fichiers lus / modifiés,
// notes du cerveau injectées).

type Kind = "cycle" | "pulse" | "file" | "note" | "agent";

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
  agent?: AgentInfo;
}
interface GEdge {
  id: string;
  a: { x: number; y: number };
  b: { x: number; y: number };
  kind: "tree" | "link" | "file" | "note" | "agent";
  active?: boolean;
  status?: string;
}

const R_CYCLE = 165;
const R_PULSE = 285;
const R_FILE = 395;
const R_NOTE = 400;
const R_AGENT = 205;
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

function curve(a: { x: number; y: number }, b: { x: number; y: number }, bend = 0.15) {
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  // Courbe légèrement tirée vers le centre : effet « toile ».
  const cx = mx * (1 - bend);
  const cy = my * (1 - bend);
  return `M${a.x.toFixed(1)},${a.y.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${b.x.toFixed(1)},${b.y.toFixed(1)}`;
}

export function Graph({
  feature,
  tickets,
  session,
  currentId,
  agents = [],
  onOpen,
}: {
  feature: Ticket;
  tickets: Ticket[];
  session?: SessionRecord;
  currentId: string | null;
  agents?: AgentInfo[];
  onOpen: (t: Ticket) => void;
}) {
  const { nodes, edges } = useMemo(() => {
    const nodes: GNode[] = [];
    const edges: GEdge[] = [];
    const pos = new Map<string, { x: number; y: number; angle: number }>();
    const center = { x: 0, y: 0 };
    const addLeaf = (pl: Ticket, a: number, from: { x: number; y: number }, r: number) => {
      const pp = polar(r, a);
      pos.set(pl.id, { ...pp, angle: a });
      nodes.push({ id: pl.id, kind: "pulse", ...pp, label: trunc(pl.title, 24), title: `${pl.id} · ${pl.title}`, status: pl.status, ticket: pl });
      edges.push({ id: `t-${pl.id}`, a: from, b: pp, kind: "tree", active: pl.id === currentId, status: pl.status });
    };
    // La racine peut être une feature (cycles en orbite), un cycle (ses pulses en orbite) ou une pulse / un bug seul.
    const cycles = feature.type === "feature" ? childrenOf(tickets, feature.id).filter((t) => t.type === "cycle") : [];
    if (feature.type === "cycle") {
      const leaves = childrenOf(tickets, feature.id).filter(isLeaf);
      leaves.forEach((pl, k) => addLeaf(pl, -90 + (360 * k) / Math.max(leaves.length, 1), center, R_CYCLE + 40));
    } else if (isLeaf(feature)) {
      addLeaf(feature, -90, center, R_CYCLE + 40);
    }
    const n = Math.max(cycles.length, 1);
    const sector = 360 / n;

    cycles.forEach((c, i) => {
      const angle = -90 + i * sector;
      const p = polar(R_CYCLE, angle);
      pos.set(c.id, { ...p, angle });
      nodes.push({ id: c.id, kind: "cycle", ...p, label: `${String(i + 1).padStart(2, "0")} ${trunc(c.title, 26)}`, title: c.title, status: c.status, ticket: c });
      const pulses = childrenOf(tickets, c.id).filter(isLeaf);
      const live = pulses.some((x) => x.id === currentId);
      edges.push({ id: `t-${c.id}`, a: center, b: p, kind: "tree", active: live, status: c.status });
      const span = Math.min(sector * 0.78, 22 * Math.max(pulses.length - 1, 1));
      pulses.forEach((pl, k) => {
        const a = pulses.length === 1 ? angle : angle - span / 2 + (span * k) / (pulses.length - 1);
        addLeaf(pl, a, p, R_PULSE);
      });
    });

    // Liens entre tickets (bloque, dépend de, …).
    for (const t of tickets) {
      const from = pos.get(t.id);
      if (!from) continue;
      for (const lt of LINK_TYPES) {
        for (const target of t.links[lt] ?? []) {
          const to = pos.get(target);
          if (to) edges.push({ id: `l-${t.id}-${lt}-${target}`, a: from, b: to, kind: "link", status: LINK_LABELS[lt] });
        }
      }
    }

    // Activité de l'agent : fichiers touchés par la session, autour de la pulse active.
    const anchorId = session?.meta.ticketId;
    const anchor = anchorId ? pos.get(anchorId) : undefined;
    if (anchor) {
      const files = filesTouched(session);
      const span = Math.min(16 * Math.max(files.length - 1, 0), 120);
      files.forEach((f, k) => {
        const a = files.length === 1 ? anchor.angle : anchor.angle - span / 2 + (span * k) / (files.length - 1);
        const p = polar(R_FILE + (k % 2) * 34, a);
        const id = `f-${f.path}`;
        nodes.push({ id, kind: "file", ...p, label: f.path.split("/").pop() ?? f.path, title: f.path, write: f.write });
        edges.push({ id: `e-${id}`, a: anchor, b: p, kind: "file", active: session?.running });
      });
    }

    // Agents du workflow en cours, en satellites de la pulse active.
    const live = currentId ? pos.get(currentId) : undefined;
    if (live && agents.length) {
      const span = Math.min(30 * (agents.length - 1), 100);
      agents.forEach((ag, k) => {
        const a = agents.length === 1 ? live.angle - 14 : live.angle - 14 - span / 2 + (span * k) / (agents.length - 1);
        const p = polar(R_AGENT, a);
        const id = `a-${ag.name}`;
        nodes.push({ id, kind: "agent", ...p, label: ag.name, title: `Agent ${ag.name}${ag.note ? ` — ${ag.note}` : ""}`, status: ag.status, agent: ag });
        edges.push({ id: `e-${id}`, a: live, b: p, kind: "agent", active: true });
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
        edges.push({ id: `nl-${t.id}-${name}`, a: { x: p.x, y: p.y }, b: np, kind: "note" });
      }
    }
    return { nodes, edges };
  }, [feature, tickets, session, currentId, agents]);

  return (
    <svg className="graph" viewBox="-560 -470 1120 940" preserveAspectRatio="xMidYMid meet">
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
        const d = curve(e.a, e.b, e.kind === "link" ? -0.35 : 0.12);
        return (
          <g key={e.id} className={`edge ${e.kind} ${e.active ? "active" : ""} s-${e.status ?? ""}`}>
            <path d={d}>{e.kind === "link" && <title>{e.status}</title>}</path>
            {e.active && (
              <circle r="3.2" className="particle">
                <animateMotion dur={e.kind === "file" ? "1.1s" : "1.6s"} repeatCount="indefinite" path={d} />
              </circle>
            )}
          </g>
        );
      })}

      {nodes.map((n) => (
        <g
          key={n.id}
          className={`gnode ${n.kind} ${n.status ?? ""} ${n.id === currentId ? "current" : ""} ${n.write ? "write" : ""}`}
          transform={`translate(${n.x.toFixed(1)},${n.y.toFixed(1)})`}
          onClick={() => n.ticket && onOpen(n.ticket)}
        >
          <title>{n.status ? `${n.title} — ${STATUS_LABELS[n.status as keyof typeof STATUS_LABELS] ?? n.status}` : n.title}</title>
          <g className="pop">
            {n.kind === "cycle" && <circle r="15" />}
            {n.kind === "cycle" && <circle r="21" className="halo" />}
            {n.kind === "pulse" && n.ticket?.type !== "bug" && <rect x="-8" y="-8" width="16" height="16" transform="rotate(45)" />}
            {n.kind === "pulse" && n.ticket?.type === "bug" && <polygon className="bugmark" points="0,-11 10,7 -10,7" />}
            {n.kind === "pulse" && n.id === currentId && <circle r="24" className="ping" />}
            {n.kind === "file" && <rect x="-5" y="-6" width="10" height="12" rx="1.5" />}
            {n.kind === "note" && <polygon points="0,-8 7,-4 7,4 0,8 -7,4 -7,-4" />}
            {n.kind === "agent" && (
              <>
                <circle r="20" className="agent-ring" />
                <polygon points="0,-11 9.5,-5.5 9.5,5.5 0,11 -9.5,5.5 -9.5,-5.5" className={n.agent?.opus ? "opus" : ""} />
              </>
            )}
            {n.kind === "agent" && n.agent?.note && (
              <text className="agent-note" x={0} y={36} textAnchor="middle">
                « {trunc(n.agent.note, 46)} »
              </text>
            )}
            {n.kind === "agent" && (n.agent?.attempts ?? 0) > 1 && (
              <text className="agent-badge" x={0} y={-26} textAnchor="middle">
                ↻{(n.agent?.attempts ?? 1) - 1}
                {n.agent?.opus ? " · OPUS" : ""}
              </text>
            )}
            <text
              className="glabel"
              x={n.kind === "cycle" ? 0 : n.kind === "agent" ? (n.x >= 0 ? 26 : -26) : n.x >= 0 ? 16 : -16}
              y={n.kind === "cycle" ? -24 : n.kind === "agent" ? 4 : 4}
              textAnchor={n.kind === "cycle" ? "middle" : n.x >= 0 ? "start" : "end"}
            >
              {n.kind === "pulse" ? `${n.id}  ${n.label}` : n.label}
            </text>
          </g>
        </g>
      ))}
    </svg>
  );
}
