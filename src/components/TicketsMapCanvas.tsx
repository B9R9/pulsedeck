import { useMemo, useRef, useState } from "react";
import type { TicketMapAnalysis } from "../lib/ticketMap";
import type { LinkType, Ticket } from "../lib/types";
import { LINK_LABELS, LINK_TYPES, STATUS_LABELS, isLeaf } from "../lib/types";

interface Region {
  id: string;
  label: string;
  title: string;
  total: number;
  pct: number;
  x: number;
  y: number;
  r: number;
  feature: Ticket;
}

interface MapNode {
  id: string;
  ticket: Ticket;
  x: number;
  y: number;
  r: number;
  kind: "feature" | "cycle" | "leaf";
  regionId: string;
}

interface MapEdge {
  id: string;
  from: MapNode;
  to: MapNode;
  type: LinkType;
  crossFeature: boolean;
}

const trunc = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** Construit le layout 2D : régions proportionnelles au nombre de tickets, sans chevauchement. */
function buildLayout(tickets: Ticket[], analysis: TicketMapAnalysis) {
  const byId = new Map(tickets.map((t) => [t.id, t]));
  const regions: Region[] = [];
  const nodeMap = new Map<string, MapNode>();

  // 1. Créer les régions pour chaque feature (la plus grosse au centre).
  const stats = analysis.featureStats;
  stats.forEach((fs, i) => {
    const r = Math.max(68, 56 + Math.sqrt(Math.max(fs.total, 1)) * 28);
    const angle = i * 2.39996; // spirale d'or
    const dist = i === 0 ? 0 : 190 + i * 75;
    regions.push({
      id: fs.feature.id,
      label: fs.feature.id,
      title: fs.feature.title,
      total: fs.total,
      pct: fs.pct,
      x: Math.cos(angle) * dist,
      y: Math.sin(angle) * dist,
      r,
      feature: fs.feature,
    });
  });

  // 2. Relaxation pour garantir zéro chevauchement et rapprocher les features liées.
  const regionById = new Map(regions.map((rg) => [rg.id, rg]));
  for (let step = 0; step < 90; step++) {
    for (let i = 0; i < regions.length; i++) {
      for (let j = i + 1; j < regions.length; j++) {
        const a = regions[i];
        const b = regions[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let d = Math.hypot(dx, dy);
        if (d < 0.01) {
          dx = 1;
          dy = 0;
          d = 1;
        }
        const minD = a.r + b.r + 56;
        if (d < minD) {
          const push = (minD - d) * 0.5;
          const ux = dx / d;
          const uy = dy / d;
          if (i > 0) {
            a.x -= ux * push;
            a.y -= uy * push;
          }
          b.x += ux * push;
          b.y += uy * push;
        }
      }
    }
    // Légère attraction entre features qui partagent des liens.
    for (const cl of analysis.crossFeatureLinks) {
      const a = regionById.get(cl.fromFeature);
      const b = regionById.get(cl.toFeature);
      if (!a || !b || a === b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy) || 1;
      const ideal = a.r + b.r + 75;
      if (d > ideal) {
        const pull = (d - ideal) * 0.02;
        if (a !== regions[0]) {
          a.x += (dx / d) * pull;
          a.y += (dy / d) * pull;
        }
        if (b !== regions[0]) {
          b.x -= (dx / d) * pull;
          b.y -= (dy / d) * pull;
        }
      }
    }
  }

  // 3. Placer les tickets à l'intérieur de leur région.
  for (const fs of stats) {
    const rg = regionById.get(fs.feature.id)!;
    const fNode: MapNode = { id: fs.feature.id, ticket: fs.feature, x: rg.x, y: rg.y, r: 13, kind: "feature", regionId: rg.id };
    nodeMap.set(fNode.id, fNode);

    const cycles = fs.descendants.filter((t) => t.type === "cycle");
    const directLeaves = fs.descendants.filter((t) => isLeaf(t) && t.parent === fs.feature.id);

    const nC = Math.max(cycles.length, 1);
    cycles.forEach((c, ci) => {
      const ca = -Math.PI / 2 + (2 * Math.PI * ci) / nC;
      const cr = rg.r * 0.44;
      const cx = rg.x + Math.cos(ca) * cr;
      const cy = rg.y + Math.sin(ca) * cr;
      const cNode: MapNode = { id: c.id, ticket: c, x: cx, y: cy, r: 8, kind: "cycle", regionId: rg.id };
      nodeMap.set(c.id, cNode);

      const leaves = fs.descendants.filter((t) => t.parent === c.id);
      const span = Math.min((2 * Math.PI) / nC * 0.82, 0.34 * Math.max(leaves.length - 1, 1));
      leaves.forEach((lf, li) => {
        const la = leaves.length === 1 ? ca : ca - span / 2 + (span * li) / (leaves.length - 1);
        const lr = rg.r * (leaves.length > 5 && li % 2 === 1 ? 0.84 : 0.72);
        nodeMap.set(lf.id, {
          id: lf.id,
          ticket: lf,
          x: rg.x + Math.cos(la) * lr,
          y: rg.y + Math.sin(la) * lr,
          r: 5.5,
          kind: "leaf",
          regionId: rg.id,
        });
      });
    });

    directLeaves.forEach((lf, li) => {
      const la = -Math.PI / 2 + (2 * Math.PI * li) / Math.max(directLeaves.length, 1);
      const lr = rg.r * 0.65;
      nodeMap.set(lf.id, {
        id: lf.id,
        ticket: lf,
        x: rg.x + Math.cos(la) * lr,
        y: rg.y + Math.sin(la) * lr,
        r: 5.5,
        kind: "leaf",
        regionId: rg.id,
      });
    });
  }

  // 4. Tickets isolés (hors feature) sur une orbite externe discrète.
  const unplaced = tickets.filter((t) => !nodeMap.has(t.id));
  if (unplaced.length) {
    const maxEdge = regions.reduce((m, rg) => Math.max(m, Math.hypot(rg.x, rg.y) + rg.r), 260) + 70;
    unplaced.forEach((t, i) => {
      const a = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(unplaced.length, 1);
      nodeMap.set(t.id, {
        id: t.id,
        ticket: t,
        x: Math.cos(a) * maxEdge,
        y: Math.sin(a) * maxEdge,
        r: 6,
        kind: "leaf",
        regionId: "__none__",
      });
    });
  }

  // 5. Liens inter-tickets.
  const edges: MapEdge[] = [];
  for (const t of tickets) {
    const from = nodeMap.get(t.id);
    if (!from) continue;
    for (const lt of LINK_TYPES) {
      for (const targetId of t.links[lt] ?? []) {
        const to = nodeMap.get(targetId);
        if (!to || !byId.has(targetId)) continue;
        edges.push({
          id: `${t.id}-${lt}-${targetId}`,
          from,
          to,
          type: lt,
          crossFeature: from.regionId !== to.regionId,
        });
      }
    }
  }

  // Boîte englobante pour cadrer la vue initiale.
  const allNodes = [...nodeMap.values()];
  let minX = -300, maxX = 300, minY = -250, maxY = 250;
  for (const rg of regions) {
    minX = Math.min(minX, rg.x - rg.r - 40);
    maxX = Math.max(maxX, rg.x + rg.r + 40);
    minY = Math.min(minY, rg.y - rg.r - 40);
    maxY = Math.max(maxY, rg.y + rg.r + 40);
  }
  for (const n of allNodes) {
    minX = Math.min(minX, n.x - 40);
    maxX = Math.max(maxX, n.x + 40);
    minY = Math.min(minY, n.y - 40);
    maxY = Math.max(maxY, n.y + 40);
  }

  return { regions, nodes: allNodes, edges, bounds: { minX, maxX, minY, maxY } };
}

export function TicketsMapCanvas({
  tickets,
  analysis,
  onFocusFeature,
  onOpenTicket,
}: {
  tickets: Ticket[];
  analysis: TicketMapAnalysis;
  onFocusFeature: (featureId: string) => void;
  onOpenTicket: (t: Ticket) => void;
}) {
  const { regions, nodes, edges, bounds } = useMemo(() => buildLayout(tickets, analysis), [tickets, analysis]);
  const [filter, setFilter] = useState<"all" | "blockers" | "cross">("all");
  const [hovered, setHovered] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);

  const visibleEdges = useMemo(() => {
    if (filter === "blockers") return edges.filter((e) => e.type === "blocks" || e.type === "depends_on");
    if (filter === "cross") return edges.filter((e) => e.crossFeature);
    return edges;
  }, [edges, filter]);

  const connected = useMemo(() => {
    if (!hovered) return null;
    const set = new Set<string>([hovered]);
    for (const e of visibleEdges) {
      if (e.from.id === hovered || e.to.id === hovered) {
        set.add(e.from.id);
        set.add(e.to.id);
      }
    }
    return set;
  }, [hovered, visibleEdges]);

  const hoveredTicket = useMemo(() => nodes.find((n) => n.id === hovered)?.ticket ?? null, [nodes, hovered]);

  const w = bounds.maxX - bounds.minX;
  const h = bounds.maxY - bounds.minY;
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cy = (bounds.minY + bounds.maxY) / 2;

  return (
    <div className="map-canvas-wrap">
      <div className="map-toolbar">
        <div className="map-filters">
          <button type="button" className={filter === "all" ? "primary" : ""} onClick={() => setFilter("all")}>
            Tous les liens ({edges.length})
          </button>
          <button type="button" className={filter === "blockers" ? "primary" : ""} onClick={() => setFilter("blockers")}>
            Blocages & dépendances
          </button>
          <button type="button" className={filter === "cross" ? "primary" : ""} onClick={() => setFilter("cross")}>
            Inter-features ({analysis.crossFeatureLinks.length})
          </button>
        </div>
        <div className="map-zoom">
          <button type="button" onClick={() => setZoom((z) => Math.max(0.35, z / 1.25))}>−</button>
          <span>{Math.round(zoom * 100)}%</span>
          <button type="button" onClick={() => setZoom((z) => Math.min(4, z * 1.25))}>+</button>
          <button type="button" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}>Reset</button>
        </div>
      </div>

      <svg
        className="map-svg"
        viewBox={`${bounds.minX} ${bounds.minY} ${w} ${h}`}
        onWheel={(e) => {
          e.preventDefault();
          const factor = e.deltaY < 0 ? 1.12 : 0.89;
          setZoom((z) => Math.min(4.5, Math.max(0.3, z * factor)));
        }}
        onMouseDown={(e) => {
          if (e.button !== 0) return;
          drag.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
        }}
        onMouseMove={(e) => {
          if (!drag.current) return;
          const scale = w / Math.max(e.currentTarget.clientWidth, 1) / zoom;
          setPan({
            x: drag.current.px + (e.clientX - drag.current.x) * scale,
            y: drag.current.py + (e.clientY - drag.current.y) * scale,
          });
        }}
        onMouseUp={() => (drag.current = null)}
        onMouseLeave={() => (drag.current = null)}
      >
        <defs>
          {(["blocks", "depends_on", "related", "duplicate"] as LinkType[]).map((lt) => (
            <marker key={lt} id={`m-arrow-${lt}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1.5 L 8 5 L 0 8.5 z" className={`arrow-head lt-${lt}`} />
            </marker>
          ))}
        </defs>

        <g transform={`translate(${cx + pan.x}, ${cy + pan.y}) scale(${zoom}) translate(${-cx}, ${-cy})`}>
          {/* Régions (îles / planètes) proportionnelles au volume de tickets */}
          {regions.map((rg) => {
            const circ = 2 * Math.PI * rg.r;
            const dash = (rg.pct / 100) * circ;
            const dim = hovered && !connected?.has(rg.id) && nodes.every((n) => n.regionId !== rg.id || !connected?.has(n.id));
            return (
              <g key={rg.id} className={`map-region ${dim ? "dimmed" : ""}`} transform={`translate(${rg.x.toFixed(1)}, ${rg.y.toFixed(1)})`}>
                <circle r={rg.r} className="map-region-bg" />
                <circle
                  r={rg.r}
                  className="map-region-prog"
                  strokeDasharray={`${dash.toFixed(1)} ${circ.toFixed(1)}`}
                  transform="rotate(-90)"
                />
                <g
                  className="map-region-head"
                  onClick={(e) => {
                    e.stopPropagation();
                    onFocusFeature(rg.id);
                  }}
                >
                  <text y={-rg.r - 12} textAnchor="middle" className="map-region-title">
                    {rg.label} · {trunc(rg.title, 26)} ({rg.total} tickets · {rg.pct}%)
                  </text>
                </g>
              </g>
            );
          })}

          {/* Arêtes hiérarchiques légères (feature/cycle -> enfants) */}
          {nodes.map((n) => {
            if (!n.ticket.parent) return null;
            const p = nodes.find((x) => x.id === n.ticket.parent);
            if (!p) return null;
            return (
              <line
                key={`h-${n.id}`}
                x1={p.x}
                y1={p.y}
                x2={n.x}
                y2={n.y}
                className="map-tree-edge"
              />
            );
          })}

          {/* Liens inter-tickets */}
          {visibleEdges.map((e) => {
            const dx = e.to.x - e.from.x;
            const dy = e.to.y - e.from.y;
            const len = Math.hypot(dx, dy) || 1;
            const off = e.crossFeature ? 46 : 24;
            const mx = (e.from.x + e.to.x) / 2 + (-dy / len) * off;
            const my = (e.from.y + e.to.y) / 2 + (dx / len) * off;
            const ex = e.to.x - (dx / len) * (e.to.r + 3);
            const ey = e.to.y - (dy / len) * (e.to.r + 3);
            const d = `M${e.from.x.toFixed(1)},${e.from.y.toFixed(1)} Q${mx.toFixed(1)},${my.toFixed(1)} ${ex.toFixed(1)},${ey.toFixed(1)}`;
            const touch = hovered && (e.from.id === hovered || e.to.id === hovered);
            const dim = hovered && !touch;
            return (
              <g key={e.id} className={`edge link lt-${e.type} ${e.crossFeature ? "cross" : ""} ${touch ? "highlighted" : ""} ${dim ? "dimmed" : ""}`}>
                <path d={d} markerEnd={`url(#m-arrow-${e.type})`}>
                  <title>{`${e.from.id} ${LINK_LABELS[e.type]} ${e.to.id}`}</title>
                </path>
              </g>
            );
          })}

          {/* Nœuds tickets */}
          {nodes.map((n) => {
            const dim = connected && !connected.has(n.id);
            return (
              <g
                key={n.id}
                className={`gnode ${n.kind === "feature" ? "cycle" : "pulse"} ${n.ticket.status} ${dim ? "dimmed" : ""}`}
                transform={`translate(${n.x.toFixed(1)}, ${n.y.toFixed(1)})`}
                onMouseEnter={() => setHovered(n.id)}
                onMouseLeave={() => setHovered((cur) => (cur === n.id ? null : cur))}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenTicket(n.ticket);
                }}
              >
                <title>{`${n.id} · ${n.ticket.title} — ${STATUS_LABELS[n.ticket.status]}`}</title>
                <circle r={n.r} />
                {(n.kind !== "leaf" || zoom > 1.2 || hovered === n.id) && (
                  <text className="map-node-label" y={n.r + 11} textAnchor="middle">
                    {n.id}
                  </text>
                )}
              </g>
            );
          })}
        </g>
      </svg>

      <div className="map-hud-bar">
        {hoveredTicket ? (
          <span>
            <b>{hoveredTicket.id}</b> · {hoveredTicket.title} — <i>{STATUS_LABELS[hoveredTicket.status]}</i>
          </span>
        ) : (
          <span className="faint">Molette : zoom · Glisser : déplacer · Survol : isoler les liens · Clic sur un point : fiche · Clic sur un titre de région : cibler</span>
        )}
      </div>
    </div>
  );
}
