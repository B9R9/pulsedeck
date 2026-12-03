import { useEffect, useMemo, useRef, useState } from "react";
import {
  buildDomainColorMap,
  computeFileMetrics,
  computeImpactSets,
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

type CriticalityMode = "structural" | "orchestration";

interface ContextNode {
  id: string;
  metrics: FileMetrics;
  color: string;
  x: number;
  y: number;
}

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function CodeMapFocusContext({ nodes, selectedId, filter, domainFilter, onSelect }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const camRef = useRef({ x: 0, y: 0, zoom: 1 });
  const dragRef = useRef({ active: false, x: 0, y: 0, moved: false });
  const projectedRef = useRef<{ id: string; sx: number; sy: number; r: number }[]>([]);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [critMode, setCritMode] = useState<CriticalityMode>("structural");
  const [camTick, setCamTick] = useState(0);
  const bumpCam = () => setCamTick((t) => t + 1);

  const metricsMap = useMemo(() => computeFileMetrics(nodes), [nodes]);
  const impact = useMemo(() => computeImpactSets(nodes, selectedId), [nodes, selectedId]);

  // Fixed, stable global layout grouped by domain (clicking NEVER re-centers or moves nodes)
  const layoutNodes = useMemo<ContextNode[]>(() => {
    const ids = Object.keys(nodes).sort();
    if (!ids.length) return [];
    const domainColors = buildDomainColorMap(ids);
    const domains = Array.from(new Set(ids.map((id) => metricsMap.get(id)!.domain))).sort();
    const domCenter = new Map<string, { cx: number; cy: number }>();

    domains.forEach((d, idx) => {
      const angle = (idx / Math.max(1, domains.length)) * Math.PI * 2 - Math.PI / 2;
      const ringR = domains.length <= 1 ? 0 : 175;
      domCenter.set(d, {
        cx: Math.cos(angle) * ringR,
        cy: Math.sin(angle) * ringR,
      });
    });

    const byDom = new Map<string, string[]>();
    for (const id of ids) {
      const d = metricsMap.get(id)!.domain;
      if (!byDom.has(d)) byDom.set(d, []);
      byDom.get(d)!.push(id);
    }

    const res: ContextNode[] = [];
    for (const [d, list] of byDom) {
      const c = domCenter.get(d)!;
      list.forEach((id, i) => {
        const a = (i / Math.max(1, list.length)) * Math.PI * 2 + (hashStr(d) % 100) * 0.01;
        const r = list.length <= 1 ? 0 : 32 + Math.sqrt(list.length) * 14 + (hashStr(id) % 24);
        res.push({
          id,
          metrics: metricsMap.get(id)!,
          color: domainColors.get(d) ?? "#38bdf8",
          x: c.cx + Math.cos(a) * r,
          y: c.cy + Math.sin(a) * r,
        });
      });
    }
    return res;
  }, [nodes, metricsMap]);

  const visibleIds = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const set = new Set<string>();
    for (const n of layoutNodes) {
      if (domainFilter !== "all" && n.metrics.domain !== domainFilter) continue;
      if (q && !n.id.toLowerCase().includes(q)) continue;
      set.add(n.id);
    }
    return set;
  }, [layoutNodes, filter, domainFilter]);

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

    const nodeRadius = (m: FileMetrics) => {
      const score = critMode === "structural" ? m.structuralCriticality : m.orchestrationCriticality;
      return 4.5 + (score / 100) * 13;
    };

    const nodeById = new Map(layoutNodes.map((n) => [n.id, n]));
    const hasSelection = Boolean(selectedId && nodes[selectedId]);

    // Draw edges
    for (const n of layoutNodes) {
      if (!visibleIds.has(n.id)) continue;
      const from = toScreen(n.x, n.y);
      for (const imp of nodes[n.id]?.imports ?? []) {
        const target = nodeById.get(imp);
        if (!target || !visibleIds.has(imp)) continue;
        const to = toScreen(target.x, target.y);

        const isUpEdge =
          hasSelection &&
          (imp === selectedId || (impact.ancestors.has(n.id) && (impact.ancestors.has(imp) || imp === selectedId)));
        const isDownEdge =
          hasSelection &&
          (n.id === selectedId || (impact.descendants.has(n.id) && impact.descendants.has(imp)));

        ctx.beginPath();
        ctx.moveTo(from.sx, from.sy);
        ctx.lineTo(to.sx, to.sy);
        if (isUpEdge) {
          ctx.strokeStyle = "rgba(245, 158, 11, 0.85)"; // Ancestors (who uses it)
          ctx.lineWidth = 1.6;
        } else if (isDownEdge) {
          ctx.strokeStyle = "rgba(56, 189, 248, 0.85)"; // Descendants (what it uses)
          ctx.lineWidth = 1.6;
        } else {
          ctx.strokeStyle = hasSelection ? "rgba(148, 163, 184, 0.06)" : "rgba(148, 163, 184, 0.18)";
          ctx.lineWidth = 0.8;
        }
        ctx.stroke();
      }
    }

    // Draw nodes
    const projected: { id: string; sx: number; sy: number; r: number }[] = [];
    for (const n of layoutNodes) {
      if (!visibleIds.has(n.id)) continue;
      const { sx, sy } = toScreen(n.x, n.y);
      const r = Math.max(4, nodeRadius(n.metrics) * zoom);
      projected.push({ id: n.id, sx, sy, r });

      const isSel = n.id === selectedId;
      const isHov = n.id === hoveredId;
      const isAnc = impact.ancestors.has(n.id);
      const isDesc = impact.descendants.has(n.id);
      const inFocus = !hasSelection || isSel || isAnc || isDesc;

      ctx.globalAlpha = inFocus ? 1 : 0.16;

      let fill = n.color;
      if (hasSelection) {
        if (isSel) fill = "#facc15";
        else if (isAnc) fill = "#f59e0b";
        else if (isDesc) fill = "#38bdf8";
      }

      if (isSel || isHov) {
        ctx.beginPath();
        ctx.arc(sx, sy, r + 5, 0, Math.PI * 2);
        ctx.fillStyle = isSel ? "rgba(250, 204, 21, 0.25)" : "rgba(56, 189, 248, 0.2)";
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = isSel || isHov || impact.directAncestors.has(n.id) || impact.directDescendants.has(n.id) ? 2 : 1;
      ctx.strokeStyle = isSel ? "#fef08a" : isAnc ? "#fde68a" : isDesc ? "#bae6fd" : "rgba(15, 23, 42, 0.8)";
      ctx.stroke();

      const score = critMode === "structural" ? n.metrics.structuralCriticality : n.metrics.orchestrationCriticality;
      if (isSel || isHov || (hasSelection && (isAnc || isDesc)) || (!hasSelection && score >= 45) || zoom >= 1.35) {
        ctx.font = `${isSel || isHov ? "600 " : ""}10px ui-monospace, SFMono-Regular, Menlo, monospace`;
        ctx.fillStyle = isSel ? "#fef08a" : "#e2e8f0";
        ctx.fillText(n.metrics.label, sx + r + 4, sy + 3);
      }

      ctx.globalAlpha = 1;
    }

    projectedRef.current = projected;
  }, [layoutNodes, visibleIds, nodes, selectedId, hoveredId, impact, critMode, camTick]);

  const fitToView = () => {
    const canvas = canvasRef.current;
    const vis = layoutNodes.filter((n) => visibleIds.has(n.id));
    if (!canvas || !vis.length) return;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const n of vis) {
      minX = Math.min(minX, n.x - 20);
      maxX = Math.max(maxX, n.x + 20);
      minY = Math.min(minY, n.y - 20);
      maxY = Math.max(maxY, n.y + 20);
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
  }, [layoutNodes.length, domainFilter]);

  const hitTest = (clientX: number, clientY: number): string | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    let best: { id: string; d: number } | null = null;
    for (const p of projectedRef.current) {
      const d = Math.hypot(mx - p.sx, my - p.sy);
      if (d <= p.r + 5 && (!best || d < best.d)) best = { id: p.id, d };
    }
    return best?.id ?? null;
  };

  const hoveredMetrics = hoveredId ? metricsMap.get(hoveredId) : null;

  return (
    <div className="cm-canvas-wrap">
      <div className="cm-map-legend">
        <div className="cm-hm-controls">
          <button
            className={`hud-btn ${critMode === "structural" ? "on" : ""}`}
            onClick={() => setCritMode("structural")}
            title="Taille selon le fan-in : beaucoup de dépendants, risqué à modifier"
          >
            1. Criticité structurelle (fan-in)
          </button>
          <button
            className={`hud-btn ${critMode === "orchestration" ? "on" : ""}`}
            onClick={() => setCritMode("orchestration")}
            title="Taille selon le fan-out et les exports : coordonne beaucoup de modules"
          >
            2. Criticité d'orchestration (fan-out)
          </button>
        </div>

        {selectedId && (
          <div className="cm-fc-impact">
            <span className="cm-fc-anc">↑ {impact.ancestors.size} ancêtres</span>
            <span className="cm-fc-desc">↓ {impact.descendants.size} descendants</span>
            <button className="hud-btn" onClick={() => onSelect(null)}>
              Tout afficher
            </button>
          </div>
        )}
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
            Fan-in: {hoveredMetrics.fanIn}↙ · Fan-out: {hoveredMetrics.fanOut}↗ · Exports: {hoveredMetrics.exportCount}
          </span>
          <span>
            Structurelle: {hoveredMetrics.structuralCriticality}/100 · Orchestration:{" "}
            {hoveredMetrics.orchestrationCriticality}/100
          </span>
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
        Ambre = ancêtres · Cyan = descendants · Clic = impact sans recentrer · Double-clic = centrer
      </div>
    </div>
  );
}
