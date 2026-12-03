import { useEffect, useMemo, useRef, useState } from "react";
import {
  buildDomainColorMap,
  computeFileMetrics,
  findImportCycles,
  type FileMetrics,
  type GraphNodeLike,
} from "../lib/codeMapMetrics";

interface Props {
  nodes: Record<string, GraphNodeLike>;
  selectedId: string | null;
  filter: string;
  domainFilter: string;
  onSelect: (id: string | null) => void;
}

interface GravityNode {
  id: string;
  metrics: FileMetrics;
  color: string;
  x: number;
  y: number;
  r: number;
  inCycle: boolean;
}

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function CodeMapGravity({ nodes, selectedId, filter, domainFilter, onSelect }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const camRef = useRef({ x: 0, y: 0, zoom: 1 });
  const dragRef = useRef({ active: false, x: 0, y: 0, moved: false });
  const projectedRef = useRef<{ id: string; sx: number; sy: number; r: number }[]>([]);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [showCyclesOnly, setShowCyclesOnly] = useState(false);
  const [camTick, setCamTick] = useState(0);
  const bumpCam = () => setCamTick((t) => t + 1);

  const metricsMap = useMemo(() => computeFileMetrics(nodes), [nodes]);
  const cycles = useMemo(() => findImportCycles(nodes), [nodes]);

  const layoutNodes = useMemo<GravityNode[]>(() => {
    const ids = Object.keys(nodes).sort();
    if (!ids.length) return [];
    const domainColors = buildDomainColorMap(ids);

    // Deterministic initial positions on concentric rings (heavier fanIn closer to center)
    const sim = ids.map((id) => {
      const m = metricsMap.get(id)!;
      const angle = ((hashStr(id) % 3600) / 3600) * Math.PI * 2;
      const dist = Math.max(25, 260 - m.fanIn * 18 + (hashStr(id + ":r") % 80));
      const r = Math.min(26, 5.5 + Math.sqrt(m.fanIn) * 4.4);
      return {
        id,
        metrics: m,
        color: domainColors.get(m.domain) ?? "#38bdf8",
        x: Math.cos(angle) * dist,
        y: Math.sin(angle) * dist,
        vx: 0,
        vy: 0,
        r,
        inCycle: cycles.cycleNodes.has(id),
      };
    });

    const idxOf = new Map<string, number>();
    sim.forEach((n, i) => idxOf.set(n.id, i));

    const edges: [number, number][] = [];
    for (const id of ids) {
      const u = idxOf.get(id)!;
      for (const imp of nodes[id]?.imports ?? []) {
        const v = idxOf.get(imp);
        if (v !== undefined && u !== v) edges.push([u, v]);
      }
    }

    // Force-directed simulation with fan-in central gravity
    const iterations = 110;
    for (let it = 0; it < iterations; it++) {
      const alpha = 1 - it / iterations;
      // Repulsion
      for (let i = 0; i < sim.length; i++) {
        for (let j = i + 1; j < sim.length; j++) {
          const a = sim[i];
          const b = sim[j];
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          let d2 = dx * dx + dy * dy;
          if (d2 < 1) {
            dx = 0.5;
            dy = 0.5;
            d2 = 0.5;
          }
          const d = Math.sqrt(d2);
          const minDist = a.r + b.r + 22;
          const rep = (950 + (a.r + b.r) * 28) / d2;
          const overlapBoost = d < minDist ? (minDist - d) * 0.35 : 0;
          const f = (rep + overlapBoost) * alpha;
          const fx = (dx / d) * f;
          const fy = (dy / d) * f;
          a.vx -= fx;
          a.vy -= fy;
          b.vx += fx;
          b.vy += fy;
        }
      }

      // Edge attraction
      for (const [u, v] of edges) {
        const a = sim[u];
        const b = sim[v];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy) || 1;
        const target = 75 + a.r + b.r;
        const f = (d - target) * 0.032 * alpha;
        const fx = (dx / d) * f;
        const fy = (dy / d) * f;
        a.vx += fx;
        a.vy += fy;
        b.vx -= fx;
        b.vy -= fy;
      }

      // Central gravity weighted by fan-in (heavy nodes gravitate to center)
      for (const n of sim) {
        const g = (0.018 + n.metrics.fanIn * 0.008) * alpha;
        n.vx -= n.x * g;
        n.vy -= n.y * g;
        n.vx *= 0.72;
        n.vy *= 0.72;
        n.x += n.vx;
        n.y += n.vy;
      }
    }

    return sim.map(({ vx: _vx, vy: _vy, ...rest }) => rest);
  }, [nodes, metricsMap, cycles]);

  const visibleIds = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const set = new Set<string>();
    for (const n of layoutNodes) {
      if (domainFilter !== "all" && n.metrics.domain !== domainFilter) continue;
      if (q && !n.id.toLowerCase().includes(q)) continue;
      if (showCyclesOnly && !n.inCycle) continue;
      set.add(n.id);
    }
    return set;
  }, [layoutNodes, filter, domainFilter, showCyclesOnly]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth || 720;
    const h = canvas.clientHeight || 460;
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const { x: cx, y: cy, zoom } = camRef.current;
    const toScreen = (wx: number, wy: number) => ({
      sx: w / 2 + (wx + cx) * zoom,
      sy: h / 2 + (wy + cy) * zoom,
    });

    const nodeById = new Map(layoutNodes.map((n) => [n.id, n]));
    const activeId = hoveredId ?? selectedId;

    // Draw edges (thickness reflects target fan-in)
    for (const n of layoutNodes) {
      if (!visibleIds.has(n.id)) continue;
      const from = toScreen(n.x, n.y);
      for (const imp of nodes[n.id]?.imports ?? []) {
        const target = nodeById.get(imp);
        if (!target || !visibleIds.has(imp)) continue;
        const to = toScreen(target.x, target.y);
        const isCycleEdge = cycles.cycleEdges.has(`${n.id}->${imp}`);
        const isFocus = activeId ? n.id === activeId || imp === activeId : false;

        const dx = to.sx - from.sx;
        const dy = to.sy - from.sy;
        const dist = Math.hypot(dx, dy) || 1;
        const ux = dx / dist;
        const uy = dy / dist;
        const tr = target.r * zoom;
        const ex = to.sx - ux * (tr + 3);
        const ey = to.sy - uy * (tr + 3);

        ctx.beginPath();
        ctx.moveTo(from.sx + ux * (n.r * zoom), from.sy + uy * (n.r * zoom));
        ctx.lineTo(ex, ey);

        if (isCycleEdge) {
          ctx.strokeStyle = isFocus ? "rgba(251, 113, 133, 0.95)" : "rgba(251, 113, 133, 0.55)";
          ctx.lineWidth = Math.max(1.2, Math.min(4, 1 + target.metrics.fanIn * 0.25)) * (isFocus ? 1.3 : 1);
        } else if (isFocus) {
          ctx.strokeStyle = imp === activeId ? "rgba(245, 158, 11, 0.85)" : "rgba(56, 189, 248, 0.85)";
          ctx.lineWidth = Math.max(1.2, Math.min(4.2, 0.9 + target.metrics.fanIn * 0.28));
        } else {
          ctx.strokeStyle = activeId ? "rgba(148, 163, 184, 0.08)" : "rgba(148, 163, 184, 0.22)";
          ctx.lineWidth = Math.max(0.6, Math.min(3.5, 0.6 + target.metrics.fanIn * 0.22));
        }
        ctx.stroke();

        // Arrowhead
        if (dist > 18 && (!activeId || isFocus || isCycleEdge)) {
          const al = 6;
          const angle = Math.atan2(dy, dx);
          ctx.beginPath();
          ctx.moveTo(ex, ey);
          ctx.lineTo(ex - al * Math.cos(angle - 0.42), ey - al * Math.sin(angle - 0.42));
          ctx.lineTo(ex - al * Math.cos(angle + 0.42), ey - al * Math.sin(angle + 0.42));
          ctx.closePath();
          ctx.fillStyle = ctx.strokeStyle;
          ctx.fill();
        }
      }
    }

    // Draw nodes
    const projected: { id: string; sx: number; sy: number; r: number }[] = [];
    for (const n of layoutNodes) {
      if (!visibleIds.has(n.id)) continue;
      const { sx, sy } = toScreen(n.x, n.y);
      const r = Math.max(4, n.r * zoom);
      projected.push({ id: n.id, sx, sy, r });

      const isSel = n.id === selectedId;
      const isHov = n.id === hoveredId;
      const isConnected =
        activeId &&
        (n.id === activeId ||
          nodes[activeId]?.imports?.includes(n.id) ||
          nodes[activeId]?.importedBy?.includes(n.id));
      const dimmed = Boolean(activeId && !isConnected);

      ctx.globalAlpha = dimmed ? 0.22 : 1;

      if (n.metrics.fanIn >= 5 || isSel || isHov) {
        ctx.beginPath();
        ctx.arc(sx, sy, r + 4, 0, Math.PI * 2);
        ctx.fillStyle = n.inCycle
          ? "rgba(251, 113, 133, 0.2)"
          : isSel
            ? "rgba(250, 204, 21, 0.24)"
            : "rgba(56, 189, 248, 0.14)";
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fillStyle = n.inCycle ? "#fb7185" : n.color;
      ctx.fill();
      ctx.lineWidth = isSel || isHov ? 2.2 : 1;
      ctx.strokeStyle = isSel ? "#facc15" : n.inCycle ? "#ffe4e6" : "rgba(15, 23, 42, 0.85)";
      ctx.stroke();

      // Label for hubs, selected, hovered, or high zoom
      if (isSel || isHov || n.metrics.fanIn >= 3 || zoom >= 1.25 || layoutNodes.length <= 28) {
        ctx.font = `${isSel || isHov ? "600 " : ""}10px ui-monospace, SFMono-Regular, Menlo, monospace`;
        ctx.fillStyle = isSel ? "#fef08a" : "#e2e8f0";
        ctx.fillText(n.metrics.label, sx + r + 4, sy + 3);
      }

      ctx.globalAlpha = 1;
    }

    projectedRef.current = projected;
  }, [layoutNodes, visibleIds, nodes, selectedId, hoveredId, cycles, camTick]);

  const fitToView = () => {
    const canvas = canvasRef.current;
    const vis = layoutNodes.filter((n) => visibleIds.has(n.id));
    if (!canvas || !vis.length) return;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const n of vis) {
      minX = Math.min(minX, n.x - n.r);
      maxX = Math.max(maxX, n.x + n.r);
      minY = Math.min(minY, n.y - n.r);
      maxY = Math.max(maxY, n.y + n.r);
    }
    const cw = canvas.clientWidth || 720;
    const ch = canvas.clientHeight || 460;
    const spanX = Math.max(80, maxX - minX + 80);
    const spanY = Math.max(80, maxY - minY + 100);
    const zoom = Math.max(0.35, Math.min(1.6, Math.min(cw / spanX, ch / spanY) * 0.9));
    camRef.current = { x: -(minX + maxX) / 2, y: -(minY + maxY) / 2, zoom };
    bumpCam();
  };

  useEffect(() => {
    fitToView();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutNodes.length, domainFilter, showCyclesOnly]);

  const hitTest = (clientX: number, clientY: number): string | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    let best: { id: string; d: number } | null = null;
    for (const p of projectedRef.current) {
      const d = Math.hypot(mx - p.sx, my - p.sy);
      if (d <= p.r + 5 && (!best || d < best.d)) {
        best = { id: p.id, d };
      }
    }
    return best?.id ?? null;
  };

  const hoveredMetrics = hoveredId ? metricsMap.get(hoveredId) : null;

  return (
    <div className="cm-canvas-wrap">
      <div className="cm-map-legend">
        <span>
          <b>Gravité & Taille</b> : rayon & épaisseur = fan-in (dépendants entrants)
        </span>
        <button
          className={`hud-btn ${showCyclesOnly ? "on" : ""}`}
          onClick={() => setShowCyclesOnly((v) => !v)}
          title="Isoler les fichiers impliqués dans un cycle d'imports"
        >
          ↺ Cycles ({cycles.sccs.length} · {cycles.cycleNodes.size} fichiers)
        </button>
      </div>

      <canvas
        ref={canvasRef}
        className="cm-canvas"
        onMouseDown={(e) => {
          dragRef.current = { active: true, x: e.clientX, y: e.clientY, moved: false };
        }}
        onMouseMove={(e) => {
          if (dragRef.current.active) {
            const dx = e.clientX - dragRef.current.x;
            const dy = e.clientY - dragRef.current.y;
            if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragRef.current.moved = true;
            camRef.current.x += dx / camRef.current.zoom;
            camRef.current.y += dy / camRef.current.zoom;
            dragRef.current.x = e.clientX;
            dragRef.current.y = e.clientY;
            bumpCam();
          } else {
            const hit = hitTest(e.clientX, e.clientY);
            if (hit !== hoveredId) setHoveredId(hit);
          }
        }}
        onMouseUp={(e) => {
          const moved = dragRef.current.moved;
          dragRef.current.active = false;
          if (!moved) {
            const hit = hitTest(e.clientX, e.clientY);
            if (hit) onSelect(hit);
          }
        }}
        onDoubleClick={(e) => {
          const hit = hitTest(e.clientX, e.clientY);
          if (hit) {
            const n = layoutNodes.find((x) => x.id === hit);
            if (n) {
              camRef.current = { x: -n.x, y: -n.y, zoom: Math.max(1.35, camRef.current.zoom) };
              onSelect(hit);
              bumpCam();
            }
          }
        }}
        onMouseLeave={() => {
          dragRef.current.active = false;
          setHoveredId(null);
        }}
        onWheel={(e) => {
          e.preventDefault();
          const canvas = canvasRef.current;
          if (!canvas) return;
          const rect = canvas.getBoundingClientRect();
          const mx = e.clientX - rect.left;
          const my = e.clientY - rect.top;
          const w = canvas.clientWidth || 720;
          const h = canvas.clientHeight || 460;
          const oldZ = camRef.current.zoom;
          const factor = e.deltaY > 0 ? 0.88 : 1.13;
          const newZ = Math.max(0.3, Math.min(3.5, oldZ * factor));
          const wx = (mx - w / 2) / oldZ - camRef.current.x;
          const wy = (my - h / 2) / oldZ - camRef.current.y;
          camRef.current = {
            x: (mx - w / 2) / newZ - wx,
            y: (my - h / 2) / newZ - wy,
            zoom: newZ,
          };
          bumpCam();
        }}
      />

      {hoveredMetrics && (
        <div className="cm-tooltip">
          <b>{hoveredMetrics.id}</b>
          <span>
            Fan-in: {hoveredMetrics.fanIn}↙ · Fan-out: {hoveredMetrics.fanOut}↗ · Complexité: {hoveredMetrics.complexity}
          </span>
          <span>
            Criticité structurelle: {hoveredMetrics.structuralCriticality}/100 · Orchestration:{" "}
            {hoveredMetrics.orchestrationCriticality}/100
          </span>
          {cycles.cycleNodes.has(hoveredMetrics.id) && (
            <span className="cm-warn-txt">⚠ Impliqué dans un cycle d'imports</span>
          )}
        </div>
      )}

      <div className="cm-3d-controls">
        <button
          className="hud-btn"
          onClick={() => {
            camRef.current.zoom = Math.min(3.5, camRef.current.zoom * 1.2);
            bumpCam();
          }}
        >
          +
        </button>
        <button
          className="hud-btn"
          onClick={() => {
            camRef.current.zoom = Math.max(0.35, camRef.current.zoom * 0.82);
            bumpCam();
          }}
        >
          −
        </button>
        <button
          className="hud-btn"
          onClick={fitToView}
          title="Ajuster la vue à tous les nœuds"
        >
          ⊡
        </button>
        <button
          className="hud-btn"
          onClick={() => {
            camRef.current = { x: 0, y: 0, zoom: 1 };
            bumpCam();
          }}
        >
          Reset
        </button>
      </div>

      <div className="cm-hint">
        Glisser : déplacer · Molette : zoom curseur · Clic : inspecter · Double-clic : centrer
      </div>
    </div>
  );
}
