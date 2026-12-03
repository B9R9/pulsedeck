// CSV (RFC 4180) : guillemets, virgules et retours à la ligne dans les champs, BOM, séparateur « ; » toléré en lecture.

export interface CsvTable {
  header: string[];
  rows: Record<string, string>[];
}

export function parseCsv(text: string): CsvTable {
  const src = text.replace(/^﻿/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const delim = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const records: string[][] = [];
  let row: string[] = [];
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
  if (!lines.length) return { header: [], rows: [] };
  const header = lines[0].map((h) => h.trim());
  const rows = lines.slice(1).map((r) => {
    const o: Record<string, string> = {};
    header.forEach((h, i) => {
      if (h) o[h] = r[i] ?? "";
    });
    return o;
  });
  return { header, rows };
}

const esc = (v: string) => (/[",\n\r]/.test(v) || /^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export function toCsv(header: string[], rows: Record<string, string>[]): string {
  return [header.map(esc).join(","), ...rows.map((r) => header.map((h) => esc(r[h] ?? "")).join(","))].join("\n") + "\n";
}

// ---------- colonnes ----------

export const STD_COLS = ["id", "type", "parent", "title", "description", "status", "order", "links", "cause", "workflow", "created", "updated"] as const;

/** Noms de colonnes acceptés en lecture pour un fichier existant (tout est ramené aux colonnes standard à l'écriture). */
const ALIASES: Record<string, string[]> = {
  id: ["id", "key", "ticket", "ticket_id", "number", "numero", "numéro"],
  type: ["type", "kind", "issue_type", "issuetype"],
  parent: ["parent", "parent_id", "epic"],
  title: ["title", "summary", "name", "titre"],
  description: ["description", "body", "details", "desc"],
  status: ["status", "state", "statut"],
  order: ["order", "position", "rank"],
  links: ["links", "liens"],
  cause: ["cause"],
  workflow: ["workflow"],
  created: ["created", "created_at", "date"],
  updated: ["updated", "updated_at"],
};

/** Ramène les clés d'une ligne aux colonnes standard ; les colonnes inconnues sont conservées telles quelles. */
export function normalizeRow(row: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  const used = new Set<string>();
  for (const [std, names] of Object.entries(ALIASES)) {
    const key = Object.keys(row).find((k) => !used.has(k) && names.includes(k.toLowerCase()));
    if (key !== undefined) {
      out[std] = row[key];
      used.add(key);
    }
  }
  // Colonnes de liens dédiées (blocks, depends_on, related, duplicate) → fusionnées dans `links`.
  const extraLinks: string[] = [];
  for (const lt of ["blocks", "depends_on", "related", "duplicate"] as const) {
    const key = Object.keys(row).find((k) => !used.has(k) && k.toLowerCase().replace(/\s+/g, "_") === lt);
    if (key !== undefined) {
      const val = row[key].trim();
      if (val) {
        for (const id of val.split(/[;,\n]/).map((x) => x.trim()).filter(Boolean)) {
          extraLinks.push(`${lt}:${id}`);
        }
      }
      used.add(key);
    }
  }
  if (extraLinks.length) {
    out.links = [out.links, ...extraLinks].filter(Boolean).join(";");
  }
  for (const [k, v] of Object.entries(row)) if (!used.has(k)) out[k] = v;
  return out;
}

export function normalizeHeader(header: string[]): string[] {
  const std = new Set<string>(STD_COLS);
  const extras = header.filter((h) => h && !Object.values(ALIASES).some((names) => names.includes(h.toLowerCase())));
  return [...STD_COLS, ...extras.filter((h) => !std.has(h))];
}

export function normType(v: string): "feature" | "cycle" | "pulse" | "bug" {
  const s = v.trim().toLowerCase();
  if (["feature", "epic", "initiative"].includes(s)) return "feature";
  if (["cycle", "stage", "milestone", "étape", "etape"].includes(s)) return "cycle";
  if (["bug", "fix", "defect", "hotfix"].includes(s)) return "bug";
  return "pulse";
}

export function normStatus(v: string): "todo" | "running" | "testing" | "done" | "failed" {
  const s = v.trim().toLowerCase().replace(/[_-]/g, " ");
  if (["running", "in progress", "doing", "started", "en cours", "wip"].includes(s)) return "running";
  if (["testing", "test", "à tester", "a tester", "review", "in review", "à valider", "a valider", "qa"].includes(s)) return "testing";
  if (["done", "closed", "resolved", "terminé", "termine", "complete", "completed"].includes(s)) return "done";
  if (["failed", "échec", "echec", "blocked"].includes(s)) return "failed";
  return "todo";
}
