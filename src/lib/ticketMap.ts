import type { LinkType, Status, Ticket } from "./types";
import { LINK_LABELS, LINK_TYPES, isLeaf } from "./types";

export interface FeatureStat {
  feature: Ticket;
  total: number;
  cycles: number;
  leaves: number;
  bugs: number;
  counts: Record<Status, number>;
  pct: number;
  descendants: Ticket[];
}

export interface TicketMapAnalysis {
  total: number;
  byStatus: Record<Status, number>;
  featureStats: FeatureStat[];
  topBlockers: { ticket: Ticket; count: number }[];
  blockedCount: number;
  crossFeatureLinks: { fromFeature: string; toFeature: string; from: string; to: string; type: LinkType }[];
  brokenLinks: { from: string; type: LinkType; to: string }[];
  orphans: Ticket[];
}

export function analyzeTickets(tickets: Ticket[]): TicketMapAnalysis {
  const byId = new Map(tickets.map((t) => [t.id, t]));
  const children = new Map<string, Ticket[]>();
  for (const t of tickets) {
    if (t.parent && byId.has(t.parent)) {
      const arr = children.get(t.parent) ?? [];
      arr.push(t);
      children.set(t.parent, arr);
    }
  }

  const rootFeatureOf = (t: Ticket) => {
    let cur = t;
    const seen = new Set<string>();
    while (cur.parent && byId.has(cur.parent) && !seen.has(cur.id)) {
      seen.add(cur.id);
      cur = byId.get(cur.parent)!;
    }
    return cur;
  };

  const descendantsOf = (rootId: string): Ticket[] => {
    const out: Ticket[] = [];
    const stack = [...(children.get(rootId) ?? [])];
    const seen = new Set<string>();
    while (stack.length) {
      const cur = stack.shift()!;
      if (seen.has(cur.id)) continue;
      seen.add(cur.id);
      out.push(cur);
      for (const c of children.get(cur.id) ?? []) stack.push(c);
    }
    return out;
  };

  const features = tickets.filter((t) => t.type === "feature" || (!t.parent && (children.get(t.id)?.length ?? 0) > 0));
  const featureStats: FeatureStat[] = features
    .map((f) => {
      const desc = descendantsOf(f.id);
      const leaves = desc.filter(isLeaf);
      const counts: Record<Status, number> = { todo: 0, running: 0, testing: 0, done: 0, failed: 0 };
      for (const t of desc) counts[t.status]++;
      const pct = leaves.length ? Math.round((leaves.filter((t) => t.status === "done").length / leaves.length) * 100) : 0;
      return {
        feature: f,
        total: desc.length,
        cycles: desc.filter((t) => t.type === "cycle").length,
        leaves: leaves.length,
        bugs: desc.filter((t) => t.type === "bug").length,
        counts,
        pct,
        descendants: desc,
      };
    })
    .sort((a, b) => b.total - a.total);

  const blockPairs = new Set<string>();
  const blocksCount = new Map<string, number>();
  const blockedByCount = new Map<string, number>();
  const crossFeatureLinks: TicketMapAnalysis["crossFeatureLinks"] = [];
  const brokenLinks: TicketMapAnalysis["brokenLinks"] = [];

  const addBlockPair = (blockerId: string, blockedId: string) => {
    const key = `${blockerId}->${blockedId}`;
    if (blockPairs.has(key)) return;
    blockPairs.add(key);
    blocksCount.set(blockerId, (blocksCount.get(blockerId) ?? 0) + 1);
    blockedByCount.set(blockedId, (blockedByCount.get(blockedId) ?? 0) + 1);
  };

  for (const t of tickets) {
    for (const lt of LINK_TYPES) {
      for (const targetId of t.links[lt] ?? []) {
        const target = byId.get(targetId);
        if (!target) {
          brokenLinks.push({ from: t.id, type: lt, to: targetId });
          continue;
        }
        if (lt === "blocks" && t.status !== "done") addBlockPair(t.id, targetId);
        if (lt === "depends_on" && target.status !== "done") addBlockPair(targetId, t.id);
        const fA = rootFeatureOf(t).id;
        const fB = rootFeatureOf(target).id;
        if (fA !== fB) crossFeatureLinks.push({ fromFeature: fA, toFeature: fB, from: t.id, to: targetId, type: lt });
      }
    }
  }

  const topBlockers = [...blocksCount.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([id, count]) => ({ ticket: byId.get(id)!, count }));

  const byStatus: Record<Status, number> = { todo: 0, running: 0, testing: 0, done: 0, failed: 0 };
  for (const t of tickets) byStatus[t.status]++;

  return {
    total: tickets.length,
    byStatus,
    featureStats,
    topBlockers,
    blockedCount: blockedByCount.size,
    crossFeatureLinks,
    brokenLinks,
    orphans: tickets.filter((t) => t.parent && !byId.has(t.parent)),
  };
}

