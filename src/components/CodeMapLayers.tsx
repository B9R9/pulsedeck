import { useMemo, useState } from "react";
import {
  buildDomainColorMap,
  computeDagLayers,
  computeFileMetrics,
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

interface PositionedNode {
  id: string;
  metrics: FileMetrics;
  color: string;
  layer: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export function CodeMapLayers({ nodes, selectedId, filter, domainFilter, onSelect }: Props) {
  const [onlyReverse, setOnlyReverse] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);

  const metricsMap = useMemo(() => computeFileMetrics(nodes), [nodes]);
  const dag = useMemo(() => computeDagLayers(nodes), [nodes]);

  const { laidOut, edges, width, height, reverseCount, maxLayer } = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const allIds = Object.keys(nodes).sort();
    const domainColors = buildDomainColorMap(allIds);

    const visible = allIds.filter((id) => {
      const m = metricsMap.get(id)!;
      if (domainFilter !== "all" && m.domain !== domainFilter) return false;
      if (q && !id.toLowerCase().includes(q)) return false;
      return true;
    });

    const visibleSet = new Set(visible);

    // Group by layer (bottom = 0, top = maxLayer)
    const byLayer = new Map<number, string[]>();
    let topLayer = 0;
    for (const id of visible) {
      const l = dag.layerOf.get(id) ?? 0;
      topLayer = Math.max(topLayer, l);
      if (!byLayer.has(l)) byLayer.set(l, []);
      byLayer.get(l)!.push(id);
    }

    // Sort within each layer by domain then fanIn desc
    for (const [, list] of byLayer) {
      list.sort((a, b) => {
        const ma = metricsMap.get(a)!;
        const mb = metricsMap.get(b)!;
        return ma.domain.localeCompare(mb.domain) || mb.fanIn - ma.fanIn || a.localeCompare(b);
      });
    }

    const nodeW = 148;
    const nodeH = 34;
    const gapX = 16;
    const gapY = 74;
    const padLeft = 110;
    const padTop = 36;
    const maxCols = Math.max(1, ...Array.from(byLayer.values()).map((l) => l.length));
    const totalW = Math.max(680, padLeft + maxCols * (nodeW + gapX) + 40);
    const totalH = Math.max(380, padTop + (topLayer + 1) * (nodeH + gapY) + 30);

    const posMap = new Map<string, PositionedNode>();
    const laidOutList: PositionedNode[] = [];

    for (let l = 0; l <= topLayer; l++) {
      const list = byLayer.get(l) ?? [];
      // Top layer at top (y small), layer 0 at bottom (y large)
      const rowIdx = topLayer - l;
      const y = padTop + rowIdx * (nodeH + gapY);
      const rowWidth = list.length * nodeW + Math.max(0, list.length - 1) * gapX;
      const startX = padLeft + Math.max(0, (totalW - padLeft - 40 - rowWidth) / 2);

      list.forEach((id, idx) => {
        const m = metricsMap.get(id)!;
        const p: PositionedNode = {
          id,
          metrics: m,
          color: domainColors.get(m.domain) ?? "#38bdf8",
          layer: l,
          x: startX + idx * (nodeW + gapX),
          y,
          w: nodeW,
          h: nodeH,
        };
        posMap.set(id, p);
        laidOutList.push(p);
      });
    }

    const edgeList: { from: PositionedNode; to: PositionedNode; isReverse: boolean }[] = [];
    let revCount = 0;
    for (const id of visible) {
      const from = posMap.get(id);
      if (!from) continue;
      for (const imp of nodes[id]?.imports ?? []) {
        if (!visibleSet.has(imp)) continue;
        const to = posMap.get(imp);
        if (!to) continue;
        const isReverse = dag.reverseEdges.has(`${id}->${imp}`);
        if (isReverse) revCount++;
        if (onlyReverse && !isReverse) continue;
        edgeList.push({ from, to, isReverse });
      }
    }

    return {
      laidOut: laidOutList,
      edges: edgeList,
      width: totalW,
      height: totalH,
      reverseCount: revCount,
      maxLayer: topLayer,
    };
  }, [nodes, metricsMap, dag, filter, domainFilter, onlyReverse]);

  const activeId = hoveredId ?? selectedId;

  const layerLabel = (l: number) => {
    if (l === 0) return "C0 · Fondations";
    if (l === maxLayer && maxLayer > 0) return `C${l} · Entrées / UI`;
    return `C${l} · Couche ${l}`;
  };

  return (
    <div className="cm-layers-wrap">
      <div className="cm-map-legend">
        <span>
          <b>Couches DAG</b> : bas (fondations) → haut (UI / entrées) · plus un nœud est bas et relié, plus il est structurant
        </span>
        <div className="cm-hm-controls">
          <button
            className={`hud-btn ${onlyReverse ? "on" : ""}`}
            onClick={() => setOnlyReverse((v) => !v)}
            title="Afficher uniquement les imports à contresens (cycle ou remontée de couche)"
          >
            ⚠ Contresens ({reverseCount})
          </button>
          <button className="hud-btn" onClick={() => setZoom((z) => Math.max(0.45, +(z - 0.15).toFixed(2)))} title="Dézoomer">
            −
          </button>
          <button className="hud-btn" onClick={() => setZoom(1)} title="Réinitialiser le zoom">
            {Math.round(zoom * 100)}%
          </button>
          <button className="hud-btn" onClick={() => setZoom((z) => Math.min(1.6, +(z + 0.15).toFixed(2)))} title="Zoomer">
            +
          </button>
        </div>
      </div>

      <div className="cm-layers-scroll">
        <svg
          width={width * zoom}
          height={height * zoom}
          viewBox={`0 0 ${width} ${height}`}
          className="cm-layers-svg"
        >
          <defs>
            <marker id="arrow-down" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="rgba(56, 189, 248, 0.55)" />
            </marker>
            <marker id="arrow-rev" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#fb7185" />
            </marker>
          </defs>

          {/* Layer bands */}
          {Array.from({ length: maxLayer + 1 }, (_, l) => {
            const rowIdx = maxLayer - l;
            const y = 36 + rowIdx * (34 + 74);
            return (
              <g key={`band-${l}`}>
                <line x1={12} y1={y - 14} x2={width - 12} y2={y - 14} stroke="rgba(148, 163, 184, 0.12)" strokeDasharray="3 4" />
                <text x={14} y={y + 20} className="cm-layer-lbl">
                  {layerLabel(l)}
                </text>
              </g>
            );
          })}

          {/* Edges */}
          {edges.map(({ from, to, isReverse }, idx) => {
            const isFocus = activeId ? from.id === activeId || to.id === activeId : false;
            const dimmed = Boolean(activeId && !isFocus && !isReverse);
            const x1 = from.x + from.w / 2;
            const y1 = from.y + (from.y < to.y ? from.h : 0);
            const x2 = to.x + to.w / 2;
            const y2 = to.y + (from.y < to.y ? 0 : to.h);
            const dy = Math.max(24, Math.abs(y2 - y1) * 0.48);
            const c1y = from.y < to.y ? y1 + dy : y1 - dy;
            const c2y = from.y < to.y ? y2 - dy : y2 + dy;
            const d = `M ${x1} ${y1} C ${x1} ${c1y}, ${x2} ${c2y}, ${x2} ${y2}`;

            return (
              <path
                key={`${from.id}->${to.id}:${idx}`}
                d={d}
                fill="none"
                stroke={isReverse ? "#fb7185" : isFocus ? "#38bdf8" : "rgba(148, 163, 184, 0.25)"}
                strokeWidth={isReverse ? 1.8 : isFocus ? 1.7 : 1}
                strokeDasharray={isReverse ? "5 3" : undefined}
                opacity={dimmed ? 0.15 : isReverse || isFocus ? 0.95 : 0.65}
                markerEnd={isReverse ? "url(#arrow-rev)" : isFocus ? "url(#arrow-down)" : undefined}
              />
            );
          })}

          {/* Nodes */}
          {laidOut.map((n) => {
            const isSel = n.id === selectedId;
            const isHov = n.id === hoveredId;
            const isLinked =
              activeId &&
              (n.id === activeId ||
                nodes[activeId]?.imports?.includes(n.id) ||
                nodes[activeId]?.importedBy?.includes(n.id));
            const dimmed = Boolean(activeId && !isLinked);

            return (
              <g
                key={n.id}
                transform={`translate(${n.x}, ${n.y})`}
                onClick={() => onSelect(n.id)}
                onMouseEnter={() => setHoveredId(n.id)}
                onMouseLeave={() => setHoveredId(null)}
                style={{ cursor: "pointer", opacity: dimmed ? 0.25 : 1 }}
              >
                <rect
                  width={n.w}
                  height={n.h}
                  rx={4}
                  fill={isSel ? "rgba(250, 204, 21, 0.14)" : "rgba(15, 23, 42, 0.86)"}
                  stroke={isSel ? "#facc15" : isHov ? "#38bdf8" : n.color}
                  strokeWidth={isSel || isHov ? 2 : 1.2}
                />
                <rect width={4} height={n.h} rx={2} fill={n.color} />
                <text x={10} y={14} className="cm-layer-node-title">
                  {n.metrics.label.length > 18 ? n.metrics.label.slice(0, 17) + "…" : n.metrics.label}
                </text>
                <text x={10} y={27} className="cm-layer-node-meta">
                  {n.metrics.fanIn}↙ {n.metrics.fanOut}↗ · C{n.metrics.complexity}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
