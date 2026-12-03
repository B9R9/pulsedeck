import { useCallback, useEffect, useState } from "react";

export type TutorialPageId = "main" | "board" | "github" | "map" | "quickstart";

interface TutorialStep {
  title: string;
  target?: string;
  goal: string;
  how: string[];
  tip?: string;
}

interface PageTutorial {
  id: TutorialPageId;
  label: string;
  badge: string;
  steps: TutorialStep[];
}

const TUTORIALS: PageTutorial[] = [
  {
    id: "main",
    label: "Vue principale",
    badge: "HUD",
    steps: [
      {
        title: "Sélecteur de projet",
        target: "[data-tuto='project-switch']",
        goal: "Basculer entre vos projets ou ouvrir un nouveau dossier local.",
        how: [
          "Choisis « 📁 Ouvrir un dossier (Finder)… » pour analyser automatiquement un dépôt (Git, stack, README, /wf).",
          "Les tickets sont stockés dans .pulsesdeck/tickets/tickets.csv dans le dossier du projet.",
        ],
      },
      {
        title: "Vues générales (Tickets · GitHub · Carte)",
        target: "[data-tuto='nav-views']",
        goal: "Ouvrir les 3 vues globales du projet en plein écran.",
        how: [
          "Tickets : tableau global des statuts et Carte 2D des dépendances.",
          "GitHub : PRs ouvertes, checks CI et gestion des branches.",
          "Carte : exploration visuelle du code, criticité et rayon d'impact.",
        ],
      },
      {
        title: "Choix du moteur IA (CLAUDE / AGY)",
        target: "[data-tuto='engine-toggle']",
        goal: "Choisir le CLI qui exécute vos pulses et analyses IA.",
        how: [
          "Bascule entre Claude Code (claude) et Antigravity (agy).",
          "⚠ Sans Claude CLI ni Antigravity CLI installé sur la machine, aucune action IA ne fonctionnera.",
        ],
      },
      {
        title: "Mode AUTO / Manuel",
        target: "[data-tuto='auto-toggle']",
        goal: "Contrôler l'enchaînement automatique des pulses.",
        how: [
          "AUTO activé : toutes les pulses s'enchaînent seules jusqu'à la fin ou au premier échec.",
          "AUTO désactivé : PulseDeck s'arrête après chaque pulse pour ta validation humaine.",
        ],
      },
      {
        title: "Gestion multi-écran",
        target: "[data-tuto='multiscreen-btn']",
        goal: "Détacher des panneaux (Carte, Workflow, Flux & Carnet) sur d'autres écrans.",
        how: [
          "Ouvre la configuration multi-moniteurs pour envoyer la Carte ou le Carnet sur un second écran.",
        ],
      },
      {
        title: "Panneau de gauche : Features / Cycles / Pulses",
        target: "[data-tuto='left-tickets']",
        goal: "Créer, réordonner et lancer manuellement des tickets.",
        how: [
          "Clique + FEATURE / + CYCLE / + PULSE / + FIX (✨ Suggestion IA complète le ticket en lisant le code).",
          "Survole une ligne pour réordonner (↑ ↓), découper (✨) ou lancer (▶).",
          "Clique sur un ticket pour ouvrir sa fiche et le bouton ⌨ Terminal (session interactive).",
        ],
      },
      {
        title: "Scène centrale : Fichiers, Agents & Workflow",
        target: "[data-tuto='stage-center']",
        goal: "Suivre en direct les agents actifs et les fichiers touchés.",
        how: [
          "Les satellites violets montrent les agents en cours et leur dernière action.",
          "Le graphe du workflow (/wf-*) s'allume étape par étape jusqu'à la validation (HITL).",
        ],
      },
      {
        title: "Panneau de droite : Flux & Carnet",
        target: "[data-tuto='right-panel']",
        goal: "Auditer les appels d'outils en temps réel et le journal de run.",
        how: [
          "FLUX : captures locales via hooks (lectures, éditions, commandes).",
          "CARNET : suit automatiquement le dernier fichier docs/runs/run-*.md.",
        ],
      },
      {
        title: "Barre de commande du bas",
        target: "[data-tuto='command-bar']",
        goal: "Piloter l'app au clavier en langage naturel.",
        how: [
          "Tape une nouvelle demande (« ajoute un export CSV ») pour lancer le découpage et l'exécution.",
          "Commandes rapides pendant un run : pause, go, valide, relance, stop.",
        ],
        tip: "Requiert Claude CLI ou Antigravity CLI pour les actions IA.",
      },
    ],
  },
  {
    id: "map",
    label: "Carte du code",
    badge: "CODE",
    steps: [
      {
        title: "Générer / actualiser le graphe",
        target: "[data-tuto='cm-explore']",
        goal: "Construire .pulsesdeck/code-graph.json sur n'importe quel projet.",
        how: [
          "↺ EXPLORER (GRAPHE) : mise à jour incrémentale rapide.",
          "⟳ COMPLET : ré-analyse complète de tous les fichiers.",
          "Fonctionne sans CLI IA (nécessite uniquement Node.js 20+).",
        ],
      },
      {
        title: "Synthèse architecturale IA",
        target: "[data-tuto='cm-ai']",
        goal: "Générer une explication Markdown du projet dans .pulsesdeck/code-analysis.md.",
        how: [
          "Envoie le résumé du graphe (domaines, hubs, fonctions clefs) à Claude/Antigravity.",
          "⚠ Requiert Claude CLI ou Antigravity CLI.",
        ],
      },
      {
        title: "Recherche, filtre domaine & historique ← →",
        target: "[data-tuto='cm-search']",
        goal: "Trouver un fichier instantanément et naviguer sans se perdre.",
        how: [
          "Tape un nom de fichier pour le cibler immédiatement.",
          "Utilise ← et → à droite du filtre domaine pour revenir aux fichiers précédents.",
        ],
      },
      {
        title: "Les 7 approches visuelles",
        target: "[data-tuto='cm-tabs']",
        goal: "Choisir la carte adaptée à ta question.",
        how: [
          "◎ Gravité : taille & épaisseur = fan-in ; repère les hubs critiques et cycles d'imports (rouge).",
          "▥ Couches : DAG bas (C0 fondations) → haut (UI) ; détecte les imports « à contresens ».",
          "▦ Heatmap : treemap surface × risque (fan-in, orchestration, complexité, tags sensibles 🛡).",
          "⌖ Focus+ : graphe fixe éclairant ancêtres (ambre) et descendants (cyan) sans tout recentrer.",
          "❖ 3D · ◈ Domaines (fiche P1/P2) · ⇶ Flux (ordre d'exécution).",
        ],
      },
      {
        title: "Diagnostic & Criticité (panneau droit)",
        target: "[data-tuto='cm-side']",
        goal: "Comprendre le graphe et mesurer le risque avant modification.",
        how: [
          "« Comprendre ce graphe » donne en 1 clic les cycles, contresens, piliers structurels et chefs d'orchestre.",
          "1. Criticité structurelle (fan-in) : le casser casse beaucoup d'endroits.",
          "2. Criticité d'orchestration (fan-out) : coordonne beaucoup de modules ou expose une surface clé.",
        ],
      },
    ],
  },
  {
    id: "board",
    label: "Tickets",
    badge: "BOARD",
    steps: [
      {
        title: "Tableau global des tickets",
        target: "[data-tuto='nav-views']",
        goal: "Suivre l'état de toutes les features, cycles et pulses.",
        how: [
          "Les colonnes regroupent les tickets par statut (todo, running, review, done, failed).",
          "Clique sur « Carte 2D » dans la barre du tableau pour visualiser les dépendances inter-features.",
          "Synchro bidirectionnelle avec .pulsesdeck/tickets/tickets.csv et Obsidian.",
        ],
      },
    ],
  },
  {
    id: "github",
    label: "GitHub",
    badge: "GIT",
    steps: [
      {
        title: "Pull Requests & Branches",
        target: "[data-tuto='nav-views']",
        goal: "Relire, merger les PRs et archiver les branches inactives.",
        how: [
          "Prérequis : GitHub CLI (brew install gh) + gh auth login.",
          "Clic sur une PR : checks CI, commentaires, merge/squash/rebase.",
          "Branches protégées côté Rust : branche par défaut, courante et avec PR ouverte.",
        ],
      },
    ],
  },
  {
    id: "quickstart",
    label: "Démarrage",
    badge: "START",
    steps: [
      {
        title: "Prérequis sur un nouveau Mac",
        goal: "Savoir ce qui fonctionne tout de suite et ce qui requiert un CLI.",
        how: [
          "⚠ Sans Claude CLI (claude) ni Antigravity CLI (agy), les actions IA ne fonctionneront pas (pulses, ✨ Suggestion IA, ✨ Analyse IA).",
          "Les fonctions locales restent utilisables : tickets CSV, Carte du code hors Analyse IA (Node.js 20+), GitHub (gh), Obsidian.",
        ],
        tip: "Si aucun CLI IA n'est détecté, une bannière d'avertissement s'affiche en bas de l'écran.",
      },
    ],
  },
];

