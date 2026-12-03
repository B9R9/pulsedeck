import { useMemo, useState } from "react";
import {
  computeFileMetrics,
  layoutTreemap,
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

type SizeMetric = "lines" | "functions" | "fanIn";
type HeatMetric = "structural" | "orchestration" | "complexity" | "sensitive";

function heatColor(ratio: number): string {
  const t = Math.max(0, Math.min(1, ratio));
  if (t < 0.35) {
    // Cool slate -> cyan
    const k = t / 0.35;
    const r = Math.round(22 + k * (14 - 22));
    const g = Math.round(38 + k * (116 - 38));
    const b = Math.round(64 + k * (144 - 64));
    return `rgb(${r} ${g} ${b})`;
  }
  if (t < 0.7) {
    // Cyan -> amber
    const k = (t - 0.35) / 0.35;
    const r = Math.round(14 + k * (217 - 14));
    const g = Math.round(116 + k * (119 - 116));
    const b = Math.round(144 + k * (6 - 144));
    return `rgb(${r} ${g} ${b})`;
  }
  // Amber -> crimson
  const k = (t - 0.7) / 0.3;
  const r = Math.round(217 + k * (225 - 217));
  const g = Math.round(119 + k * (29 - 119));
  const b = Math.round(6 + k * (72 - 6));
  return `rgb(${r} ${g} ${b})`;
}

export function CodeMapHeatmap({ nodes, selectedId, filter, domainFilter, onSelect }: Props) {
  const [sizeMetric, setSizeMetric] = useState<SizeMetric>("lines");
  const [heatMetric, setHeatMetric] = useState<HeatMetric>("structural");
  const [hovered, setHovered] = useState<FileMetrics | null>(null);

  const metricsMap = useMemo(() => computeFileMetrics(nodes), [nodes]);

  const domainRects = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const byDomain = new Map<string, FileMetrics[]>();

    for (const m of metricsMap.values()) {
      if (domainFilter !== "all" && m.domain !== domainFilter) continue;
      if (q && !m.id.toLowerCase().includes(q)) continue;
      if (!byDomain.has(m.domain)) byDomain.set(m.domain, []);
      byDomain.get(m.domain)!.push(m);
    }

    const sizeVal = (m: FileMetrics) => {
      if (sizeMetric === "functions") return Math.max(1, m.fnCount);
      if (sizeMetric === "fanIn") return Math.max(1, m.fanIn + 1);
      return Math.max(15, m.lines);
    };

    const domItems = Array.from(byDomain.entries()).map(([domain, files]) => ({
      data: { domain, files },
      value: files.reduce((s, f) => s + sizeVal(f), 0),
    }));

    const domLayout = layoutTreemap(domItems, 0, 0, 100, 100);

    const maxComplexity = Math.max(1, ...Array.from(metricsMap.values()).map((m) => m.complexity));

    const heatRatio = (m: FileMetrics) => {
      if (heatMetric === "orchestration") return m.orchestrationCriticality / 100;
      if (heatMetric === "complexity") return Math.min(1, m.complexity / Math.max(10, maxComplexity * 0.6));
      if (heatMetric === "sensitive") {
        if (m.sensitiveTags.length > 0) return Math.min(1, 0.55 + m.sensitiveTags.length * 0.2);
        return Math.min(0.3, m.complexity / Math.max(20, maxComplexity));
      }
      return m.structuralCriticality / 100;
    };

    return domLayout.map((dr) => {
      const fileItems = dr.data.files.map((f) => ({ data: f, value: sizeVal(f) }));
      const fileLayout = layoutTreemap(fileItems, 0, 0, 100, 100).map((fr) => ({
        ...fr,
        ratio: heatRatio(fr.data),
      }));
      return {
        domain: dr.data.domain,
        x: dr.x,
        y: dr.y,
        w: dr.w,
        h: dr.h,
        files: fileLayout,
      };
    });
  }, [metricsMap, filter, domainFilter, sizeMetric, heatMetric]);

  return (
    <div className="cm-heatmap-wrap">
      <div className="cm-map-legend">
        <div className="cm-hm-controls">
          <label>
            Surface :
            <select className="cm-select" value={sizeMetric} onChange={(e) => setSizeMetric(e.target.value as SizeMetric)}>
              <option value="lines">Lignes de code</option>
              <option value="functions">Nb fonctions</option>
              <option value="fanIn">Fan-in (appels entrants)</option>
            </select>
          </label>
          <label>
            Chaleur :
            <select className="cm-select" value={heatMetric} onChange={(e) => setHeatMetric(e.target.value as HeatMetric)}>
              <option value="structural">Criticité structurelle (fan-in)</option>
              <option value="orchestration">Criticité d'orchestration (fan-out)</option>
              <option value="complexity">Complexité cyclomatique</option>
              <option value="sensitive">Zones sensibles (tags)</option>
            </select>
          </label>
        </div>
        <div className="cm-hm-scale">
          <span>Faible</span>
          <i className="cm-hm-grad" />
          <span>Critique</span>
        </div>
      </div>

      <div className="cm-treemap-stage">
        {domainRects.map((dom) => (
          <div
            key={dom.domain}
            className="cm-tm-domain"
            style={{
              left: `${dom.x}%`,
              top: `${dom.y}%`,
              width: `${dom.w}%`,
              height: `${dom.h}%`,
            }}
          >
            <div className="cm-tm-dom-title">{dom.domain}</div>
            <div className="cm-tm-dom-body">
              {dom.files.map((f) => {
                const m = f.data;
                const isSel = m.id === selectedId;
                return (
                  <button
                    key={m.id}
                    className={`cm-tm-cell ${isSel ? "on" : ""}`}
                    style={{
                      left: `${f.x}%`,
                      top: `${f.y}%`,
                      width: `${f.w}%`,
                      height: `${f.h}%`,
                      background: heatColor(f.ratio),
                    }}
                    onClick={() => onSelect(m.id)}
                    onMouseEnter={() => setHovered(m)}
                    onMouseLeave={() => setHovered(null)}
                    title={`${m.id} · Fan-in ${m.fanIn} · Fan-out ${m.fanOut} · C:${m.complexity}`}
                  >
                    <span className="cm-tm-lbl">{m.label}</span>
                    <span className="cm-tm-sub">
                      {m.fanIn}↙ · C{m.complexity}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {hovered && (
        <div className="cm-tooltip">
          <b>{hovered.id}</b>
          <span>
            Fan-in: {hovered.fanIn}↙ · Fan-out: {hovered.fanOut}↗ · Fonctions: {hovered.fnCount} · Complexité: {hovered.complexity}
          </span>
          <span>
            Struct: {hovered.structuralCriticality}/100 · Orch: {hovered.orchestrationCriticality}/100
            {hovered.sensitiveTags.length > 0 ? ` · 🛡 ${hovered.sensitiveTags.join(", ")}` : ""}
          </span>
        </div>
      )}
    </div>
  );
}
