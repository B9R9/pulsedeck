#!/usr/bin/env node
// Rattrape `.pulsesdeck/token-ledger.json` depuis les logs bruts `.pulsesdeck/logs/sessions/*.jsonl` :
//  - ajoute les sessions absentes du ledger (ex. lancées avant l'enregistrement systématique) ;
//  - corrige la raison d'échec des entrées en échec (vraie erreur AGY_ERROR / result.error au lieu du texte de réponse).
// Usage : node scripts/backfill-ledger.mjs [--dry]
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const dir = path.join(root, ".pulsesdeck/logs/sessions");
const ledgerPath = path.join(root, ".pulsesdeck/token-ledger.json");
const dry = process.argv.includes("--dry");

const ledger = fs.existsSync(ledgerPath) ? JSON.parse(fs.readFileSync(ledgerPath, "utf8")) : [];
const bySid = new Map(ledger.map((e) => [(e.sessionId ?? "").slice(0, 8), e]));

function parse(lines) {
  const out = {
    engine: "—", model: undefined, status: null, error: null, usage: null, dur: null, cost: undefined,
    toolCount: 0, bashCount: 0, duplicateReads: 0, peakContextTokens: 0,
  };
  const readPaths = new Set();
  for (const l of lines) {
    let j;
    try { j = JSON.parse(l); } catch { continue; }
    if (j.event === "step_update" || j.event === "result" || j.event === "init") out.engine = "agy";
    else if (j.type === "system" || j.type === "assistant") out.engine = "claude";
    if (j.type === "system" && typeof j.model === "string") out.model = j.model;
    if (j.event === "step_update") {
      const u = j.step_update;
      const ctx = Number(u?.usage?.cache_read_tokens) || 0;
      if (ctx > out.peakContextTokens) out.peakContextTokens = ctx;
      if (u?.step_type === "tool" && u?.state === "DONE") {
        out.toolCount++;
        const name = String(u.tool_name ?? "");
        if (name === "run_command" || name === "Bash") out.bashCount++;
        if (name === "read_file" || name === "view_file" || name === "Read") {
          const p = String(u.tool_info?.parameters?.Path ?? u.tool_info?.parameters?.file_path ?? "").trim();
          const s = u.tool_info?.parameters?.StartLine ?? "";
          const e = u.tool_info?.parameters?.EndLine ?? "";
          if (p) { const k = `${p}:${s}-${e}`; if (readPaths.has(k)) out.duplicateReads++; else readPaths.add(k); }
        }
      }
    } else if (j.type === "assistant") {
      const ctx = Number(j?.message?.usage?.cache_read_input_tokens) || 0;
      if (ctx > out.peakContextTokens) out.peakContextTokens = ctx;
      for (const c of j?.message?.content ?? []) {
        if (c?.type !== "tool_use") continue;
        out.toolCount++;
        if (c.name === "Bash" || c.name === "run_command") out.bashCount++;
        if (c.name === "Read" || c.name === "read_file") {
          const p = String(c.input?.file_path ?? c.input?.Path ?? "").trim();
          const s = c.input?.StartLine ?? c.input?.offset ?? "";
          const e = c.input?.EndLine ?? c.input?.limit ?? "";
          if (p) { const k = `${p}:${s}-${e}`; if (readPaths.has(k)) out.duplicateReads++; else readPaths.add(k); }
        }
      }
    }
    if (j.type === "stderr" && typeof j.text === "string" && j.text.includes("AGY_ERROR")) {
      try {
        const m = j.text.match(/AGY_ERROR:\s*(\{.*\})/s);
        if (m) out.error = JSON.parse(m[1]).short_error ?? out.error;
      } catch { /* ignore */ }
    }
    if (j.event === "result" && j.result) {
      const r = j.result;
      out.status = r.status ?? "SUCCESS";
      out.dur = r.duration_seconds ?? null;
      out.usage = r.usage ?? null;
      if (r.status && r.status !== "SUCCESS") out.error ||= r.error || r.response || String(r.status);
      if (typeof r.model === "string") out.model = r.model;
    } else if (j.type === "result") {
      out.status = j.is_error ? "ERROR" : "SUCCESS";
      out.dur = typeof j.duration_ms === "number" ? j.duration_ms / 1000 : null;
      out.usage = j.usage ?? null;
      out.cost = j.total_cost_usd;
      if (j.is_error) out.error ||= String(j.result ?? "Erreur retournée par l'agent");
    }
  }
  return out;
}

let added = 0;
let repaired = 0;
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".jsonl")).sort()) {
  const m = f.match(/^(\d{4}-\d{2}-\d{2})-(.+)-([a-f0-9]{8})\.jsonl$/);
  if (!m) continue;
  const [, day, ticketId, sid8] = m;
  const lines = fs.readFileSync(path.join(dir, f), "utf8").split("\n").filter(Boolean);
  const p = parse(lines);
  const existing = bySid.get(sid8);
  const failed = p.status ? p.status !== "SUCCESS" : true;
  const reason = failed ? (p.error ?? "Session interrompue (STOP manuel ou signal), sans résultat final.").slice(0, 300) : undefined;
  if (existing) {
    if (!existing.ok && reason && existing.errorReason !== reason) {
      existing.errorReason = reason;
      repaired++;
    }
    if (outToolChanged(existing, p)) {
      existing.toolCount = p.toolCount;
      existing.bashCount = p.bashCount;
      existing.duplicateReads = p.duplicateReads;
      existing.peakContextTokens = p.peakContextTokens;
      repaired++;
    }
    continue;
  }
  const u = p.usage ?? {};
  const inT = u.input_tokens ?? u.inputTokens ?? 0;
  const outT = (u.output_tokens ?? 0) + (u.thinking_tokens ?? 0);
  const cache = (u.cache_read_tokens ?? u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
  ledger.push({
    id: `backfill-${sid8}`,
    ts: new Date(`${day}T00:00:00.000Z`).toISOString(),
    project: path.basename(root),
    source: "session",
    action: "session:backfill",
    ticketId,
    engine: p.engine,
    model: p.model,
    durationSec: p.dur ? Math.round(p.dur) : undefined,
    sessionId: sid8,
    ok: !failed,
    errorReason: reason,
    inputTokens: inT,
    outputTokens: outT,
    cacheReadTokens: cache,
    cacheCreationTokens: 0,
    totalTokens: inT + outT + cache,
    costUsd: p.cost,
    exact: !!p.usage,
    toolCount: p.toolCount,
    bashCount: p.bashCount,
    duplicateReads: p.duplicateReads,
    peakContextTokens: p.peakContextTokens,
  });
  added++;
}

function outToolChanged(e, p) {
  return e.toolCount !== p.toolCount || e.bashCount !== p.bashCount || e.duplicateReads !== p.duplicateReads || e.peakContextTokens !== p.peakContextTokens;
}

console.log(`${added} entrée(s) ajoutée(s), ${repaired} raison(s) d'échec corrigée(s)${dry ? " (dry-run, rien écrit)" : ""}.`);
if (!dry && (added || repaired)) fs.writeFileSync(ledgerPath, JSON.stringify(ledger, null, 2) + "\n");