export function exportTicketMapHtml(projectName: string, analysis: TicketMapAnalysis): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const maxTotal = Math.max(...analysis.featureStats.map((f) => f.total), 1);
  const topF = analysis.featureStats[0];
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8" /><title>Carte des tickets — ${esc(projectName)}</title>
<style>
  :root{--bg:#050816;--panel:#0b1030;--line:rgba(196,212,255,.16);--text:#e8edff;--muted:#7f8bbd;--accent:#4d7cff;--ok:#2fe0a6;--wait:#c860ff;--fail:#ff7438;--mono:ui-monospace,Menlo,monospace}
  *{box-sizing:border-box}body{margin:0;font-family:-apple-system,sans-serif;background:var(--bg);color:var(--text);padding:24px}
  h1,h2{font-family:var(--mono);font-weight:500;letter-spacing:.12em;text-transform:uppercase;margin:0 0 12px}
  h1{font-size:16px;color:var(--accent)}h2{font-size:12px;color:var(--muted);margin-top:24px}
  .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin:16px 0 24px}
  .kpi,.box,.fcard{background:var(--panel);border:1px solid var(--line);border-radius:6px;padding:14px}
  .kpi .v{font-size:24px;font-weight:600;font-family:var(--mono)}.kpi .l{font-size:11px;color:var(--muted);margin-top:4px}
  .treemap{display:flex;flex-wrap:wrap;gap:10px}.fhead{display:flex;justify-content:space-between;gap:8px;margin-bottom:8px}
  .bar{height:6px;background:rgba(255,255,255,.08);border-radius:3px;overflow:hidden;display:flex;margin-bottom:8px}
  .bar i{display:block;height:100%}.s-done{background:var(--ok)}.s-running{background:var(--accent)}.s-review{background:var(--wait)}.s-failed{background:var(--fail)}.s-todo{background:rgba(255,255,255,.15)}
  .grid2{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:20px}
  table{width:100%;border-collapse:collapse;font-size:12px}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line)}
</style></head><body>
<h1>Carte des tickets · ${esc(projectName)}</h1>
<div class="kpis">
  <div class="kpi"><div class="v">${analysis.total}</div><div class="l">Tickets</div></div>
  <div class="kpi"><div class="v">${analysis.featureStats.length}</div><div class="l">Features</div></div>
  <div class="kpi"><div class="v">${topF ? `${esc(topF.feature.id)} (${topF.total})` : "—"}</div><div class="l">Feature la plus chargée</div></div>
  <div class="kpi"><div class="v">${analysis.blockedCount}</div><div class="l">Tickets bloqués</div></div>
  <div class="kpi"><div class="v">${analysis.crossFeatureLinks.length}</div><div class="l">Liens inter-features</div></div>
</div>
<h2>Carte proportionnelle des features</h2>
<div class="treemap">
${analysis.featureStats
  .map((fs) => {
    const flex = Math.max(1, Math.round((fs.total / maxTotal) * 6));
    const t = Math.max(fs.total, 1);
    return `<div class="fcard" style="flex:${flex} 1 240px"><div class="fhead"><strong>${esc(fs.feature.id)} · ${esc(fs.feature.title)}</strong><span>${fs.total} tickets · ${fs.pct}%</span></div><div class="bar"><i class="s-done" style="width:${(fs.counts.done / t) * 100}%"></i><i class="s-running" style="width:${(fs.counts.running / t) * 100}%"></i><i class="s-review" style="width:${(fs.counts.testing / t) * 100}%"></i><i class="s-failed" style="width:${(fs.counts.failed / t) * 100}%"></i><i class="s-todo" style="width:${(fs.counts.todo / t) * 100}%"></i></div><div style="font-size:11px;color:var(--muted)">${fs.cycles} cycles · ${fs.leaves} pulses/fix (${fs.bugs} fix)</div></div>`;
  })
  .join("")}
</div>
<div class="grid2">
  <div class="box"><h2>Tickets les plus bloquants</h2><table><tr><th>Ticket</th><th>Titre</th><th>Bloque</th></tr>${analysis.topBlockers.map((b) => `<tr><td>${esc(b.ticket.id)}</td><td>${esc(b.ticket.title)}</td><td>${b.count}</td></tr>`).join("")}</table></div>
  <div class="box"><h2>Liens inter-features</h2><table><tr><th>Source</th><th>Lien</th><th>Cible</th></tr>${analysis.crossFeatureLinks.map((l) => `<tr><td>${esc(l.from)}</td><td>${esc(LINK_LABELS[l.type])}</td><td>${esc(l.to)}</td></tr>`).join("")}</table></div>
</div>
</body></html>`;
}
