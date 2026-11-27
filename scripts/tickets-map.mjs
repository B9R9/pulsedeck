#!/usr/bin/env node
/**
 * Génère une carte analytique (console + HTML autonome) d'un fichier CSV de tickets.
 * Usage :
 *   node scripts/tickets-map.mjs [chemin/tickets.csv] [--out tickets-map.html] [--no-html]
 */

import fs from "node:fs";
import path from "node:path";

// ---------- Parsing CSV tolérant (RFC 4180, BOM, ';' ou ',') ----------

function parseCsv(text) {
  const src = text.replace(/^\uFEFF/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const delim = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const records = [];
  let row = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cur += '"';
          i++;
        } else q = false;
      } else cur += c;
    } else if (c === '"' && cur === "") q = true;
    else if (c === delim) {
      row.push(cur);
      cur = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cur);
      cur = "";
      records.push(row);
      row = [];
    } else cur += c;
  }
  if (cur !== "" || row.length) {
    row.push(cur);
    records.push(row);
  }
  const lines = records.filter((r) => !(r.length === 1 && r[0].trim() === ""));
  if (!lines.length) return [];
  const header = lines[0].map((h) => h.trim());
  return lines.slice(1).map((r) => {
    const o = {};
    header.forEach((h, i) => {
      if (h) o[h] = r[i] ?? "";
    });
    return o;
  });
}

const ALIASES = {
  id: ["id", "key", "ticket", "ticket_id", "number", "numero", "numéro"],
  type: ["type", "kind", "issue_type", "issuetype"],
  parent: ["parent", "parent_id", "epic"],
  title: ["title", "summary", "name", "titre"],
  description: ["description", "body", "details", "desc"],
  status: ["status", "state", "statut"],
  order: ["order", "position", "rank"],
  links: ["links", "liens"],
};

const normType = (v) => {
  const s = (v ?? "").trim().toLowerCase();
  if (["feature", "epic", "initiative"].includes(s)) return "feature";
  if (["cycle", "stage", "milestone", "étape", "etape"].includes(s)) return "cycle";
  if (["bug", "fix", "defect", "hotfix"].includes(s)) return "bug";
  return "pulse";
};

const normStatus = (v) => {
  const s = (v ?? "").trim().toLowerCase().replace(/[_-]/g, " ");
  if (["running", "in progress", "doing", "started", "en cours", "wip"].includes(s)) return "running";
  if (["review", "in review", "à valider", "a valider", "qa"].includes(s)) return "review";
  if (["done", "closed", "resolved", "terminé", "termine", "complete", "completed"].includes(s)) return "done";
  if (["failed", "échec", "echec", "blocked"].includes(s)) return "failed";
  return "todo";
};

const normLinkType = (raw) => {
  const s = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (["blocks", "depends_on", "related", "duplicate"].includes(s)) return s;
  if (s === "bloque" || s === "block") return "blocks";
  if (s === "depend" || s === "depends" || s === "dépend_de" || s === "depend_de") return "depends_on";
  if (s === "doublon" || s === "doublon_de" || s === "dup") return "duplicate";
  return "related";
};

function loadTickets(csvPath) {
  const raw = fs.readFileSync(csvPath, "utf8");
  const rows = parseCsv(raw);
  const parents = new Set();

  const normalized = rows.map((row) => {
    const out = {};
    const used = new Set();
    for (const [std, names] of Object.entries(ALIASES)) {
      const k = Object.keys(row).find((c) => !used.has(c) && names.includes(c.toLowerCase()));
      if (k !== undefined) {
        out[std] = row[k];
        used.add(k);
      }
    }
    const extraLinks = [];
    for (const lt of ["blocks", "depends_on", "related", "duplicate"]) {
      const k = Object.keys(row).find((c) => !used.has(c) && c.toLowerCase().replace(/\s+/g, "_") === lt);
      if (k !== undefined && row[k].trim()) {
        for (const id of row[k].split(/[;,\n]/).map((x) => x.trim()).filter(Boolean)) {
          extraLinks.push(`${lt}:${id}`);
        }
        used.add(k);
      }
    }
    out.links = [out.links, ...extraLinks].filter(Boolean).join(";");
    if ((out.parent ?? "").trim()) parents.add(out.parent.trim());
    return out;
  });

  return normalized.map((r, idx) => {
    const id = (r.id ?? "").trim() || `ROW-${idx + 1}`;
    const parent = (r.parent ?? "").trim() || null;
    const type = (r.type ?? "").trim() ? normType(r.type) : parents.has(id) ? (parent ? "cycle" : "feature") : "pulse";
    const links = { blocks: [], depends_on: [], related: [], duplicate: [] };
    for (const part of (r.links ?? "").split(/[;,\n]/).map((x) => x.trim()).filter(Boolean)) {
      const [a, b] = part.includes(":") ? part.split(":", 2) : ["related", part];
      const lt = normLinkType(a);
      const target = b.trim();
      if (target && !links[lt].includes(target)) links[lt].push(target);
    }
    return {
      id,
      type,
      parent,
      title: (r.title ?? "").trim() || "Sans titre",
      status: normStatus(r.status),
      order: Number(r.order) || idx + 1,
      links,
    };
  });
}

