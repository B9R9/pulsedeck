export interface GraphFunctionLike {
  line: number;
  calls: string[];
  lines?: number;
  complexity?: number;
  sensitiveTags?: string[];
}

export interface GraphNodeLike {
  lang?: string;
  exports?: string[];
  imports?: string[];
  importedBy?: string[];
  functions?: Record<string, GraphFunctionLike>;
}

export interface FileMetrics {
  id: string;
  label: string;
  domain: string;
  fanIn: number;
  fanOut: number;
  exportCount: number;
  fnCount: number;
  complexity: number;
  lines: number;
  sensitiveTags: string[];
  /** 0..100 score: high fan-in means breaking this file breaks many dependents. */
  structuralCriticality: number;
  /** 0..100 score: high fan-out / entry-point / public surface orchestration. */
  orchestrationCriticality: number;
  isEntryPoint: boolean;
}

export const DOMAIN_PALETTE = [
  "#38bdf8",
  "#a78bfa",
  "#4ade80",
  "#f59e0b",
  "#f472b6",
  "#2dd4bf",
  "#facc15",
  "#fb7185",
];

export function domainOf(file: string): string {
  const parts = file.split("/");
  return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : parts[0];
}

export function buildDomainColorMap(files: string[]): Map<string, string> {
  const domains = Array.from(new Set(files.map(domainOf))).sort();
  const map = new Map<string, string>();
  domains.forEach((d, i) => map.set(d, DOMAIN_PALETTE[i % DOMAIN_PALETTE.length]));
  return map;
}

export function computeFileMetrics(nodes: Record<string, GraphNodeLike>): Map<string, FileMetrics> {
  const entries = Object.entries(nodes);
  const raw = entries.map(([id, node]) => {
    const fns = Object.values(node.functions ?? {});
    const fanIn = node.importedBy?.length ?? 0;
    const fanOut = node.imports?.length ?? 0;
    const exportCount = node.exports?.length ?? 0;
    const fnCount = fns.length;
    const complexity = fns.reduce((acc, f) => acc + (f.complexity ?? 1), 0);
    const lines = fns.reduce((acc, f) => acc + (f.lines ?? 12), 0) || fnCount * 12 || 20;
    const tagSet = new Set<string>();
    for (const f of fns) {
      for (const t of f.sensitiveTags ?? []) tagSet.add(t);
    }
    const isEntryPoint = fanIn === 0 && fanOut > 0;
    const structRaw = fanIn * 3 + Math.min(exportCount, 10) * 0.5;
    const orchRaw = fanOut * 2.4 + exportCount * 0.8 + (isEntryPoint ? 4 : 0) + Math.min(fnCount, 15) * 0.4;
    return {
      id,
      label: id.split("/").pop() ?? id,
      domain: domainOf(id),
      fanIn,
      fanOut,
      exportCount,
      fnCount,
      complexity,
      lines,
      sensitiveTags: Array.from(tagSet),
      isEntryPoint,
      structRaw,
      orchRaw,
    };
  });

  const maxStruct = Math.max(1, ...raw.map((r) => r.structRaw));
  const maxOrch = Math.max(1, ...raw.map((r) => r.orchRaw));

  const map = new Map<string, FileMetrics>();
  for (const r of raw) {
    map.set(r.id, {
      id: r.id,
      label: r.label,
      domain: r.domain,
      fanIn: r.fanIn,
      fanOut: r.fanOut,
      exportCount: r.exportCount,
      fnCount: r.fnCount,
      complexity: r.complexity,
      lines: r.lines,
      sensitiveTags: r.sensitiveTags,
      isEntryPoint: r.isEntryPoint,
      structuralCriticality: Math.round((r.structRaw / maxStruct) * 100),
      orchestrationCriticality: Math.round((r.orchRaw / maxOrch) * 100),
    });
  }
  return map;
}

export interface CycleAnalysis {
  /** Nodes belonging to any cycle of length >= 2 (or self-loop). */
  cycleNodes: Set<string>;
  /** Directed edges "from->to" belonging to a strongly connected component of size >= 2. */
  cycleEdges: Set<string>;
  /** List of SCCs with size >= 2. */
  sccs: string[][];
}

