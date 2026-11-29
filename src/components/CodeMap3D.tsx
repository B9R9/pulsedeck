import { useEffect, useMemo, useRef, useState } from "react";

export interface Map3DNodeInput {
  imports?: string[];
  importedBy?: string[];
}

interface Node3D {
  id: string;
  label: string;
  domain: string;
  color: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  degree: number;
}

interface Props {
  nodes: Record<string, Map3DNodeInput>;
  selectedId: string | null;
  filter: string;
  domainFilter: string;
  onSelect: (id: string | null) => void;
}

const DOMAIN_PALETTE = [
  "#38bdf8",
  "#a78bfa",
  "#4ade80",
  "#f59e0b",
  "#f472b6",
  "#2dd4bf",
  "#facc15",
  "#fb7185",
];

function domainOf(file: string): string {
  const parts = file.split("/");
  return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : parts[0];
}

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function CodeMap3D({ nodes, selectedId, filter, domainFilter, onSelect }: Props) {
  const [autoRotate, setAutoRotate] = useState(true);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const camRef = useRef({ rotX: 0.25, rotY: 0.4, zoom: 1.0 });
  const dragRef = useRef<{ active: boolean; x: number; y: number; moved: boolean }>({
    active: false,
    x: 0,
    y: 0,
    moved: false,
  });
  const projectedRef = useRef<{ id: string; sx: number; sy: number; r: number; z: number }[]>([]);

  const nodes3D = useMemo<Node3D[]>(() => {
    const files = Object.keys(nodes).sort();
    if (!files.length) return [];
    const domains = Array.from(new Set(files.map(domainOf))).sort();
    const domainColor = new Map<string, string>();
    const domainCenter = new Map<string, { cx: number; cy: number; cz: number }>();

    domains.forEach((d, idx) => {
      domainColor.set(d, DOMAIN_PALETTE[idx % DOMAIN_PALETTE.length]);
      const phi = Math.acos(1 - (2 * (idx + 0.5)) / Math.max(1, domains.length));
      const theta = Math.PI * (1 + Math.sqrt(5)) * idx;
      const R = domains.length <= 1 ? 0 : 150;
      domainCenter.set(d, {
        cx: R * Math.sin(phi) * Math.cos(theta),
        cy: R * Math.sin(phi) * Math.sin(theta),
        cz: R * Math.cos(phi),
      });
    });

    return files.map((file) => {
      const n = nodes[file];
      const d = domainOf(file);
      const c = domainCenter.get(d)!;
      const spread = 95;
      const ox = ((hashStr(file) % 1000) / 1000 - 0.5) * 2 * spread;
      const oy = ((hashStr(file + ":y") % 1000) / 1000 - 0.5) * 2 * spread;
      const oz = ((hashStr(file + ":z") % 1000) / 1000 - 0.5) * 2 * spread;
      const degree = (n.imports?.length ?? 0) + (n.importedBy?.length ?? 0);
      return {
        id: file,
        label: file.split("/").pop() ?? file,
        domain: d,
        color: domainColor.get(d)!,
        x: c.cx + ox,
        y: c.cy + oy,
        z: c.cz + oz,
        radius: Math.min(13, 4.2 + Math.sqrt(degree) * 1.6),
        degree,
      };
    });
  }, [nodes]);

  const visibleIds = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const set = new Set<string>();
    for (const n of nodes3D) {
      if (domainFilter !== "all" && n.domain !== domainFilter) continue;
      if (q && !n.id.toLowerCase().includes(q)) continue;
      set.add(n.id);
    }
    return set;
  }, [nodes3D, filter, domainFilter]);

  const neighborIds = useMemo(() => {
    if (!selectedId || !nodes[selectedId]) return new Set<string>();
    const node = nodes[selectedId];
    return new Set<string>([...(node.imports ?? []), ...(node.importedBy ?? [])]);
  }, [selectedId, nodes]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let raf = 0;

    const render = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(100, Math.floor(rect.width));
      const h = Math.max(100, Math.floor(rect.height));
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      if (autoRotate && !dragRef.current.active) {
        camRef.current.rotY += 0.0022;
      }

      const { rotX, rotY, zoom } = camRef.current;
      const cosY = Math.cos(rotY);
      const sinY = Math.sin(rotY);
      const cosX = Math.cos(rotX);
      const sinX = Math.sin(rotX);
      const fov = 560 * zoom;
      const camDist = 520;

      const proj = new Map<string, { sx: number; sy: number; z: number; scale: number; node: Node3D }>();
      for (const n of nodes3D) {
        if (!visibleIds.has(n.id)) continue;
        const x1 = n.x * cosY - n.z * sinY;
        const z1 = n.x * sinY + n.z * cosY;
        const y2 = n.y * cosX - z1 * sinX;
        const z2 = n.y * sinX + z1 * cosX;
        const depth = camDist + z2;
        if (depth <= 40) continue;
        const scale = fov / depth;
        proj.set(n.id, { sx: w / 2 + x1 * scale, sy: h / 2 + y2 * scale, z: z2, scale, node: n });
      }

      for (const n of nodes3D) {
        const a = proj.get(n.id);
        if (!a) continue;
        for (const target of nodes[n.id]?.imports ?? []) {
          const b = proj.get(target);
          if (!b) continue;
          const isHighlight = selectedId && (n.id === selectedId || target === selectedId);
          if (selectedId && !isHighlight) {
            ctx.strokeStyle = "rgba(148, 163, 184, 0.06)";
            ctx.lineWidth = 0.7;
          } else if (isHighlight) {
            ctx.strokeStyle = n.id === selectedId ? "rgba(56, 189, 248, 0.75)" : "rgba(245, 158, 11, 0.75)";
            ctx.lineWidth = 1.6;
          } else {
            ctx.strokeStyle = "rgba(148, 163, 184, 0.16)";
            ctx.lineWidth = 0.9;
          }
          ctx.beginPath();
          ctx.moveTo(a.sx, a.sy);
          ctx.lineTo(b.sx, b.sy);
          ctx.stroke();
        }
      }

      const sorted = Array.from(proj.values()).sort((a, b) => b.z - a.z);
      const hitList: { id: string; sx: number; sy: number; r: number; z: number }[] = [];

      for (const p of sorted) {
        const r = Math.max(2.5, p.node.radius * p.scale * 0.9);
        const isSel = p.node.id === selectedId;
        const isNeighbor = neighborIds.has(p.node.id);
        const dimmed = Boolean(selectedId && !isSel && !isNeighbor);

        ctx.globalAlpha = dimmed ? 0.22 : Math.min(1, Math.max(0.45, 0.95 - p.z / 700));
        ctx.fillStyle = p.node.color;
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, isSel ? r * 1.35 : r, 0, Math.PI * 2);
        ctx.fill();

        if (isSel || isNeighbor) {
          ctx.strokeStyle = isSel ? "#ffffff" : "#f59e0b";
          ctx.lineWidth = isSel ? 2 : 1.2;
          ctx.stroke();
        }

        if (isSel || isNeighbor || p.node.degree >= 5 || (sorted.length <= 50 && p.scale > 0.95)) {
          ctx.fillStyle = isSel ? "#ffffff" : "rgba(226, 232, 240, 0.88)";
          ctx.font = `${isSel ? "600 " : ""}10px ui-monospace, SFMono-Regular, Menlo, monospace`;
          ctx.fillText(p.node.label, p.sx + r + 4, p.sy + 3);
        }
        ctx.globalAlpha = 1;
        hitList.push({ id: p.node.id, sx: p.sx, sy: p.sy, r: r + 4, z: p.z });
      }

      projectedRef.current = hitList.reverse();
      raf = requestAnimationFrame(render);
    };

    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, [nodes, nodes3D, visibleIds, selectedId, neighborIds, autoRotate]);

  return (
    <div className="cm-canvas-wrap">
      <canvas
        ref={canvasRef}
        className="cm-canvas"
        onPointerDown={(e) => {
          dragRef.current = { active: true, x: e.clientX, y: e.clientY, moved: false };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!dragRef.current.active) return;
          const dx = e.clientX - dragRef.current.x;
          const dy = e.clientY - dragRef.current.y;
          if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragRef.current.moved = true;
          camRef.current.rotY += dx * 0.006;
          camRef.current.rotX = Math.max(-1.4, Math.min(1.4, camRef.current.rotX + dy * 0.006));
          dragRef.current.x = e.clientX;
          dragRef.current.y = e.clientY;
        }}
        onPointerUp={(e) => {
          const wasMoved = dragRef.current.moved;
          dragRef.current.active = false;
          if (wasMoved) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const mx = e.clientX - rect.left;
          const my = e.clientY - rect.top;
          const hit = projectedRef.current.find((p) => (p.sx - mx) ** 2 + (p.sy - my) ** 2 <= p.r ** 2);
          onSelect(hit ? hit.id : null);
        }}
        onWheel={(e) => {
          e.preventDefault();
          const factor = e.deltaY > 0 ? 0.92 : 1.08;
          camRef.current.zoom = Math.max(0.35, Math.min(3.2, camRef.current.zoom * factor));
        }}
      />
      <div className="cm-3d-controls">
        <button className={`hud-btn ${autoRotate ? "on" : ""}`} onClick={() => setAutoRotate(!autoRotate)}>
          {autoRotate ? "❚❚ ROTATION" : "▶ ROTATION"}
        </button>
        <button className="hud-btn" onClick={() => { camRef.current = { rotX: 0.25, rotY: 0.4, zoom: 1.0 }; }}>
          ⌖ RESET
        </button>
      </div>
      <div className="cm-hint">Glisser : tourner · Molette : zoom · Clic : inspecter un nœud</div>
    </div>
  );
}