interface Props {
  initialPage: TutorialPageId;
  onClose: () => void;
}

interface SpotRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function PageTutorialModal({ initialPage, onClose }: Props) {
  const [pageId, setPageId] = useState<TutorialPageId>(initialPage);
  const [stepIdx, setStepIdx] = useState(0);
  const [spot, setSpot] = useState<SpotRect | null>(null);

  const page = TUTORIALS.find((t) => t.id === pageId) ?? TUTORIALS[0];
  const step = page.steps[Math.min(stepIdx, page.steps.length - 1)];

  const measure = useCallback(() => {
    if (!step.target) {
      setSpot(null);
      return;
    }
    const el = document.querySelector(step.target);
    if (!el) {
      setSpot(null);
      return;
    }
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) {
      setSpot(null);
      return;
    }
    setSpot({ left: r.left, top: r.top, width: r.width, height: r.height });
  }, [step.target]);

  useEffect(() => {
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [measure]);

  const switchPage = (id: TutorialPageId) => {
    setPageId(id);
    setStepIdx(0);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") setStepIdx((i) => Math.min(page.steps.length - 1, i + 1));
      else if (e.key === "ArrowLeft") setStepIdx((i) => Math.max(0, i - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, page.steps.length]);

  // Compute floating popover position near the spotlight target
  const popW = Math.min(580, window.innerWidth - 24);
  const popH = 370;
  let popStyle: React.CSSProperties;

  if (spot) {
    const pad = 14;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = spot.left;
    let top = spot.top + spot.height + pad;

    // Tall sidebar on left/right -> place beside it
    if (spot.height > vh * 0.45 && spot.width < vw * 0.45) {
      top = Math.max(16, Math.min(vh - popH - 16, spot.top + 24));
      if (spot.left + spot.width + pad + popW <= vw - 12) {
        left = spot.left + spot.width + pad;
      } else if (spot.left - pad - popW >= 12) {
        left = spot.left - pad - popW;
      }
    } else if (top + popH > vh - 12) {
      // Not enough space below -> place above
      top = Math.max(12, spot.top - popH - pad);
    }

    left = Math.max(12, Math.min(vw - popW - 12, left));
    top = Math.max(12, Math.min(vh - popH - 12, top));
    popStyle = { left, top, width: popW };
  } else {
    popStyle = {
      left: "50%",
      top: "50%",
      transform: "translate(-50%, -50%)",
      width: Math.min(640, window.innerWidth - 24),
    };
  }

  return (
    <div className="tuto-overlay" onClick={onClose}>
      {spot ? (
        <div
          className="tuto-spotlight"
          style={{
            left: Math.max(2, spot.left - 5),
            top: Math.max(2, spot.top - 5),
            width: spot.width + 10,
            height: spot.height + 10,
          }}
        />
      ) : (
        <div className="tuto-backdrop-dim" />
      )}

      <div className="tuto-popover" style={popStyle} onClick={(e) => e.stopPropagation()}>
        <div className="tuto-pop-top">
          <div className="tuto-pages">
            {TUTORIALS.map((t) => (
              <button
                key={t.id}
                className={`tuto-page-btn ${t.id === pageId ? "on" : ""}`}
                onClick={() => switchPage(t.id)}
              >
                <span>{t.badge}</span>
                <b>{t.label}</b>
              </button>
            ))}
          </div>
          <button className="hud-btn" onClick={onClose} title="Fermer le tutoriel">
            ✕
          </button>
        </div>

        <div className="tuto-card">
          <div className="tuto-card-head">
            <b>{step.title}</b>
            <span>
              {stepIdx + 1} / {page.steps.length}
            </span>
          </div>
          <div className="tuto-goal">
            <em>Rôle :</em> {step.goal}
          </div>
          <ul className="tuto-list">
            {step.how.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {step.tip && (
            <div className="tuto-tip">
              <b>Note :</b> {step.tip}
            </div>
          )}
        </div>

        <div className="tuto-foot">
          <div className="tuto-dots">
            {page.steps.map((s, idx) => (
              <button
                key={s.title}
                className={`tuto-dot ${idx === stepIdx ? "on" : ""}`}
                onClick={() => setStepIdx(idx)}
                title={s.title}
              />
            ))}
          </div>
          <div className="tuto-actions">
            <button
              className="hud-btn"
              disabled={stepIdx === 0}
              onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
            >
              ← Précédent
            </button>
            {stepIdx < page.steps.length - 1 ? (
              <button
                className="hud-btn primary"
                onClick={() => setStepIdx((i) => Math.min(page.steps.length - 1, i + 1))}
              >
                Suivant →
              </button>
            ) : (
              <button className="hud-btn primary" onClick={onClose}>
                Terminer ✓
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
