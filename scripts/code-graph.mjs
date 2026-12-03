#!/usr/bin/env node
/**
 * Génère un graphe de dépendances persistant (fichiers + fonctions/symboles + liens)
 * et calcule les cercles de proximité (P1 / P2 / P3 / P4) sans consommer de tokens LLM.
 *
 * Usages :
 *   node scripts/code-graph.mjs                              # Met à jour .pulsesdeck/code-graph.json
 *   node scripts/code-graph.mjs --full                       # Force une ré-analyse complète
 *   node scripts/code-graph.mjs --around src/lib/vault.ts    # Affiche P1/P2/P3 autour d'un fichier
 *   node scripts/code-graph.mjs --query "ticket"             # Cherche les nœuds matchant "ticket" + P1/P2/P3
 *   node scripts/code-graph.mjs --ticket-block src/a.ts      # Génère le bloc Markdown pour un ticket
 *   node scripts/code-graph.mjs --json                       # Sortie JSON pour --around / --query
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

let ts = null;
try {
  const mod = await import("typescript");
  ts = mod.default ?? mod;
} catch {
  try {
    const localTs = path.join(process.cwd(), "node_modules", "typescript", "lib", "typescript.js");
    if (fs.existsSync(localTs)) {
      const mod = await import(pathToFileURL(localTs).href);
      ts = mod.default ?? mod;
    }
  } catch {
    ts = null;
  }
}

const ROOT = process.cwd();
const DEFAULT_OUT = path.join(ROOT, ".pulsesdeck", "code-graph.json");
const IGNORE_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "target",
  ".tauri",
  ".pulsesdeck",
  ".gemini",
  ".claude",
  ".agents",
]);
const TS_EXTS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);
const RS_EXTS = new Set([".rs"]);

function parseArgs(argv) {
  const args = {
    out: DEFAULT_OUT,
    full: false,
    json: false,
    depth: 2,
    around: [],
    query: "",
    ticketBlock: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--out" && argv[i + 1]) args.out = path.resolve(ROOT, argv[++i]);
    else if (a === "--full") args.full = true;
    else if (a === "--json") args.json = true;
    else if (a === "--ticket-block") args.ticketBlock = true;
    else if (a === "--depth" && argv[i + 1]) args.depth = Math.max(1, Number(argv[++i]) || 2);
    else if (a === "--around" && argv[i + 1]) args.around.push(...argv[++i].split(",").map((s) => s.trim()).filter(Boolean));
    else if (a === "--query" && argv[i + 1]) args.query = argv[++i].trim();
  }
  return args;
}

function gitHeadSha() {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

function listSourceFiles(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      listSourceFiles(full, acc);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name);
      if (TS_EXTS.has(ext) || RS_EXTS.has(ext)) {
        acc.push(path.relative(ROOT, full).replace(/\\/g, "/"));
      }
    }
  }
  return acc.sort();
}

function sha1(content) {
  return crypto.createHash("sha1").update(content).digest("hex").slice(0, 12);
}

function resolveImport(fromRel, spec, allFilesSet) {
  if (!spec.startsWith(".")) return null;
  const baseDir = path.posix.dirname(fromRel);
  const raw = path.posix.normalize(path.posix.join(baseDir, spec));
  const candidates = [
    raw,
    ...Array.from(TS_EXTS).map((ext) => raw + ext),
    ...Array.from(TS_EXTS).map((ext) => path.posix.join(raw, `index${ext}`)),
  ];
  // Gère les imports TS avec extension .js pointant vers .ts
  if (raw.endsWith(".js") || raw.endsWith(".mjs")) {
    const stem = raw.replace(/\.(m?js)$/, "");
    candidates.push(stem + ".ts", stem + ".tsx");
  }
  for (const c of candidates) {
    if (allFilesSet.has(c)) return c;
  }
  return null;
}

function measureFunctionSignals(name, bodyText) {
  const lines = bodyText ? bodyText.split(/\r?\n/).length : 1;
  const branchMatches = bodyText.match(/\b(if|else\s+if|for|while|switch|case|catch|match)\b|&&|\|\||\?[^?:]/g);
  const complexity = 1 + (branchMatches ? branchMatches.length : 0);

  const sample = `${name}\n${bodyText}`;
  const sensitiveTags = [];
  if (/\b(exec|execFile|execFileSync|spawn|Command::new|start_session|open_in_terminal|pty|shell)\b/i.test(sample)) {
    sensitiveTags.push("exec");
  }
  if (/\b(writeFile|writeAbs|writeText|unlink|rmSync|trashFile|remove_file|remove_dir|saveTicket|deleteTicket|saveProject)\b/i.test(sample)) {
    sensitiveTags.push("fs-write");
  }
  if (/\b(auth|permission|permissionMode|bypassPermissions|sudo|chmod|chown)\b/i.test(sample)) {
    sensitiveTags.push("auth/perm");
  }
  if (/\b(token|secret|password|passwd|apiKey|api_key|credential|encrypt|decrypt)\b/i.test(sample)) {
    sensitiveTags.push("secrets");
  }
  if (/\b(fetch|axios|http|https|TcpListener|reqwest|gh_|invoke\()\b/i.test(sample)) {
    sensitiveTags.push("network/ipc");
  }
  if (/\b(Mutex|RwLock|spawn_blocking|Promise\.all|serial\(|lock)\b/i.test(sample)) {
    sensitiveTags.push("concurrence");
  }
  if (/\bunsafe\s*\{/.test(sample)) {
    sensitiveTags.push("unsafe");
  }

  return { lines, complexity, sensitiveTags };
}

function analyzeTypeScriptFallback(relPath, content, allFilesSet) {
  const imports = [];
  const exports = new Set();
  const functions = {};
  const lines = content.split("\n");

  const importRe = /^\s*(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gm;
  let m;
  while ((m = importRe.exec(content)) !== null) {
    const target = resolveLocalImport(relPath, m[1], allFilesSet);
    if (target && !imports.some((i) => i.target === target)) {
      imports.push({ target, symbols: [] });
    }
  }

  const fnRe = /^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/;
  const arrowRe = /^\s*(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(/;
  lines.forEach((line, idx) => {
    const fm = fnRe.exec(line) || arrowRe.exec(line);
    if (fm) {
      functions[fm[1]] = { line: idx + 1, calls: [], lines: 1, complexity: 1, sensitiveTags: [] };
      if (/^\s*export\b/.test(line)) exports.add(fm[1]);
    }
  });

  return {
    lang: "ts",
    exports: Array.from(exports),
    imports,
    functions,
    importedSymbolSource: new Map(),
  };
}

function analyzeTypeScriptFile(relPath, content, allFilesSet) {
  if (!ts) return analyzeTypeScriptFallback(relPath, content, allFilesSet);
  const kind = relPath.endsWith(".tsx") || relPath.endsWith(".jsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(relPath, content, ts.ScriptTarget.Latest, true, kind);

  const imports = []; // { target, symbols: string[] }
  const importedSymbolSource = new Map(); // localName -> { target, exportedName }
  const exports = new Set();
  const functions = {}; // fnName -> { line, calls: string[] }

  const addImport = (target, names) => {
    if (!target) return;
    let entry = imports.find((i) => i.target === target);
    if (!entry) {
      entry = { target, symbols: [] };
      imports.push(entry);
    }
    for (const n of names) {
      if (n && !entry.symbols.includes(n)) entry.symbols.push(n);
    }
  };

  const hasExportModifier = (node) =>
    Boolean(ts.canHaveModifiers(node) && ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));

  const collectCalls = (node, outSet) => {
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      if (ts.isIdentifier(expr)) {
        outSet.add(expr.text);
      } else if (ts.isPropertyAccessExpression(expr) && ts.isIdentifier(expr.name)) {
        const obj = ts.isIdentifier(expr.expression) ? `${expr.expression.text}.${expr.name.text}` : expr.name.text;
        outSet.add(obj);
      }
    } else if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName;
      if (ts.isIdentifier(tag) && /^[A-Z]/.test(tag.text)) {
        outSet.add(tag.text);
      }
    }
    ts.forEachChild(node, (child) => collectCalls(child, outSet));
  };

  for (const stmt of sf.statements) {
    if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
      const target = resolveImport(relPath, stmt.moduleSpecifier.text, allFilesSet);
      const names = [];
      const clause = stmt.importClause;
      if (clause?.name) {
        names.push("default");
        if (target) importedSymbolSource.set(clause.name.text, { target, exportedName: "default" });
      }
      if (clause?.namedBindings) {
        if (ts.isNamedImports(clause.namedBindings)) {
          for (const el of clause.namedBindings.elements) {
            const exportedName = (el.propertyName ?? el.name).text;
            names.push(exportedName);
            if (target) importedSymbolSource.set(el.name.text, { target, exportedName });
          }
        } else if (ts.isNamespaceImport(clause.namedBindings)) {
          names.push("*");
          if (target) importedSymbolSource.set(clause.namedBindings.name.text, { target, exportedName: "*" });
        }
      }
      addImport(target, names);
    } else if (ts.isExportDeclaration(stmt) && stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)) {
      const target = resolveImport(relPath, stmt.moduleSpecifier.text, allFilesSet);
      addImport(target, ["*"]);
    } else if (ts.isFunctionDeclaration(stmt) && stmt.name) {
      const fnName = stmt.name.text;
      if (hasExportModifier(stmt)) exports.add(fnName);
      const calls = new Set();
      if (stmt.body) collectCalls(stmt.body, calls);
      const line = sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1;
      const bodyText = stmt.getText(sf);
      const sig = measureFunctionSignals(fnName, bodyText);
      functions[fnName] = { line, calls: Array.from(calls), ...sig };
    } else if (ts.isVariableStatement(stmt)) {
      const isExp = hasExportModifier(stmt);
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name)) continue;
        const name = decl.name.text;
        if (isExp) exports.add(name);
        if (decl.initializer && (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))) {
          const calls = new Set();
          collectCalls(decl.initializer.body, calls);
          const line = sf.getLineAndCharacterOfPosition(decl.getStart(sf)).line + 1;
          const bodyText = decl.initializer.getText(sf);
          const sig = measureFunctionSignals(name, bodyText);
          functions[name] = { line, calls: Array.from(calls), ...sig };
        }
      }
    } else if ((ts.isInterfaceDeclaration(stmt) || ts.isTypeAliasDeclaration(stmt) || ts.isClassDeclaration(stmt) || ts.isEnumDeclaration(stmt)) && stmt.name) {
      if (hasExportModifier(stmt)) exports.add(stmt.name.text);
    }
  }

  // Résout les appels vers les symboles importés ou locaux
  const links = []; // { from: fnName, to: "targetFile#symbol" | "local#symbol" }
  const localFnNames = new Set(Object.keys(functions));
  for (const [fnName, info] of Object.entries(functions)) {
    const resolvedCalls = [];
    for (const rawCall of info.calls) {
      const base = rawCall.split(".")[0];
      const imp = importedSymbolSource.get(base);
      if (imp) {
        const sym = imp.exportedName === "*" && rawCall.includes(".") ? rawCall.split(".")[1] : imp.exportedName;
        const targetRef = `${imp.target}#${sym}`;
        resolvedCalls.push(targetRef);
        links.push({ from: fnName, to: targetRef });
      } else if (localFnNames.has(rawCall) && rawCall !== fnName) {
        const targetRef = `${relPath}#${rawCall}`;
        resolvedCalls.push(targetRef);
        links.push({ from: fnName, to: targetRef });
      }
    }
    info.calls = Array.from(new Set(resolvedCalls));
  }

  return {
    hash: sha1(content),
    lang: "ts",
    exports: Array.from(exports).sort(),
    imports: imports.map((i) => i.target).sort(),
    importedBy: [],
    functions,
    links,
  };
}

function analyzeRustFile(relPath, content, allFilesSet) {
  const exports = [];
  const functions = {};
  const imports = new Set();

  const lines = content.split(/\r?\n/);
  const fnStarts = [];
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const pubFn = line.match(/^\s*pub(?:\([^)]*\))?\s+(?:async\s+)?fn\s+([a-zA-Z0-9_]+)/);
    const fn = line.match(/^\s*(?:async\s+)?fn\s+([a-zA-Z0-9_]+)/);
    if (pubFn) {
      exports.push(pubFn[1]);
      fnStarts.push({ name: pubFn[1], lineIdx: idx });
    } else if (fn) {
      fnStarts.push({ name: fn[1], lineIdx: idx });
    }
    const modMatch = line.match(/^\s*(?:pub\s+)?mod\s+([a-zA-Z0-9_]+)\s*;/);
    if (modMatch) {
      const dir = path.posix.dirname(relPath);
      const candidate = path.posix.join(dir, `${modMatch[1]}.rs`);
      if (allFilesSet.has(candidate)) imports.add(candidate);
    }
    const useMatch = line.match(/^\s*(?:pub\s+)?use\s+crate::([a-zA-Z0-9_]+)/);
    if (useMatch) {
      const candidate = `src-tauri/src/${useMatch[1]}.rs`;
      if (allFilesSet.has(candidate)) imports.add(candidate);
    }
  }
  for (let i = 0; i < fnStarts.length; i++) {
    const start = fnStarts[i].lineIdx;
    const end = i + 1 < fnStarts.length ? fnStarts[i + 1].lineIdx : Math.min(lines.length, start + 120);
    const bodyText = lines.slice(start, end).join("\n");
    const sig = measureFunctionSignals(fnStarts[i].name, bodyText);
    functions[fnStarts[i].name] = { line: start + 1, calls: [], ...sig };
  }

  return {
    hash: sha1(content),
    lang: "rust",
    exports: Array.from(new Set(exports)).sort(),
    imports: Array.from(imports).sort(),
    importedBy: [],
    functions,
    links: [],
  };
}

function buildOrUpdateGraph(outPath, forceFull) {
  let prev = null;
  if (!forceFull && fs.existsSync(outPath)) {
    try {
      prev = JSON.parse(fs.readFileSync(outPath, "utf8"));
    } catch {
      prev = null;
    }
  }

  const files = listSourceFiles(ROOT);
  const allFilesSet = new Set(files);
  const nodes = {};
  let reused = 0;
  let parsed = 0;

  for (const relPath of files) {
    const abs = path.join(ROOT, relPath);
    const content = fs.readFileSync(abs, "utf8");
    const hash = sha1(content);
    const prevNode = prev?.nodes?.[relPath];

    // On ne réutilise le nœud en cache que si son hash n'a pas changé ET que tous ses imports existent encore
    if (prevNode && prevNode.hash === hash && (prevNode.imports ?? []).every((imp) => allFilesSet.has(imp))) {
      nodes[relPath] = { ...prevNode, importedBy: [] };
      reused++;
      continue;
    }

    parsed++;
    if (RS_EXTS.has(path.extname(relPath))) {
      nodes[relPath] = analyzeRustFile(relPath, content, allFilesSet);
    } else {
      nodes[relPath] = analyzeTypeScriptFile(relPath, content, allFilesSet);
    }
  }

  // Passe inverse : importedBy
  for (const [relPath, node] of Object.entries(nodes)) {
    for (const target of node.imports) {
      if (nodes[target] && !nodes[target].importedBy.includes(relPath)) {
        nodes[target].importedBy.push(relPath);
      }
    }
  }
  for (const node of Object.values(nodes)) {
    node.importedBy.sort();
  }

  const analysis = computeAnalysis(nodes);

  const graph = {
    version: 1,
    generatedAt: new Date().toISOString(),
    sha: gitHeadSha(),
    stats: {
      totalFiles: files.length,
      parsed,
      reused,
    },
    analysis,
    nodes,
  };

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(graph, null, 2) + "\n", "utf8");
  return graph;
}

function computeAnalysis(nodes) {
  const callersCount = new Map(); // "file#fn" -> count
  let totalFunctions = 0;
  let totalLinks = 0;
  const domainCounts = new Map();

  for (const [file, node] of Object.entries(nodes)) {
    const parts = file.split("/");
    const domain = parts.length >= 2 ? `${parts[0]}/${parts[1]}` : parts[0];
    domainCounts.set(domain, (domainCounts.get(domain) ?? 0) + 1);

    const fns = node.functions ?? {};
    totalFunctions += Object.keys(fns).length;
    for (const info of Object.values(fns)) {
      for (const target of info.calls ?? []) {
        totalLinks++;
        callersCount.set(target, (callersCount.get(target) ?? 0) + 1);
      }
    }
  }

  const keyFunctions = [];
  for (const [file, node] of Object.entries(nodes)) {
    const exportSet = new Set(node.exports ?? []);
    for (const [name, info] of Object.entries(node.functions ?? {})) {
      const ref = `${file}#${name}`;
      const callers = callersCount.get(ref) ?? 0;
      const calls = (info.calls ?? []).length;
      const exported = exportSet.has(name);
      const complexity = info.complexity ?? 1;
      const lines = info.lines ?? 1;
      const sensitiveTags = info.sensitiveTags ?? [];
      const connections = callers + calls;
      const score = Math.round(
        callers * 3 +
          calls * 1.5 +
          (exported ? 2 : 0) +
          Math.min(18, complexity * 0.8) +
          sensitiveTags.length * 4,
      );
      const reasons = [];
      if (connections >= 4) reasons.push(`connexions (${connections})`);
      if (complexity >= 8 || lines >= 45) reasons.push(`complexe (C:${complexity}, L:${lines})`);
      if (sensitiveTags.length > 0) reasons.push(`sensible (${sensitiveTags.join(", ")})`);
      if (reasons.length === 0 && exported) reasons.push("exporté");

      if (score > 0) {
        keyFunctions.push({
          file,
          name,
          line: info.line,
          exported,
          callers,
          calls,
          complexity,
          lines,
          sensitiveTags,
          reasons,
          score,
        });
      }
    }
  }
  keyFunctions.sort((a, b) => b.score - a.score || b.callers - a.callers || a.file.localeCompare(b.file));

  const hubFiles = Object.entries(nodes)
    .map(([file, node]) => ({
      file,
      imports: (node.imports ?? []).length,
      importedBy: (node.importedBy ?? []).length,
      exports: (node.exports ?? []).length,
      functions: Object.keys(node.functions ?? {}).length,
      score: (node.importedBy ?? []).length * 2 + (node.imports ?? []).length + (node.exports ?? []).length,
    }))
    .sort((a, b) => b.score - a.score || b.importedBy - a.importedBy);

  const domains = Array.from(domainCounts.entries())
    .map(([domain, count]) => ({ domain, count }))
    .sort((a, b) => b.count - a.count);

  return {
    totalFunctions,
    totalLinks,
    keyFunctions: keyFunctions.slice(0, 20),
    hubFiles: hubFiles.slice(0, 15),
    domains,
  };
}

function resolveSeeds(graph, args) {
  const allFiles = Object.keys(graph.nodes);
  const seeds = new Set();

  for (const item of args.around) {
    const clean = item.replace(/^\.\//, "");
    if (graph.nodes[clean]) {
      seeds.add(clean);
      continue;
    }
    // Recherche partielle sur chemin ou nom de fonction/export
    const lower = clean.toLowerCase();
    for (const f of allFiles) {
      const n = graph.nodes[f];
      if (f.toLowerCase().includes(lower) || n.exports.some((e) => e.toLowerCase() === lower) || Object.keys(n.functions).some((fn) => fn.toLowerCase() === lower)) {
        seeds.add(f);
      }
    }
  }

  if (args.query) {
    const q = args.query.toLowerCase();
    for (const f of allFiles) {
      const n = graph.nodes[f];
      if (
        f.toLowerCase().includes(q) ||
        n.exports.some((e) => e.toLowerCase().includes(q)) ||
        Object.keys(n.functions).some((fn) => fn.toLowerCase().includes(q))
      ) {
        seeds.add(f);
      }
    }
  }

  return Array.from(seeds).sort();
}

function computeProximity(graph, seeds, maxDepth) {
  const distance = new Map();
  const reason = new Map();
  const queue = [];

  for (const s of seeds) {
    if (!graph.nodes[s]) continue;
    distance.set(s, 0);
    reason.set(s, "cible directe");
    queue.push(s);
  }

  while (queue.length > 0) {
    const cur = queue.shift();
    const d = distance.get(cur);
    if (d >= maxDepth) continue;
    const node = graph.nodes[cur];

    for (const imp of node.imports) {
      if (!distance.has(imp) && graph.nodes[imp]) {
        distance.set(imp, d + 1);
        reason.set(imp, `importé par ${cur}`);
        queue.push(imp);
      }
    }
    for (const by of node.importedBy) {
      if (!distance.has(by) && graph.nodes[by]) {
        distance.set(by, d + 1);
        reason.set(by, `importe ${cur}`);
        queue.push(by);
      }
    }
  }

  const p1 = [];
  const p2 = [];
  const p3 = [];
  let p4Count = 0;

  for (const f of Object.keys(graph.nodes).sort()) {
    const d = distance.get(f);
    if (d === 0) p1.push({ file: f, reason: reason.get(f), exports: graph.nodes[f].exports });
    else if (d === 1) p2.push({ file: f, reason: reason.get(f), exports: graph.nodes[f].exports });
    else if (d !== undefined && d >= 2) p3.push({ file: f, reason: reason.get(f), exports: graph.nodes[f].exports });
    else p4Count++;
  }

  return { p1, p2, p3, p4Count };
}

function formatProximityText(prox, asTicketBlock) {
  if (asTicketBlock) {
    const lines = ["## Périmètre & Proximité"];
    lines.push("- **P1 (Direct — à modifier)** :");
    if (prox.p1.length) prox.p1.forEach((x) => lines.push(`  - \`${x.file}\``));
    else lines.push("  - *(aucun)*");
    lines.push("- **P2 (Impact — appelants / contrats)** :");
    if (prox.p2.length) prox.p2.forEach((x) => lines.push(`  - \`${x.file}\` (${x.reason})`));
    else lines.push("  - *(aucun)*");
    lines.push("- **P3 (Périphérie — contexte / tests)** :");
    if (prox.p3.length) prox.p3.forEach((x) => lines.push(`  - \`${x.file}\` (${x.reason})`));
    else lines.push("  - *(aucun)*");
    lines.push("- **À créer** :");
    lines.push("  - *(à compléter si besoin)*");
    lines.push(`- **P4 (Hors périmètre)** : ${prox.p4Count} fichiers ignorés`);
    return lines.join("\n");
  }

  const lines = [];
  lines.push(`P1 (Direct — ${prox.p1.length}):`);
  for (const x of prox.p1) lines.push(`  [1] ${x.file}`);
  lines.push(`P2 (Impact — ${prox.p2.length}):`);
  for (const x of prox.p2) lines.push(`  [2] ${x.file}  ← ${x.reason}`);
  lines.push(`P3 (Périphérie — ${prox.p3.length}):`);
  for (const x of prox.p3) lines.push(`  [3] ${x.file}  ← ${x.reason}`);
  lines.push(`P4 (Hors périmètre): ${prox.p4Count} fichiers`);
  return lines.join("\n");
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const graph = buildOrUpdateGraph(args.out, args.full);

  if (args.around.length > 0 || args.query) {
    const seeds = resolveSeeds(graph, args);
    const prox = computeProximity(graph, seeds, args.depth);
    if (args.json) {
      console.log(JSON.stringify({ seeds, ...prox }, null, 2));
    } else {
      console.log(formatProximityText(prox, args.ticketBlock));
    }
    return;
  }

  const relOut = path.relative(ROOT, args.out);
  console.log(
    `Code graph prêt (${relOut}) : ${graph.stats.totalFiles} fichiers (${graph.stats.parsed} analysés, ${graph.stats.reused} réutilisés depuis le cache).`,
  );
}

main();
