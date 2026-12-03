import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import { findFlowCandidates, traceExecutionFlow } from "../lib/codeFlow";
import type { Project, Settings } from "../lib/types";
import { engineBin, projectCwd } from "../lib/vault";
import { CodeMap3D } from "./CodeMap3D";
import { CodeMapFocusContext } from "./CodeMapFocusContext";
import { CodeMapGravity } from "./CodeMapGravity";
import { CodeMapHeatmap } from "./CodeMapHeatmap";
import { CodeMapLayers } from "./CodeMapLayers";
import {
  computeDagLayers,
  computeFileMetrics,
  findImportCycles,
} from "../lib/codeMapMetrics";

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

type ViewMode = "domains" | "flow" | "3d" | "gravity" | "layers" | "heatmap" | "focus";

const VIEW_GUIDES: Record<ViewMode, { title: string; read: string; ideal: string }> = {
  "3d": {
    title: "Carte 3D par domaines",
    read: "Les sphères sont regroupées par dossier/domaine ; leur taille reflète le nombre total de connexions.",
    ideal: "Explorer visuellement les clusters de fichiers et naviguer autour d'un nœud.",
  },
  gravity: {
    title: "Graphe orienté avec gravité / taille",
    read: "La taille des nœuds et l'épaisseur des flèches reflètent le fan-in (dépendants entrants). Les plus lourds gravitent au centre ; le rouge signale les cycles.",
    ideal: "Repérer les hubs critiques, les goulots d'étranglement et les cycles d'imports.",
  },
  layers: {
    title: "Vue hiérarchique / couches (DAG)",
    read: "De bas en haut : C0 = fondations (types, utils) jusqu'aux couches hautes (UI, entrées). Les flèches rouges pointillées sont des imports à contresens.",
    ideal: "Comprendre l'architecture en couches et détecter les dépendances inversées.",
  },
  heatmap: {
    title: "Treemap / Carte de chaleur",
    read: "La surface représente la taille (lignes, fonctions ou fan-in) et la couleur chaude (rouge/ambre) indique le risque ou la complexité.",
    ideal: "Voir d'un coup d'œil les zones sensibles ou à risque d'un module.",
  },
  focus: {
    title: "Vue hybride « Focus + Contexte »",
    read: "Le graphe reste fixe : cliquer un fichier éclaire ses ancêtres (ambre : qui l'utilise) et ses descendants (cyan : ce qu'il utilise).",
    ideal: "Combiner vision globale et analyse d'impact ciblée avant modification.",
  },
  domains: {
    title: "Domaines & Fiche P1 / P2",
    read: "Classement par dossier avec appelants (↙) et imports (↗). Cliquer un fichier ouvre sa fiche 3 colonnes (Appelants · Cible · Dépendances).",
    ideal: "Inspecter en détail les fonctions, exports et voisins directs d'un fichier.",
  },
  flow: {
    title: "Traceur de flux d'exécution",
    read: "Suit la chaîne d'appels de fonction en fonction depuis un point d'entrée, avec profondeur et détection de cycles.",
    ideal: "Comprendre l'ordre exact d'exécution d'une fonctionnalité (ex: login, saveTicket).",
  },
};