// ---------- Analyse ----------

function analyze(tickets) {
  const byId = new Map(tickets.map((t) => [t.id, t]));
  const children = new Map();
  for (const t of tickets) {
    if (t.parent && byId.has(t.parent)) {
      const arr = children.get(t.parent) ?? [];
      arr.push(t);
      children.set(t.parent, arr);
    }
  }

  const rootFeatureOf = (t) => {
    let cur = t;
    const seen = new Set();
    while (cur.parent && byId.has(cur.parent) && !seen.has(cur.id)) {
      seen.add(cur.id);
      cur = byId.get(cur.parent);
    }
    return cur;
  };

  const descendantsOf = (rootId) => {
    const out = [];
    const stack = [...(children.get(rootId) ?? [])];
    const seen = new Set();
    while (stack.length) {
      const cur = stack.shift();
      if (seen.has(cur.id)) continue;
      seen.add(cur.id);
      out.push(cur);
      for (const c of children.get(cur.id) ?? []) stack.push(c);
    }
    return out;
  };

  const features = tickets.filter((t) => t.type === "feature" || (!t.parent && (children.get(t.id)?.length ?? 0) > 0));
  const featureStats = features
    .map((f) => {
      const desc = descendantsOf(f.id);
      const leaves = desc.filter((t) => t.type === "pulse" || t.type === "bug");
      const cycles = desc.filter((t) => t.type === "cycle");
      const bugs = desc.filter((t) => t.type === "bug");
      const counts = { todo: 0, running: 0, review: 0, done: 0, failed: 0 };
      for (const t of desc) counts[t.status]++;
      const pct = leaves.length ? Math.round((leaves.filter((t) => t.status === "done").length / leaves.length) * 100) : 0;
      return {
        feature: f,
        total: desc.length,
        cycles: cycles.length,
        leaves: leaves.length,
        bugs: bugs.length,
        counts,
        pct,
        descendants: desc,
      };
    })
    .sort((a, b) => b.total - a.total);

  // Statistiques de liens : qui bloque le plus, qui est le plus bloqué, couplage inter-features.
  const blockPairs = new Set();
  const blocksCount = new Map();
  const blockedByCount = new Map();
  const crossFeatureLinks = [];
  const brokenLinks = [];
  const allEdges = [];

  const addBlockPair = (blockerId, blockedId) => {
    const key = `${blockerId}->${blockedId}`;
    if (blockPairs.has(key)) return;
    blockPairs.add(key);
    blocksCount.set(blockerId, (blocksCount.get(blockerId) ?? 0) + 1);
    blockedByCount.set(blockedId, (blockedByCount.get(blockedId) ?? 0) + 1);
  };

  for (const t of tickets) {
    for (const [lt, targets] of Object.entries(t.links)) {
      for (const targetId of targets) {
        const target = byId.get(targetId);
        if (!target) {
          brokenLinks.push({ from: t.id, type: lt, to: targetId });
          continue;
        }
        allEdges.push({ from: t.id, to: targetId, type: lt });
        if (lt === "blocks" && t.status !== "done") addBlockPair(t.id, targetId);
        if (lt === "depends_on" && target.status !== "done") addBlockPair(targetId, t.id);
        const fA = rootFeatureOf(t).id;
        const fB = rootFeatureOf(target).id;
        if (fA !== fB) {
          crossFeatureLinks.push({ fromFeature: fA, toFeature: fB, from: t.id, to: targetId, type: lt });
        }
      }
    }
  }

  const topBlockers = [...blocksCount.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([id, count]) => ({ ticket: byId.get(id), count }));

  const orphans = tickets.filter((t) => t.parent && !byId.has(t.parent));
  const standalone = tickets.filter((t) => !t.parent && t.type !== "feature" && (children.get(t.id)?.length ?? 0) === 0);
  const byStatus = { todo: 0, running: 0, review: 0, done: 0, failed: 0 };
  const byType = { feature: 0, cycle: 0, pulse: 0, bug: 0 };
  for (const t of tickets) {
    byStatus[t.status]++;
    byType[t.type]++;
  }

  return {
    total: tickets.length,
    byStatus,
    byType,
    featureStats,
    topBlockers,
    blockedCount: blockedByCount.size,
    crossFeatureLinks,
    brokenLinks,
    orphans,
    standalone,
    allEdges,
  };
}

