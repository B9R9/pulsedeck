import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import { findFlowCandidates, traceExecutionFlow } from "../lib/codeFlow";
import type { Project, Settings } from "../lib/types";
import { engineBin, projectCwd } from "../lib/vault";
import { CodeMap3D } from "./CodeMap3D";

interface GraphFunctionInfo {
  line: number;
  calls: string[];
  lines?: number;
  complexity?: number;
  sensitiveTags?: string[];
}

interface GraphNodeData {
  lang?: string;
  exports?: string[];
  imports?: string[];
  importedBy?: string[];
  functions?: Record<string, GraphFunctionInfo>;
}

interface KeyFunction {
  file: string;
  name: string;
  line: number;
  exported: boolean;
  callers: number;
  calls: number;
  complexity?: number;
  lines?: number;
  sensitiveTags?: string[];
  reasons?: string[];
  score: number;
}

interface HubFile {
  file: string;
  imports: number;
  importedBy: number;
  exports: number;
  functions: number;
  score: number;
}

interface FullCodeGraph {
  sha?: string | null;
  generatedAt?: string;
  stats?: { totalFiles: number; parsed: number; reused: number };
  analysis?: {
    totalFunctions: number;
    totalLinks: number;
    keyFunctions: KeyFunction[];
    hubFiles: HubFile[];
    domains: { domain: string; count: number }[];
  };
  nodes: Record<string, GraphNodeData>;
}