/** Tarjan's strongly connected components to detect import cycles. */
export function findImportCycles(nodes: Record<string, GraphNodeLike>): CycleAnalysis {
  const ids = Object.keys(nodes);
  let index = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const sccs: string[][] = [];

  const strongConnect = (v: string) => {
    indices.set(v, index);
    lowlink.set(v, index);
    index++;
    stack.push(v);
    onStack.add(v);

    for (const w of nodes[v]?.imports ?? []) {
      if (!nodes[w]) continue;
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const comp: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        comp.push(w);
      } while (w !== v);
      if (comp.length >= 2) {
        sccs.push(comp);
      }
    }
  };

  for (const id of ids) {
    if (!indices.has(id)) strongConnect(id);
  }

  const cycleNodes = new Set<string>();
  const nodeScc = new Map<string, number>();
  sccs.forEach((comp, idx) => {
    for (const id of comp) {
      cycleNodes.add(id);
      nodeScc.set(id, idx);
    }
  });

  const cycleEdges = new Set<string>();
  for (const id of cycleNodes) {
    const sccIdx = nodeScc.get(id);
    for (const imp of nodes[id]?.imports ?? []) {
      if (nodeScc.get(imp) === sccIdx) {
        cycleEdges.add(`${id}->${imp}`);
      }
    }
  }

  return { cycleNodes, cycleEdges, sccs };
}

export interface DagLayerResult {
  /** Layer index: 0 = bottom foundations (no local imports), higher = UI / entry points. */
  layerOf: Map<string, number>;
  maxLayer: number;
  /** Edges going "the wrong way" (from lower/same layer to higher/same layer). */
  reverseEdges: Set<string>;
}

/**
 * Assigns architectural layers bottom-up:
 * - Layer 0: pure foundations (0 local imports)
 * - Layer k: 1 + max(layer(dependency)) on the condensed DAG.
 * Any edge where layer(from) <= layer(to) is flagged as an import "à contresens" (cycle or upward).
 */
export function computeDagLayers(nodes: Record<string, GraphNodeLike>): DagLayerResult {
  const { sccs } = findImportCycles(nodes);
  const ids = Object.keys(nodes);
  const compOf = new Map<string, number>();
  const compMembers = new Map<number, string[]>();

  let nextComp = 0;
  for (const comp of sccs) {
    const cid = nextComp++;
    compMembers.set(cid, comp);
    for (const id of comp) compOf.set(id, cid);
  }
  for (const id of ids) {
    if (!compOf.has(id)) {
      const cid = nextComp++;
      compOf.set(id, cid);
      compMembers.set(cid, [id]);
    }
  }

  // Condensed DAG adjacency: comp -> Set<depComp>
  const compDeps = new Map<number, Set<number>>();
  for (let c = 0; c < nextComp; c++) compDeps.set(c, new Set());
  for (const id of ids) {
    const cFrom = compOf.get(id)!;
    for (const imp of nodes[id]?.imports ?? []) {
      if (!nodes[imp]) continue;
      const cTo = compOf.get(imp)!;
      if (cFrom !== cTo) compDeps.get(cFrom)!.add(cTo);
    }
  }

  const compLayer = new Map<number, number>();
  const visiting = new Set<number>();

  const getLayer = (c: number): number => {
    if (compLayer.has(c)) return compLayer.get(c)!;
    if (visiting.has(c)) return 0;
    visiting.add(c);
    let maxDep = -1;
    for (const dep of compDeps.get(c) ?? []) {
      maxDep = Math.max(maxDep, getLayer(dep));
    }
    visiting.delete(c);
    const lvl = maxDep + 1;
    compLayer.set(c, lvl);
    return lvl;
  };

  let maxLayer = 0;
  const layerOf = new Map<string, number>();
  for (let c = 0; c < nextComp; c++) {
    const lvl = getLayer(c);
    maxLayer = Math.max(maxLayer, lvl);
    for (const id of compMembers.get(c) ?? []) {
      layerOf.set(id, lvl);
    }
  }

  const reverseEdges = new Set<string>();
  for (const id of ids) {
    const lFrom = layerOf.get(id) ?? 0;
    for (const imp of nodes[id]?.imports ?? []) {
      if (!nodes[imp]) continue;
      const lTo = layerOf.get(imp) ?? 0;
      if (lFrom <= lTo) {
        reverseEdges.add(`${id}->${imp}`);
      }
    }
  }

  return { layerOf, maxLayer, reverseEdges };
}