// ---------- Affichage Console ----------

function printReport(csvPath, analysis) {
  const bar = (done, total, w = 16) => {
    if (!total) return "░".repeat(w);
    const n = Math.round((done / total) * w);
    return "█".repeat(n) + "░".repeat(w - n);
  };
  console.log(`\n═══ CARTE DES TICKETS · ${csvPath} ═══\n`);
  console.log(
    `Total : ${analysis.total} tickets  (Features: ${analysis.byType.feature} · Cycles: ${analysis.byType.cycle} · Pulses: ${analysis.byType.pulse} · Fix: ${analysis.byType.bug})`,
  );
  console.log(
    `Statuts : ✓ ${analysis.byStatus.done} terminés · ▶ ${analysis.byStatus.running} en cours · ◎ ${analysis.byStatus.review} à valider · ○ ${analysis.byStatus.todo} à faire · ✕ ${analysis.byStatus.failed} en échec\n`,
  );

  console.log("── Classement des Features (par volume de tickets) ──");
  if (!analysis.featureStats.length) {
    console.log("  (Aucune feature détectée)");
  } else {
    for (const fs of analysis.featureStats) {
      const done = fs.counts.done;
      console.log(
        `  ${fs.feature.id.padEnd(10)} ${fs.feature.title.slice(0, 34).padEnd(35)} ${String(fs.total).padStart(3)} tickets (${fs.cycles} cycles, ${fs.bugs} fix)  ${bar(done, fs.total)} ${String(fs.pct).padStart(3)}%`,
      );
    }
  }

  console.log("\n── Points d'attention & Liens ──");
  if (analysis.topBlockers.length) {
    console.log("  Tickets les plus bloquants :");
    for (const b of analysis.topBlockers.slice(0, 5)) {
      console.log(`    ⛔ ${b.ticket.id} (${b.ticket.title}) → bloque ${b.count} ticket(s)`);
    }
  } else {
    console.log("  ✓ Aucun goulot de blocage actif détecté.");
  }
  console.log(`  Tickets actuellement bloqués : ${analysis.blockedCount}`);
  console.log(`  Liens inter-features         : ${analysis.crossFeatureLinks.length}`);
  if (analysis.orphans.length) console.log(`  ⚠ Parents introuvables       : ${analysis.orphans.map((t) => t.id).join(", ")}`);
  if (analysis.brokenLinks.length)
    console.log(`  ⚠ Liens cassés               : ${analysis.brokenLinks.map((l) => `${l.from}→${l.to}`).join(", ")}`);
  if (analysis.standalone.length) console.log(`  ℹ Tickets sans parent        : ${analysis.standalone.length}`);
  console.log("");
}

// ---------- Génération HTML autonome ----------

