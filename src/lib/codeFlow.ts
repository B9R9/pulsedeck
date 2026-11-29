export interface FlowFunctionInfo {
  line: number;
  calls: string[];
  lines?: number;
  complexity?: number;
  sensitiveTags?: string[];
}

export interface FlowGraphNode {
  exports?: string[];
  imports?: string[];
  importedBy?: string[];
  functions?: Record<string, FlowFunctionInfo>;
}

export interface FlowStep {
  order: number;
  depth: number;
  ref: string; // "file#fn"
  file: string;
  name: string;
  line: number;
  parentRef: string | null;
  sensitiveTags: string[];
  complexity: number;
  cycle?: boolean;
}

export interface FlowTrace {
  entry: string; // "file#fn"
  steps: FlowStep[];
  filesInvolved: string[];
}

export interface FlowCandidate {
  ref: string;
  file: string;
  name: string;
  line: number;
  callsCount: number;
  score: number;
}

const SYNONYMS: Record<string, string[]> = {
  creation: ["create", "new", "add", "save", "init", "draft", "generate", "build"],
  creer: ["create", "new", "add", "save", "init", "draft", "generate", "build"],
  nouveau: ["new", "create", "add", "draft"],
  nouvelle: ["new", "create", "add", "draft"],
  feat: ["feature", "epic"],
  feature: ["feat", "feature"],
  suppression: ["delete", "remove", "trash", "close"],
  supprimer: ["delete", "remove", "trash", "close"],
  modifier: ["edit", "update", "save", "upsert"],
  edition: ["edit", "update", "save"],
  connexion: ["login", "auth", "session", "connect"],
  login: ["login", "auth", "signin", "session"],
  lancer: ["start", "run", "launch", "open", "exec"],
  demarrer: ["start", "run", "launch", "init"],
  carte: ["map", "graph", "code"],
  flux: ["flow", "workflow", "session"],
  analyser: ["analyze", "analyse", "measure", "audit", "check"],
  analyse: ["analyze", "analyse", "measure", "audit", "check"],
  ticket: ["ticket", "csv", "md"],
  fichier: ["file", "fs", "read", "write"],
};

function stripAccents(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function expandTokens(query: string): string[][] {
  const words = stripAccents(query)
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2);
  return words.map((w) => {
    const alts = new Set<string>([w]);
    for (const [k, list] of Object.entries(SYNONYMS)) {
      if (k === w || k.startsWith(w) || w.startsWith(k)) {
        list.forEach((x) => alts.add(x));
      }
    }
    return Array.from(alts);
  });
}

/** Liste les fonctions du graphe pouvant servir de point d'entrée de flux, avec matching multi-mots FR/EN. */
export function findFlowCandidates(nodes: Record<string, FlowGraphNode>, query: string): FlowCandidate[] {
  const groups = expandTokens(query);
  const out: FlowCandidate[] = [];

  for (const [file, node] of Object.entries(nodes)) {
    const fileLow = stripAccents(file);
    for (const [name, info] of Object.entries(node.functions ?? {})) {
      const nameLow = stripAccents(name);
      const callsLow = stripAccents((info.calls ?? []).join(" "));
      let score = 0;

      if (groups.length > 0) {
        let matchedGroups = 0;
        for (const alts of groups) {
          let bestGroupScore = 0;
          for (const alt of alts) {
            if (nameLow === alt) bestGroupScore = Math.max(bestGroupScore, 12);
            else if (nameLow.includes(alt)) bestGroupScore = Math.max(bestGroupScore, 8);
            else if (fileLow.includes(alt)) bestGroupScore = Math.max(bestGroupScore, 5);
            else if (callsLow.includes(alt)) bestGroupScore = Math.max(bestGroupScore, 3);
          }
          if (bestGroupScore > 0) {
            matchedGroups++;
            score += bestGroupScore;
          }
        }
        if (matchedGroups === 0) continue;
        // Bonus fort si tous les mots de la requête ont matché
        if (matchedGroups === groups.length) score += 15;
      }

      const callsCount = (info.calls ?? []).length;
      score += Math.min(8, callsCount);
      // Bonus léger pour les points d'entrée UI / composants ou fonctions exportées
      if (file.includes("components/") || (node.exports ?? []).includes(name)) score += 2;

      out.push({
        ref: `${file}#${name}`,
        file,
        name,
        line: info.line,
        callsCount,
        score,
      });
    }
  }

  return out.sort((a, b) => b.score - a.score || b.callsCount - a.callsCount || a.name.localeCompare(b.name));
}

/** Trace dans l'ordre (DFS pré-ordre) la chaîne d'appels depuis `entryRef` ("file#fn"). */
export function traceExecutionFlow(
  nodes: Record<string, FlowGraphNode>,
  entryRef: string,
  maxDepth = 5,
  maxSteps = 60,
): FlowTrace {
  const steps: FlowStep[] = [];
  const filesOrdered: string[] = [];
  const filesSeen = new Set<string>();
  const activeStack = new Set<string>();
  const visited = new Set<string>();

  const parseRef = (ref: string): { file: string; name: string } => {
    const idx = ref.indexOf("#");
    return idx === -1 ? { file: ref, name: "default" } : { file: ref.slice(0, idx), name: ref.slice(idx + 1) };
  };

  const walk = (ref: string, depth: number, parentRef: string | null) => {
    if (steps.length >= maxSteps || depth > maxDepth) return;
    const { file, name } = parseRef(ref);
    const info = nodes[file]?.functions?.[name];
    const isCycle = activeStack.has(ref);

    steps.push({
      order: steps.length + 1,
      depth,
      ref,
      file,
      name,
      line: info?.line ?? 1,
      parentRef,
      sensitiveTags: info?.sensitiveTags ?? [],
      complexity: info?.complexity ?? 1,
      cycle: isCycle || undefined,
    });
    if (!filesSeen.has(file)) {
      filesSeen.add(file);
      filesOrdered.push(file);
    }

    if (isCycle || visited.has(ref) || !info) return;
    visited.add(ref);
    activeStack.add(ref);

    for (const nextRef of info.calls ?? []) {
      walk(nextRef, depth + 1, ref);
    }

    activeStack.delete(ref);
  };

  walk(entryRef, 0, null);
  return {
    entry: entryRef,
    steps,
    filesInvolved: filesOrdered,
  };
}