export interface ImpactSets {
  /** Direct callers (distance 1). */
  directAncestors: Set<string>;
  /** All transitive callers (excluding selectedId). */
  ancestors: Set<string>;
  /** Direct dependencies (distance 1). */
  directDescendants: Set<string>;
  /** All transitive dependencies (excluding selectedId). */
  descendants: Set<string>;
}

/** BFS for ancestors (importedBy) and descendants (imports) for Focus + Contexte. */
export function computeImpactSets(
  nodes: Record<string, GraphNodeLike>,
  selectedId: string | null,
): ImpactSets {
  const directAncestors = new Set<string>();
  const ancestors = new Set<string>();
  const directDescendants = new Set<string>();
  const descendants = new Set<string>();

  if (!selectedId || !nodes[selectedId]) {
    return { directAncestors, ancestors, directDescendants, descendants };
  }

  for (const by of nodes[selectedId].importedBy ?? []) {
    if (nodes[by]) directAncestors.add(by);
  }
  for (const imp of nodes[selectedId].imports ?? []) {
    if (nodes[imp]) directDescendants.add(imp);
  }

  const qUp = [selectedId];
  while (qUp.length) {
    const cur = qUp.shift()!;
    for (const by of nodes[cur]?.importedBy ?? []) {
      if (!nodes[by] || by === selectedId || ancestors.has(by)) continue;
      ancestors.add(by);
      qUp.push(by);
    }
  }

  const qDown = [selectedId];
  while (qDown.length) {
    const cur = qDown.shift()!;
    for (const imp of nodes[cur]?.imports ?? []) {
      if (!nodes[imp] || imp === selectedId || descendants.has(imp)) continue;
      descendants.add(imp);
      qDown.push(imp);
    }
  }

  return { directAncestors, ancestors, directDescendants, descendants };
}

export interface TreemapItem<T> {
  data: T;
  value: number;
}

export interface TreemapRect<T> {
  data: T;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Simple slice-and-dice / binary-split squarified treemap that is deterministic and clean. */
export function layoutTreemap<T>(
  items: TreemapItem<T>[],
  x: number,
  y: number,
  w: number,
  h: number,
): TreemapRect<T>[] {
  const valid = items
    .filter((i) => i.value > 0)
    .sort((a, b) => b.value - a.value);
  if (!valid.length || w <= 0 || h <= 0) return [];

  const result: TreemapRect<T>[] = [];

  const split = (list: TreemapItem<T>[], rx: number, ry: number, rw: number, rh: number) => {
    if (list.length === 0) return;
    if (list.length === 1) {
      result.push({ data: list[0].data, x: rx, y: ry, w: rw, h: rh });
      return;
    }
    const total = list.reduce((s, it) => s + it.value, 0);
    if (total <= 0) return;

    // Split into two balanced halves by cumulative value
    let acc = 0;
    let splitIdx = 1;
    const half = total / 2;
    for (let i = 0; i < list.length - 1; i++) {
      acc += list[i].value;
      splitIdx = i + 1;
      if (acc >= half) break;
    }

    const left = list.slice(0, splitIdx);
    const right = list.slice(splitIdx);
    const leftRatio = left.reduce((s, it) => s + it.value, 0) / total;

    if (rw >= rh) {
      const lw = rw * leftRatio;
      split(left, rx, ry, lw, rh);
      split(right, rx + lw, ry, rw - lw, rh);
    } else {
      const lh = rh * leftRatio;
      split(left, rx, ry, rw, lh);
      split(right, rx, ry + lh, rw, rh - lh);
    }
  };

  split(valid, x, y, w, h);
  return result;
}