export function CodeMapView({ project, settings }: Props) {
  const cwd = project ? projectCwd(project) : "";
  const [graph, setGraph] = useState<FullCodeGraph | null>(null);
  const [aiAnalysis, setAiAnalysis] = useState<string>("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [history, setHistory] = useState<(string | null)[]>([null]);
  const [histIdx, setHistIdx] = useState(0);
  const [filter, setFilter] = useState("");
  const [domainFilter, setDomainFilter] = useState<string>("all");
  const [viewMode, setViewMode] = useState<ViewMode>("gravity");
  const [showGuide, setShowGuide] = useState(true);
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
    setHistory([null]);
    setHistIdx(0);
    void loadFiles();
  }, [loadFiles]);

  const selectFile = useCallback(
    (id: string | null) => {
      if (id === selectedId) return;
      setSelectedId(id);
      setHistory((prev) => {
        const next = prev.slice(0, histIdx + 1);
        next.push(id);
        setHistIdx(next.length - 1);
        return next;
      });
    },
    [selectedId, histIdx],
  );

  const goBack = () => {
    if (histIdx <= 0) return;
    const nextIdx = histIdx - 1;
    setHistIdx(nextIdx);
    setSelectedId(history[nextIdx] ?? null);
  };

  const goForward = () => {
    if (histIdx >= history.length - 1) return;
    const nextIdx = histIdx + 1;
    setHistIdx(nextIdx);
    setSelectedId(history[nextIdx] ?? null);
  };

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
  const fileMetrics = useMemo(() => (graph ? computeFileMetrics(graph.nodes) : null), [graph]);
  const selectedMetrics = selectedId && fileMetrics ? fileMetrics.get(selectedId) ?? null : null;

  const graphInsights = useMemo(() => {
    if (!graph || !fileMetrics) return null;
    const cycles = findImportCycles(graph.nodes);
    const dag = computeDagLayers(graph.nodes);
    const all = Array.from(fileMetrics.values());
    const topStructural = [...all]
      .filter((m) => m.fanIn > 0)
      .sort((a, b) => b.structuralCriticality - a.structuralCriticality || b.fanIn - a.fanIn)
      .slice(0, 3);
    const topOrchestrators = [...all]
      .filter((m) => m.fanOut > 0)
      .sort((a, b) => b.orchestrationCriticality - a.orchestrationCriticality || b.fanOut - a.fanOut)
      .slice(0, 3);
    const sensitiveCount = all.filter((m) => m.sensitiveTags.length > 0).length;
    return {
      cycleCount: cycles.sccs.length,
      cycleNodes: cycles.cycleNodes,
      reverseCount: dag.reverseEdges.size,
      sensitiveCount,
      topStructural,
      topOrchestrators,
      layerOf: dag.layerOf,
    };
  }, [graph, fileMetrics]);

  const selectedRoleSummary = useMemo(() => {
    if (!selectedMetrics || !graphInsights) return null;
    const roles: string[] = [];
    if (selectedMetrics.fanIn >= 4) {
      roles.push("Pivot structurel (fort fan-in) : modifier ce fichier impacte de nombreux dépendants.");
    }
    if (selectedMetrics.isEntryPoint) {
      roles.push("Point d'entrée : aucun appelant local, orchestre le reste du module.");
    } else if (selectedMetrics.fanOut >= 4) {
      roles.push("Orchestrateur (fort fan-out) : coordonne plusieurs dépendances.");
    }
    if (selectedMetrics.fanOut === 0 && selectedMetrics.fanIn > 0) {
      roles.push("Fondation (couche C0) : aucune dépendance locale, pur socle réutilisé.");
    }
    if (graphInsights.cycleNodes.has(selectedMetrics.id)) {
      roles.push("Impliqué dans un cycle d'imports : à surveiller pour le découplage.");
    }
    if (!roles.length) {
      roles.push("Module intermédiaire : relie les fondations aux couches supérieures.");
    }
    return roles;
  }, [selectedMetrics, graphInsights]);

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
        <button data-tuto="cm-explore" className="hud-btn primary" onClick={() => runExploration(false)} disabled={!cwd || busyGraph}>
          {busyGraph ? "EXPLORATION…" : "↺ EXPLORER (GRAPHE)"}
        </button>
        <button className="hud-btn" onClick={() => runExploration(true)} disabled={!cwd || busyGraph} title="Ré-analyse complète de tous les fichiers">
          ⟳ COMPLET
        </button>
        <button data-tuto="cm-ai" className="hud-btn" onClick={runAiAnalysis} disabled={!graph || busyAi} title="Génère une synthèse architecturale via l'IA à partir du graphe">
          {busyAi ? "ANALYSE IA…" : "✨ ANALYSE IA"}
        </button>

        <div data-tuto="cm-search" className="cm-search-wrap">
          <input
            className="cm-search"
            placeholder="Rechercher un fichier par nom…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && fileMatches.length > 0) {
                selectFile(fileMatches[0]);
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
                    selectFile(f);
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

        <div className="cm-nav-hist">
          <button className="hud-btn" onClick={goBack} disabled={histIdx <= 0} title="Fichier précédent">
            ←
          </button>
          <button className="hud-btn" onClick={goForward} disabled={histIdx >= history.length - 1} title="Fichier suivant">
            →
          </button>
        </div>

        <button
          className={`hud-btn ${showGuide ? "on" : ""}`}
          onClick={() => setShowGuide((v) => !v)}
          title="Afficher ou masquer le guide de lecture de la carte active"
        >
          ? GUIDE
        </button>
      </div>

      {/* Barre d'onglets des vues + fil d'Ariane du fichier sélectionné */}
      <div className="cm-nav-bar">
        <div data-tuto="cm-tabs" className="cm-tabs">
          <button
            className={`cm-tab ${viewMode === "gravity" ? "on" : ""}`}
            onClick={() => setViewMode("gravity")}
            title="Graphe orienté avec gravité / taille (fan-in, hubs, cycles)"
          >
            ◎ Gravité
          </button>
          <button
            className={`cm-tab ${viewMode === "layers" ? "on" : ""}`}
            onClick={() => setViewMode("layers")}
            title="Vue hiérarchique par couches DAG et imports à contresens"
          >
            ▥ Couches
          </button>
          <button
            className={`cm-tab ${viewMode === "heatmap" ? "on" : ""}`}
            onClick={() => setViewMode("heatmap")}
            title="Treemap / carte de chaleur (surface & métrique de risque)"
          >
            ▦ Heatmap
          </button>
          <button
            className={`cm-tab ${viewMode === "focus" ? "on" : ""}`}
            onClick={() => setViewMode("focus")}
            title="Vue hybride Focus + Contexte (ancêtres & descendants sans recentrer)"
          >
            ⌖ Focus+
          </button>
          <button
            className={`cm-tab ${viewMode === "3d" ? "on" : ""}`}
            onClick={() => setViewMode("3d")}
            title="Carte 3D interactive"
          >
            ❖ 3D
          </button>
          <button
            className={`cm-tab ${viewMode === "domains" ? "on" : ""}`}
            onClick={() => setViewMode("domains")}
            title="Carte par Domaines et Focus P1/P2"
          >
            ◈ Domaines
          </button>
          <button
            className={`cm-tab ${viewMode === "flow" ? "on" : ""}`}
            onClick={() => setViewMode("flow")}
            title="Tracer l'ordre d'exécution d'un flux (ex: login, saveTicket)"
          >
            ⇶ Flux
          </button>
        </div>

        {selectedId && (
          <div className="cm-crumb">
            <span>Cible :</span>
            <code title={selectedId}>{selectedId}</code>
            {viewMode !== "domains" && (
              <button className="hud-btn" onClick={() => setViewMode("domains")} title="Ouvrir la fiche détaillée P1/P2">
                ◈ P1/P2
              </button>
            )}
            {viewMode !== "focus" && (
              <button className="hud-btn" onClick={() => setViewMode("focus")} title="Voir le rayon d'impact ancêtres/descendants">
                ⌖ Impact
              </button>
            )}
            <button className="hud-btn" onClick={() => selectFile(null)} title="Effacer la sélection">
              ✕
            </button>
          </div>
        )}
      </div>

      {showGuide && (
        <div className="cm-guide">
          <div className="cm-guide-body">
            <b>{VIEW_GUIDES[viewMode].title}</b>
            <span>
              <em>Lire :</em> {VIEW_GUIDES[viewMode].read}
            </span>
            <span>
              <em>Idéal pour :</em> {VIEW_GUIDES[viewMode].ideal}
            </span>
          </div>
          <button className="cm-guide-close" onClick={() => setShowGuide(false)} title="Masquer le guide">
            ✕
          </button>
        </div>
      )}

      {statusMsg && <div className="cm-status">{statusMsg}</div>}

      {!graph ? (
        <div className="cm-empty">
          <div>
            <p>Aucune carte de code trouvée pour ce projet (<code>.pulsesdeck/code-graph.json</code>).</p>
            <button data-tuto="cm-explore" className="hud-btn primary" onClick={() => runExploration(false)} disabled={!cwd || busyGraph}>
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
                onSelect={selectFile}
              />
            ) : viewMode === "gravity" ? (
              <CodeMapGravity
                nodes={graph.nodes}
                selectedId={selectedId}
                filter={filter}
                domainFilter={domainFilter}
                onSelect={selectFile}
              />
            ) : viewMode === "layers" ? (
              <CodeMapLayers
                nodes={graph.nodes}
                selectedId={selectedId}
                filter={filter}
                domainFilter={domainFilter}
                onSelect={selectFile}
              />
            ) : viewMode === "heatmap" ? (
              <CodeMapHeatmap
                nodes={graph.nodes}
                selectedId={selectedId}
                filter={filter}
                domainFilter={domainFilter}
                onSelect={selectFile}
              />
            ) : viewMode === "focus" ? (
              <CodeMapFocusContext
                nodes={graph.nodes}
                selectedId={selectedId}
                filter={filter}
                domainFilter={domainFilter}
                onSelect={selectFile}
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
                          selectFile(f);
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
                              selectFile(st.file);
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
                  <button className="tv-prox-btn" onClick={() => selectFile(null)}>← Vue Domaines</button>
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
                        <button key={by} className="cm-node-card p2-in" onClick={() => selectFile(by)} title={by}>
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
                        <button key={imp} className="cm-node-card p2-out" onClick={() => selectFile(imp)} title={imp}>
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
                          onClick={() => selectFile(f.file)}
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
          <div data-tuto="cm-side" className="cm-side">
            <div className="cm-kpis">
              <div><b>{graph.stats?.totalFiles ?? Object.keys(graph.nodes).length}</b><span>Fichiers</span></div>
              <div><b>{graph.analysis?.totalFunctions ?? 0}</b><span>Fonctions</span></div>
              <div><b>{graph.analysis?.totalLinks ?? 0}</b><span>Liens</span></div>
              <div><b>{graph.sha ?? "—"}</b><span>Commit</span></div>
            </div>

            <div className="cm-panel">
              {selectedMetrics && (
                <div className="cm-sec cm-crit-card">
                  <div className="tv-h">
                    <span>Criticité · {selectedMetrics.label}</span>
                    <span>
                      C{graphInsights?.layerOf.get(selectedMetrics.id) ?? 0} · {selectedMetrics.fanIn}↙ {selectedMetrics.fanOut}↗
                    </span>
                  </div>
                  {selectedRoleSummary && (
                    <div className="cm-role-notes">
                      {selectedRoleSummary.map((r) => (
                        <p key={r}>{r}</p>
                      ))}
                    </div>
                  )}
                  <div className="cm-crit-row">
                    <div>
                      <b>1. Structurelle (fan-in)</b>
                      <span>{selectedMetrics.structuralCriticality}/100</span>
                    </div>
                    <div className="cm-crit-bar">
                      <i style={{ width: `${selectedMetrics.structuralCriticality}%`, background: "#f59e0b" }} />
                    </div>
                    <small>Dépendants directs : {selectedMetrics.fanIn} (impact si cassé)</small>
                  </div>
                  <div className="cm-crit-row">
                    <div>
                      <b>2. Orchestration (fan-out)</b>
                      <span>{selectedMetrics.orchestrationCriticality}/100</span>
                    </div>
                    <div className="cm-crit-bar">
                      <i style={{ width: `${selectedMetrics.orchestrationCriticality}%`, background: "#38bdf8" }} />
                    </div>
                    <small>
                      Imports : {selectedMetrics.fanOut} · Exports : {selectedMetrics.exportCount}
                      {selectedMetrics.isEntryPoint ? " · Point d'entrée" : ""}
                    </small>
                  </div>
                </div>
              )}

              {graphInsights && (
                <div className="cm-sec cm-insights">
                  <div className="tv-h">
                    <span>Comprendre ce graphe</span>
                    <span>Diagnostic</span>
                  </div>
                  <div className="cm-insight-badges">
                    <button
                      className={`cm-ins-pill ${graphInsights.cycleCount > 0 ? "warn" : "ok"}`}
                      onClick={() => setViewMode("gravity")}
                      title="Ouvrir la vue Gravité pour voir les cycles"
                    >
                      ↺ {graphInsights.cycleCount} cycle{graphInsights.cycleCount > 1 ? "s" : ""}
                    </button>
                    <button
                      className={`cm-ins-pill ${graphInsights.reverseCount > 0 ? "warn" : "ok"}`}
                      onClick={() => setViewMode("layers")}
                      title="Ouvrir la vue Couches pour voir les imports à contresens"
                    >
                      ⚠ {graphInsights.reverseCount} contresens
                    </button>
                    <button
                      className="cm-ins-pill"
                      onClick={() => setViewMode("heatmap")}
                      title="Ouvrir la Heatmap pour voir les zones sensibles"
                    >
                      🛡 {graphInsights.sensitiveCount} sensibles
                    </button>
                  </div>

                  {graphInsights.topStructural.length > 0 && (
                    <div className="cm-ins-group">
                      <small>Piliers structurels (ne pas casser) :</small>
                      {graphInsights.topStructural.map((m) => (
                        <button
                          key={`st-${m.id}`}
                          className={`tv-chip ${selectedId === m.id ? "on" : ""}`}
                          onClick={() => selectFile(m.id)}
                          title={m.id}
                        >
                          <span>{m.label}</span>
                          <i>{m.fanIn}↙</i>
                        </button>
                      ))}
                    </div>
                  )}

                  {graphInsights.topOrchestrators.length > 0 && (
                    <div className="cm-ins-group">
                      <small>Chefs d'orchestre (coordonnent le flux) :</small>
                      {graphInsights.topOrchestrators.map((m) => (
                        <button
                          key={`or-${m.id}`}
                          className={`tv-chip ${selectedId === m.id ? "on" : ""}`}
                          onClick={() => selectFile(m.id)}
                          title={m.id}
                        >
                          <span>{m.label}</span>
                          <i>{m.fanOut}↗</i>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="cm-sec">
                <div className="tv-h"><span>Fonctions clefs</span><span>{graph.analysis?.keyFunctions.length ?? 0}</span></div>
                {(graph.analysis?.keyFunctions ?? []).slice(0, 12).map((kf) => (
                  <button
                    key={`${kf.file}#${kf.name}`}
                    className={`tv-chip cm-kf-chip ${selectedId === kf.file ? "on" : ""}`}
                    onClick={() => (viewMode === "flow" ? openFlow(`${kf.file}#${kf.name}`) : selectFile(kf.file))}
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
                    onClick={() => selectFile(hf.file)}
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