function buildHtml(csvPath, tickets, analysis) {
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const dataJson = JSON.stringify({ tickets, analysis });

  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8" />
<title>Carte des tickets — ${esc(path.basename(csvPath))}</title>
<style>
  :root {
    --bg: #050816; --panel: #0b1030; --line: rgba(196,212,255,0.16);
    --text: #e8edff; --muted: #7f8bbd; --accent: #4d7cff;
    --ok: #2fe0a6; --wait: #c860ff; --fail: #ff7438; --active: #ff2e4f;
    --mono: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Inter", sans-serif; background: var(--bg); color: var(--text); padding: 24px; }
  h1, h2 { font-family: var(--mono); font-weight: 500; letter-spacing: 0.12em; text-transform: uppercase; margin: 0 0 12px; }
  h1 { font-size: 16px; color: var(--accent); }
  h2 { font-size: 12px; color: var(--muted); margin-top: 24px; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin: 16px 0 24px; }
  .kpi { background: var(--panel); border: 1px solid var(--line); padding: 14px; border-radius: 6px; }
  .kpi .v { font-size: 26px; font-weight: 600; font-family: var(--mono); }
  .kpi .l { font-size: 11px; color: var(--muted); margin-top: 4px; }
  .treemap { display: flex; flex-wrap: wrap; gap: 10px; }
  .fcard { background: var(--panel); border: 1px solid var(--line); border-radius: 6px; padding: 14px; display: flex; flex-direction: column; gap: 8px; min-width: 220px; }
  .fhead { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
  .fid { font-family: var(--mono); font-size: 11px; color: var(--accent); }
  .ftitle { font-weight: 600; font-size: 14px; }
  .fcount { font-family: var(--mono); font-size: 12px; color: var(--text); }
  .bar { height: 6px; background: rgba(255,255,255,0.08); border-radius: 3px; overflow: hidden; display: flex; }
  .bar > i { display: block; height: 100%; }
  .s-done { background: var(--ok); } .s-running { background: var(--accent); }
  .s-review { background: var(--wait); } .s-failed { background: var(--fail); } .s-todo { background: rgba(255,255,255,0.15); }
  .chips { display: flex; flex-wrap: wrap; gap: 4px; }
  .pill { font-family: var(--mono); font-size: 10px; padding: 2px 6px; border-radius: 3px; border: 1px solid var(--line); cursor: default; }
  .pill.done { border-color: var(--ok); color: var(--ok); }
  .pill.running { border-color: var(--accent); color: #fff; background: rgba(77,124,255,0.2); }
  .pill.failed { border-color: var(--fail); color: var(--fail); }
  .pill.review { border-color: var(--wait); color: var(--wait); }
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-top: 20px; }
  @media (max-width: 900px) { .grid2 { grid-template-columns: 1fr; } }
  .box { background: var(--panel); border: 1px solid var(--line); border-radius: 6px; padding: 14px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--line); }
  th { font-family: var(--mono); font-size: 10px; color: var(--muted); text-transform: uppercase; }
  .tag { font-family: var(--mono); font-size: 10px; padding: 1px 5px; border-radius: 3px; border: 1px solid var(--line); }
  .tag.blocks { color: var(--fail); border-color: var(--fail); }
  .tag.depends_on { color: var(--wait); border-color: var(--wait); }
</style>
</head>
<body>
  <h1>Carte des tickets · ${esc(path.basename(csvPath))}</h1>
  <div id="app"></div>
  <script>
    const DATA = ${dataJson};
    const { tickets, analysis } = DATA;
    const topF = analysis.featureStats[0];
    const maxTotal = Math.max(...analysis.featureStats.map(f => f.total), 1);

    const kpis = [
      { v: analysis.total, l: "Tickets au total" },
      { v: analysis.featureStats.length, l: "Features" },
      { v: topF ? topF.feature.id + " (" + topF.total + ")" : "—", l: "Feature la plus chargée" },
      { v: analysis.blockedCount, l: "Tickets bloqués" },
      { v: analysis.crossFeatureLinks.length, l: "Liens inter-features" },
      { v: analysis.brokenLinks.length + analysis.orphans.length, l: "Anomalies (orphelins / cassés)" },
    ];

    const app = document.getElementById("app");
    app.innerHTML = \`
      <div class="kpis">\${kpis.map(k => \`<div class="kpi"><div class="v">\${k.v}</div><div class="l">\${k.l}</div></div>\`).join("")}</div>
      <h2>Carte proportionnelle des features (taille = nombre de tickets)</h2>
      <div class="treemap">
        \${analysis.featureStats.map(fs => {
          const flex = Math.max(1, Math.round((fs.total / maxTotal) * 6));
          const t = Math.max(fs.total, 1);
          return \`
            <div class="fcard" style="flex: \${flex} 1 240px">
              <div class="fhead">
                <div><span class="fid">\${fs.feature.id}</span> <span class="ftitle">\${fs.feature.title}</span></div>
                <span class="fcount">\${fs.total} tickets · \${fs.pct}%</span>
              </div>
              <div class="bar">
                <i class="s-done" style="width:\${(fs.counts.done/t)*100}%"></i>
                <i class="s-running" style="width:\${(fs.counts.running/t)*100}%"></i>
                <i class="s-review" style="width:\${(fs.counts.review/t)*100}%"></i>
                <i class="s-failed" style="width:\${(fs.counts.failed/t)*100}%"></i>
                <i class="s-todo" style="width:\${(fs.counts.todo/t)*100}%"></i>
              </div>
              <div style="font-size:11px;color:var(--muted)">\${fs.cycles} cycles · \${fs.leaves} pulses/fix (\${fs.bugs} fix)</div>
              <div class="chips">
                \${fs.descendants.slice(0, 24).map(d => \`<span class="pill \${d.status}" title="\${d.id} · \${d.title} (\${d.status})">\${d.id}</span>\`).join("")}
                \${fs.descendants.length > 24 ? \`<span class="pill">+\${fs.descendants.length - 24}</span>\` : ""}
              </div>
            </div>\`;
        }).join("")}
      </div>
      <div class="grid2">
        <div class="box">
          <h2>Goulots d'étranglement (tickets les plus bloquants)</h2>
          \${analysis.topBlockers.length ? \`<table><tr><th>Ticket</th><th>Titre</th><th>Bloque</th></tr>\${
            analysis.topBlockers.map(b => \`<tr><td>\${b.ticket.id}</td><td>\${b.ticket.title}</td><td><span class="tag blocks">\${b.count} ticket(s)</span></td></tr>\`).join("")
          }</table>\` : '<div style="color:var(--muted)">Aucun blocage actif.</div>'}
        </div>
        <div class="box">
          <h2>Liens inter-features</h2>
          \${analysis.crossFeatureLinks.length ? \`<table><tr><th>Source</th><th>Lien</th><th>Cible</th></tr>\${
            analysis.crossFeatureLinks.slice(0, 20).map(l => \`<tr><td>\${l.from} (\${l.fromFeature})</td><td><span class="tag \${l.type}">\${l.type}</span></td><td>\${l.to} (\${l.toFeature})</td></tr>\`).join("")
          }</table>\` : '<div style="color:var(--muted)">Aucun lien entre features distinctes.</div>'}
        </div>
      </div>
    \`;
  </script>
</body>
</html>`;
}

// ---------- Point d'entrée ----------

const args = process.argv.slice(2);
let csvArg = null;
let outArg = "tickets-map.html";
let noHtml = false;

for (let i = 0; i < args.length; i++) {
  if (args[i] === "--out" && args[i + 1]) outArg = args[++i];
  else if (args[i] === "--no-html") noHtml = true;
  else if (args[i] === "-h" || args[i] === "--help") {
    console.log("Usage: node scripts/tickets-map.mjs [chemin/tickets.csv] [--out tickets-map.html] [--no-html]");
    process.exit(0);
  } else if (!csvArg) csvArg = args[i];
}

const candidates = csvArg
  ? [csvArg]
  : [".pulsesdeck/tickets/tickets.csv", ".pulsedeck/tickets/tickets.csv", "docs/tickets.csv", "tickets.csv"];

const found = candidates.find((p) => fs.existsSync(p) && fs.statSync(p).isFile());
if (!found) {
  console.error("Aucun fichier CSV trouvé. Passez le chemin en argument : node scripts/tickets-map.mjs <fichier.csv>");
  process.exit(1);
}

const tickets = loadTickets(found);
const analysis = analyze(tickets);
printReport(found, analysis);

if (!noHtml) {
  fs.writeFileSync(outArg, buildHtml(found, tickets, analysis), "utf8");
  console.log(`Carte HTML générée : ${path.resolve(outArg)}\n`);
}