interface Props {
  project: Project | null;
  settings: Settings;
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

export function CodeMapView({ project, settings }: Props) {
  const cwd = project ? projectCwd(project) : "";
  const [graph, setGraph] = useState<FullCodeGraph | null>(null);
  const [aiAnalysis, setAiAnalysis] = useState<string>("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [domainFilter, setDomainFilter] = useState<string>("all");
  const [viewMode, setViewMode] = useState<"domains" | "flow" | "3d">("3d");
  const [flowQuery, setFlowQuery] = useState("");
  const [flowEntry, setFlowEntry] = useState<string | null>(null);
  const [busyGraph, setBusyGraph] = useState(false);
  const [busyAi, setBusyAi] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadFiles = useCallback(async () => {
    if (!cwd) return;
    try {
      const raw = await api.readAbs(`${cwd}/.pulsesdeck/code-graph.json`, 4_000_000);
      setGraph(raw ? (JSON.parse(raw) as FullCodeGraph) : null);
    } catch {
      setGraph(null);
    }
    try {
      const md = await api.readAbs(`${cwd}/.pulsesdeck/code-analysis.md`, 500_000);
      setAiAnalysis(md ?? "");
    } catch {
      setAiAnalysis("");
    }
  }, [cwd]);

  useEffect(() => {
    setSelectedId(null);
    void loadFiles();
  }, [loadFiles]);

  const runExploration = async (full: boolean) => {
    if (!cwd) return;
    setBusyGraph(true);
    setStatusMsg(full ? "Exploration complète du code…" : "Mise à jour incrémentale du graphe…");
    try {
      const out = await api.runCodeGraph(cwd, full);
      await loadFiles();
      setStatusMsg(out || "Graphe mis à jour.");
    } catch (e) {
      setStatusMsg(`Erreur : ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusyGraph(false);
    }
  };

  const runAiAnalysis = async () => {
    if (!cwd || !graph) return;
    setBusyAi(true);
    setStatusMsg("Analyse IA du projet à partir du graphe…");
    try {
      const summary = {
        project: project?.name,
        sha: graph.sha,
        stats: graph.stats,
        domains: graph.analysis?.domains ?? [],
        hubFiles: (graph.analysis?.hubFiles ?? []).slice(0, 12),
        keyFunctions: (graph.analysis?.keyFunctions ?? []).slice(0, 15),
      };
      const prompt = [
        "Tu es un architecte logiciel. Voici le résumé structurel (graphe de code) du projet :",
        "```json",
        JSON.stringify(summary, null, 2),
        "```",
        "Produis une analyse claire et concise en français (Markdown) pour aider le développeur à comprendre rapidement le projet :",
        "1. Architecture globale & rôle des domaines principaux.",
        "2. Fichiers pivots (hubs) et pourquoi ils sont centraux.",
        "3. Fonctions clefs (connexions, complexité, sensibilité) et flux principaux.",
        "4. Points d'attention lors des modifications.",
      ].join("\n");

      const res = await api.aiAsk(cwd, prompt, engineBin(settings), settings.engine);
      let text = res.trim();
      try {
        const parsed = JSON.parse(text) as { result?: string; text?: string };
        text = parsed.result ?? parsed.text ?? text;
      } catch {
        /* texte brut */
      }
      await api.writeAbs(`${cwd}/.pulsesdeck/code-analysis.md`, text + "\n");
      setAiAnalysis(text);
      setStatusMsg("Analyse IA sauvegardée dans .pulsesdeck/code-analysis.md.");
    } catch (e) {
      setStatusMsg(`Erreur analyse IA : ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusyAi(false);
    }
  };

  const domains = graph?.analysis?.domains ?? [];

  const fileMatches = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q || !graph) return [];
    return Object.keys(graph.nodes)
      .filter((f) => {
        const base = f.split("/").pop()?.toLowerCase() ?? "";
        return base.includes(q) || f.toLowerCase().includes(q);
      })
      .sort((a, b) => {
        const ba = a.split("/").pop()?.toLowerCase() ?? "";
        const bb = b.split("/").pop()?.toLowerCase() ?? "";
        const sa = ba.startsWith(q) ? 0 : ba.includes(q) ? 1 : 2;
        const sb = bb.startsWith(q) ? 0 : bb.includes(q) ? 1 : 2;
        return sa - sb || a.localeCompare(b);
      })
      .slice(0, 8);
  }, [filter, graph]);

  const groupedDomains = useMemo(() => {
    if (!graph) return [];
    const q = filter.trim().toLowerCase();
    const map = new Map<string, { file: string; label: string; callers: number; calls: number; sensitive: boolean; score: number }[]>();

    for (const [file, node] of Object.entries(graph.nodes)) {
      const dom = domainOf(file);
      if (domainFilter !== "all" && dom !== domainFilter) continue;
      if (q && !file.toLowerCase().includes(q)) continue;
      const callers = node.importedBy?.length ?? 0;
      const calls = node.imports?.length ?? 0;
      const sensitive = Object.values(node.functions ?? {}).some((fn) => (fn.sensitiveTags?.length ?? 0) > 0);
      const score = callers * 2 + calls + (sensitive ? 3 : 0);
      if (!map.has(dom)) map.set(dom, []);
      map.get(dom)!.push({
        file,
        label: file.split("/").pop() ?? file,
        callers,
        calls,
        sensitive,
        score,
      });
    }

    return Array.from(map.entries())
      .map(([domain, files], idx) => ({
        domain,
        color: DOMAIN_PALETTE[idx % DOMAIN_PALETTE.length],
        files: files.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label)),
      }))
      .sort((a, b) => b.files.length - a.files.length);
  }, [graph, domainFilter, filter]);

  const selectedNode = selectedId && graph ? graph.nodes[selectedId] : null;

  const flowCandidates = useMemo(() => {
    if (!graph || viewMode !== "flow") return [];
    return findFlowCandidates(graph.nodes, flowQuery).slice(0, 12);
  }, [graph, viewMode, flowQuery]);

  const activeFlowEntry =
    flowEntry ??
    (flowQuery.trim() ? flowCandidates[0]?.ref ?? null : null) ??
    (graph?.analysis?.keyFunctions?.[0]
      ? `${graph.analysis.keyFunctions[0].file}#${graph.analysis.keyFunctions[0].name}`
      : null);
  const flowTrace = useMemo(() => {
    if (!graph || viewMode !== "flow" || !activeFlowEntry) return null;
    return traceExecutionFlow(graph.nodes, activeFlowEntry, 5, 60);
  }, [graph, viewMode, activeFlowEntry]);

  const openFlow = (ref: string) => {
    setFlowEntry(ref);
    setViewMode("flow");
  };

  return (
    <div className="cm-root">
      <div className="cm-toolbar">
        <button className="hud-btn primary" onClick={() => runExploration(false)} disabled={!cwd || busyGraph}>
          {busyGraph ? "EXPLORATION…" : "↺ EXPLORER (GRAPHE)"}
        </button>
        <button className="hud-btn" onClick={() => runExploration(true)} disabled={!cwd || busyGraph} title="Ré-analyse complète de tous les fichiers">
          ⟳ COMPLET
        </button>
        <button className="hud-btn" onClick={runAiAnalysis} disabled={!graph || busyAi} title="Génère une synthèse architecturale via l'IA à partir du graphe">
          {busyAi ? "ANALYSE IA…" : "✨ ANALYSE IA"}
        </button>

        <div className="cm-search-wrap">
          <input
            className="cm-search"
            placeholder="Rechercher un fichier par nom…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && fileMatches.length > 0) {
                setSelectedId(fileMatches[0]);
                setFilter("");
              } else if (e.key === "Escape") {
                setFilter("");
              }
            }}
          />
          {fileMatches.length > 0 && (
            <div className="cm-search-drop">
              {fileMatches.map((f) => (
                <button
                  key={f}
                  className="cm-search-item"
                  onClick={() => {
                    setSelectedId(f);
                    setFilter("");
                  }}
                >
                  <b>{f.split("/").pop()}</b>
                  <span>{f}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <select className="cm-select" value={domainFilter} onChange={(e) => setDomainFilter(e.target.value)}>
          <option value="all">Tous les domaines</option>
          {domains.map((d) => (
            <option key={d.domain} value={d.domain}>
              {d.domain} ({d.count})
            </option>
          ))}
        </select>

        <button
          className={`hud-btn ${viewMode === "domains" ? "on" : ""}`}
          onClick={() => setViewMode("domains")}
          title="Carte par Domaines et Focus P1/P2"
        >
          ◈ DOMAINES
        </button>
        <button
          className={`hud-btn ${viewMode === "flow" ? "on" : ""}`}
          onClick={() => setViewMode("flow")}
          title="Tracer l'ordre d'exécution d'un flux (ex: login, saveTicket)"
        >
          ⇶ FLUX
        </button>
        <button
          className={`hud-btn ${viewMode === "3d" ? "on" : ""}`}
          onClick={() => setViewMode("3d")}
          title="Carte 3D interactive"
        >
          ❖ 3D
        </button>

        {selectedId && viewMode === "domains" && (
          <button className="hud-btn on" onClick={() => setSelectedId(null)}>
            ← TOUS LES DOMAINES
          </button>
        )}
      </div>

      {statusMsg && <div className="cm-status">{statusMsg}</div>}

      {!graph ? (
        <div className="cm-empty">
          <div>
            <p>Aucune carte de code trouvée pour ce projet (<code>.pulsesdeck/code-graph.json</code>).</p>
            <button className="hud-btn primary" onClick={() => runExploration(false)} disabled={!cwd || busyGraph}>
              ↺ LANCER LA PREMIÈRE EXPLORATION
            </button>
          </div>
        </div>
      ) : (
        <div className="cm-split">
          {/* Zone principale : Carte 3D (option) OU Flux d'exécution OU Focus 3 colonnes OU Domaines */}
          <div className="cm-main">
            {viewMode === "3d" ? (
              <CodeMap3D
                nodes={graph.nodes}
                selectedId={selectedId}
                filter={filter}
                domainFilter={domainFilter}
                onSelect={setSelectedId}
              />
            ) : viewMode === "flow" ? (
              <div className="cm-flow">
                <div className="cm-flow-bar">
                  <input
                    className="cm-search"
                    placeholder="Rechercher un flux (ex: creation feat, login, saveTicket)…"
                    value={flowQuery}
                    onChange={(e) => {
                      setFlowQuery(e.target.value);
                      setFlowEntry(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && flowCandidates.length > 0) {
                        setFlowEntry(flowCandidates[0].ref);
                      }
                    }}
                  />
                  {flowTrace && (
                    <span className="cm-flow-meta">
                      {flowTrace.steps.length} étape{flowTrace.steps.length > 1 ? "s" : ""} · {flowTrace.filesInvolved.length} fichier{flowTrace.filesInvolved.length > 1 ? "s" : ""}
                    </span>
                  )}
                </div>

                {flowQuery.trim() && flowCandidates.length > 0 && (
                  <div className="cm-flow-picks">
                    {flowCandidates.map((c) => (
                      <button
                        key={c.ref}
                        className={`cm-flow-pick ${activeFlowEntry === c.ref ? "on" : ""}`}
                        onClick={() => {
                          setFlowEntry(c.ref);
                          setFlowQuery("");
                        }}
                      >
                        <b>{c.name}()</b>
                        <span>{c.file}:{c.line}</span>
                        <i>{c.callsCount}↗</i>
                      </button>
                    ))}
                  </div>
                )}

                {flowQuery.trim() && flowCandidates.length === 0 && (
                  <div className="tv-none">Aucune fonction ne correspond à « {flowQuery} ».</div>
                )}

                {flowTrace && (
                  <div className="cm-flow-files-order">
                    <span className="cm-flow-files-lbl">Fichiers dans l'ordre :</span>
                    {flowTrace.filesInvolved.map((f, idx) => (
                      <button
                        key={f}
                        className="cm-flow-file-chip"
                        onClick={() => {
                          setSelectedId(f);
                          setViewMode("domains");
                        }}
                        title={f}
                      >
                        <b>{idx + 1}.</b> {f.split("/").pop()}
                      </button>
                    ))}
                  </div>
                )}

                {flowTrace ? (
                  <div className="cm-flow-steps">
                    {flowTrace.steps.map((st) => (
                      <div
                        key={`${st.order}:${st.ref}`}
                        className={`cm-flow-step ${st.cycle ? "cycle" : ""}`}
                        style={{ marginLeft: `${st.depth * 20}px` }}
                      >
                        <span className="cm-flow-num">{st.order}</span>
                        <div className="cm-flow-body">
                          <div className="cm-flow-top">
                            <button
                              className="cm-flow-fn"
                              onClick={() => setFlowEntry(st.ref)}
                              title="Recentrer le flux sur cette fonction"
                            >
                              {st.name}()
                            </button>
                            {st.cycle && <span className="cm-flow-cycle">↺ cycle</span>}
                            {!!st.sensitiveTags.length && (
                              <span className="cm-fn-sens">🛡 {st.sensitiveTags.join(", ")}</span>
                            )}
                          </div>
                          <button
                            className="cm-flow-file"
                            onClick={() => {
                              setSelectedId(st.file);
                              setViewMode("domains");
                            }}
                            title="Ouvrir ce fichier dans la vue Focus P1/P2"
                          >
                            {st.file}:{st.line}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="tv-none">Sélectionne une fonction pour tracer son flux d'exécution.</div>
                )}
              </div>
            ) : selectedId && selectedNode ? (
              <div className="cm-focus">
                <div className="cm-focus-head">
                  <div>
                    <span className="cm-focus-tag">FOCUS PROXIMITÉ P1 / P2</span>
                    <code>{selectedId}</code>
                  </div>
                  <button className="tv-prox-btn" onClick={() => setSelectedId(null)}>← Vue Domaines</button>
                </div>

                <div className="cm-focus-cols">
                  {/* Colonne Gauche : P2 Appelants */}
                  <div className="cm-col">
                    <div className="tv-h">
                      <span>← P2 · Appelants</span>
                      <span>{selectedNode.importedBy?.length ?? 0}</span>
                    </div>
                    <div className="cm-col-list">
                      {(selectedNode.importedBy ?? []).map((by) => (
                        <button key={by} className="cm-node-card p2-in" onClick={() => setSelectedId(by)} title={by}>
                          <b>{by.split("/").pop()}</b>
                          <span>{by}</span>
                        </button>
                      ))}
                      {!selectedNode.importedBy?.length && <div className="tv-none">Aucun appelant direct</div>}
                    </div>
                  </div>

                  {/* Colonne Centre : P1 Cible */}
                  <div className="cm-col cm-col-center">
                    <div className="tv-h">
                      <span>P1 · Cible directe</span>
                      <span>{Object.keys(selectedNode.functions ?? {}).length} fn</span>
                    </div>
                    <div className="cm-center-card">
                      {!!selectedNode.exports?.length && (
                        <div className="cm-sec">
                          <div className="tv-h"><span>Exports</span><span>{selectedNode.exports.length}</span></div>
                          <div className="cm-tags">
                            {selectedNode.exports.map((e) => <code key={e} className="cm-tag">{e}</code>)}
                          </div>
                        </div>
                      )}

                      <div className="cm-sec">
                        <div className="tv-h"><span>Fonctions du fichier</span><span>{Object.keys(selectedNode.functions ?? {}).length}</span></div>
                        {Object.entries(selectedNode.functions ?? {}).length ? (
                          Object.entries(selectedNode.functions ?? {}).map(([fn, info]) => (
                            <div key={fn} className="cm-fn-row">
                              <div>
                                <b>{fn}()</b>
                                {!!info.sensitiveTags?.length && (
                                  <span className="cm-fn-sens">🛡 {info.sensitiveTags.join(", ")}</span>
                                )}
                              </div>
                              <span>
                                L.{info.line} · {info.calls.length}↗
                                {info.complexity && info.complexity >= 8 ? ` · C:${info.complexity}` : ""}
                                <button
                                  className="cm-inline-flow"
                                  onClick={() => openFlow(`${selectedId}#${fn}`)}
                                  title={`Tracer le flux depuis ${fn}()`}
                                >
                                  ⇶
                                </button>
                              </span>
                            </div>
                          ))
                        ) : (
                          <div className="tv-none">Aucune fonction détectée</div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Colonne Droite : P2 Dépendances */}
                  <div className="cm-col">
                    <div className="tv-h">
                      <span>P2 · Dépendances →</span>
                      <span>{selectedNode.imports?.length ?? 0}</span>
                    </div>
                    <div className="cm-col-list">
                      {(selectedNode.imports ?? []).map((imp) => (
                        <button key={imp} className="cm-node-card p2-out" onClick={() => setSelectedId(imp)} title={imp}>
                          <b>{imp.split("/").pop()}</b>
                          <span>{imp}</span>
                        </button>
                      ))}
                      {!selectedNode.imports?.length && <div className="tv-none">Aucun import local</div>}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="cm-domains-grid">
                {groupedDomains.map((dom) => (
                  <div key={dom.domain} className="cm-dom-card" style={{ borderTopColor: dom.color }}>
                    <div className="cm-dom-head">
                      <span className="cm-dom-dot" style={{ background: dom.color }} />
                      <b>{dom.domain}</b>
                      <i>{dom.files.length}</i>
                    </div>
                    <div className="cm-dom-files">
                      {dom.files.map((f) => (
                        <button
                          key={f.file}
                          className="cm-file-pill"
                          onClick={() => setSelectedId(f.file)}
                          title={`${f.file} (${f.callers} appelants, ${f.calls} imports)`}
                        >
                          <span className="cm-file-name">
                            {f.sensitive && <em title="Contient une fonction sensible">🛡</em>}
                            {f.label}
                          </span>
                          <span className="cm-file-deg">{f.callers}↙ {f.calls}↗</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Panneau latéral : KPIs + Fonctions clefs + Hubs + Analyse IA */}
          <div className="cm-side">
            <div className="cm-kpis">
              <div><b>{graph.stats?.totalFiles ?? Object.keys(graph.nodes).length}</b><span>Fichiers</span></div>
              <div><b>{graph.analysis?.totalFunctions ?? 0}</b><span>Fonctions</span></div>
              <div><b>{graph.analysis?.totalLinks ?? 0}</b><span>Liens</span></div>
              <div><b>{graph.sha ?? "—"}</b><span>Commit</span></div>
            </div>

            <div className="cm-panel">
              <div className="cm-sec">
                <div className="tv-h"><span>Fonctions clefs</span><span>{graph.analysis?.keyFunctions.length ?? 0}</span></div>
                {(graph.analysis?.keyFunctions ?? []).slice(0, 12).map((kf) => (
                  <button
                    key={`${kf.file}#${kf.name}`}
                    className={`tv-chip cm-kf-chip ${selectedId === kf.file ? "on" : ""}`}
                    onClick={() => (viewMode === "flow" ? openFlow(`${kf.file}#${kf.name}`) : setSelectedId(kf.file))}
                    title={`${kf.file}:${kf.line}${kf.reasons?.length ? ` — ${kf.reasons.join(" · ")}` : ""}`}
                  >
                    <b>{kf.name}()</b>
                    <span>{kf.reasons?.length ? kf.reasons.join(" · ") : kf.file}</span>
                    <i>{kf.callers}↙ {kf.calls}↗</i>
                  </button>
                ))}
              </div>

              <div className="cm-sec">
                <div className="tv-h"><span>Fichiers pivots (Hubs)</span><span>{graph.analysis?.hubFiles.length ?? 0}</span></div>
                {(graph.analysis?.hubFiles ?? []).slice(0, 8).map((hf) => (
                  <button
                    key={hf.file}
                    className={`tv-chip ${selectedId === hf.file ? "on" : ""}`}
                    onClick={() => setSelectedId(hf.file)}
                  >
                    <span>{hf.file}</span>
                    <i>{hf.importedBy}↙ {hf.imports}↗</i>
                  </button>
                ))}
              </div>

              <div className="cm-sec">
                <div className="tv-h"><span>Compréhension du projet (IA)</span></div>
                {aiAnalysis ? (
                  <pre className="tv-body cm-analysis">{aiAnalysis}</pre>
                ) : (
                  <div className="tv-none">Clique sur « ✨ ANALYSE IA » pour générer une synthèse architecturale sauvegardée.</div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
