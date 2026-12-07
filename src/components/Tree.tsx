import { Fragment, useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import { BRANCH_GROUP_LABEL, PR_GROUP_LABEL, matchTicketGit, useGhOverview } from "../lib/ghTicket";
import { useStore } from "../lib/store";
import type { LinkType, Ticket, TicketType } from "../lib/types";
import { LINK_LABELS, LINK_TYPES, STATUS_LABELS, TYPE_LABELS, isLeaf } from "../lib/types";
import { childrenOf, pulsesUnder, saveTicket, sameKind } from "../lib/vault";
import { canLaunchParallelCycle } from "../lib/workflow";
import { AutoModeToggle } from "./AutoModeToggle";

/** Types qu'on peut ajouter sous chaque type. La hiérarchie est facultative : tout peut aussi être posé à la racine. */
const CHILD_TYPES: Record<TicketType, TicketType[]> = { flow: ["feature"], feature: ["cycle"], cycle: ["pulse", "bug"], pulse: [], bug: [] };
const ROOT_ORDER: TicketType[] = ["flow", "feature", "cycle", "pulse", "bug"];

/**
 * Arbre de gestion manuelle : Features › Cycles › Pulses / Fix, avec cycles, pulses et fix aussi posables seuls.
 * Créer (+), modifier (clic), réordonner (↑↓), découper avec Claude (✨), lancer (▶).
 */
export function Tree({ focus, onEdit, onCreate, terminals, onOpenTerminal, onLaunched, onSelect, selected }: { selected: string | null; onSelect: (t: Ticket) => void; focus: string | null; onEdit: (t: Ticket) => void; onCreate: (parent: string | null, type: TicketType) => void; terminals: Record<string, string>; onOpenTerminal: (sessionId: string) => void; onLaunched: () => void }) {
  const s = useStore();
  const { project, tickets: rawTickets, run, planning } = s;
  const tickets = useMemo(() => {
    const byId = new Map<string, Ticket>();
    for (const t of rawTickets) byId.set(t.id, t);
    return [...byId.values()];
  }, [rawTickets]);
  const gh = useGhOverview(project?.repo);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [kinds, setKinds] = useState<TicketType[]>([]);
  const [q, setQ] = useState("");
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const filtering = kinds.length > 0 || q.trim() !== "";

  useEffect(() => {
    if (!menuFor) return;
    const close = () => setMenuFor(null);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("click", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuFor]);

  if (!project) return null;

  const busy = !!run.current || !!run.awaiting || !!planning;
  const activeRuns = run.activeRuns ?? (run.current ? [run.current] : []);
  const isOpen = (id: string) => open[id] ?? (id === focus || tickets.some((t) => t.parent === id && t.id === run.current?.ticketId));
  const toggle = (id: string) => setOpen({ ...open, [id]: !isOpen(id) });
  const ids = new Set(tickets.map((t) => t.id));
  const roots = tickets.filter((t) => !t.parent || !ids.has(t.parent));

  // Liens entrants (pour afficher « bloqué par … » même si seul le bloqueur déclare le lien).
  const incoming = useMemo(() => {
    const map = new Map<string, { type: LinkType; from: string }[]>();
    for (const tk of tickets) {
      for (const lt of LINK_TYPES) {
        for (const target of tk.links[lt] ?? []) {
          const list = map.get(target) ?? [];
          list.push({ type: lt, from: tk.id });
          map.set(target, list);
        }
      }
    }
    return map;
  }, [tickets]);

  const startAdd = (parent: string | null, type: TicketType) => {
    if (parent) setOpen({ ...open, [parent]: true });
    onCreate(parent, type);
  };

  const siblingsOf = (t: Ticket) =>
    (t.parent && ids.has(t.parent) ? childrenOf(tickets, t.parent) : roots.filter((r) => r.type === t.type))
      .filter((x) => sameKind(x.type, t.type))
      .sort((a, b) => a.order - b.order);

  const move = async (t: Ticket, dir: -1 | 1) => {
    const sibs = siblingsOf(t);
    const i = sibs.findIndex((x) => x.id === t.id);
    if (!sibs[i + dir]) return;
    sibs.splice(i, 1);
    sibs.splice(i + dir, 0, t);
    for (const [k, x] of sibs.entries()) {
      if (x.order !== k + 1) {
        x.order = k + 1;
        await saveTicket(x);
      }
    }
    await s.reloadTickets();
  };

  const rendered = new Set<string>();
  const row = (t: Ticket, depth: number, index: number, count: number) => {
    if (rendered.has(t.id)) return null;
    rendered.add(t.id);
    const kids = childrenOf(tickets, t.id);
    const ps = isLeaf(t) ? [] : pulsesUnder(tickets, t);
    const done = ps.filter((p) => p.status === "done").length;
    const childTypes = CHILD_TYPES[t.type];
    const canHaveKids = childTypes.length > 0 && !filtering;
    return (
      <>
        <div
          className={`tree-row ${t.type} ${t.status} ${t.id === selected ? "focus" : ""} ${t.id === run.current?.ticketId ? "live" : ""} ${menuFor === t.id ? "menu-open" : ""}`}
          style={{ paddingLeft: 6 + depth * 14 }}
          onClick={() => {
            if (!t.parent) s.setFocus(t.id);
            onSelect(t);
            if (canHaveKids) toggle(t.id);
          }}
          title={`${TYPE_LABELS[t.type]} ${t.id} · ${t.title} — ${STATUS_LABELS[t.status]}`}
        >
          {canHaveKids ? (
            <button
              className="tree-caret"
              onClick={(e) => {
                e.stopPropagation();
                toggle(t.id);
              }}
            >
              {isOpen(t.id) ? "▾" : "▸"}
            </button>
          ) : (
            <span className="tree-caret" />
          )}
          <span className={`dot ${t.status}`} />
          <span className="tree-id">{t.id}</span>
          <span className="tree-title">{t.title}</span>
          {terminals[t.id] && (
            <button className="tree-term" title="Voir le terminal" onClick={(e) => { e.stopPropagation(); onOpenTerminal(terminals[t.id]); }}>
              ⌨ terminal
            </button>
          )}
          {(() => {
            const { branch, pr } = matchTicketGit(t.id, gh);
            if (!branch && !pr) return null;
            return (
              <span className="tree-links">
                {branch && (
                  <span
                    className={`tree-link-badge gh-branch ${branch.group}`}
                    title={`Branche créée : ${branch.name} (${BRANCH_GROUP_LABEL[branch.group]})`}
                  >
                    ⎇ {branch.group === "merged" ? "mergée" : "branche"}
                  </span>
                )}
                {pr && (
                  <button
                    className={`tree-link-badge gh-pr ${pr.group}`}
                    title={`PR #${pr.number} · ${PR_GROUP_LABEL[pr.group]} — cliquer pour ouvrir`}
                    onClick={(e) => {
                      e.stopPropagation();
                      api.ghOpenPr(project.repo, pr.number).catch(() => {});
                    }}
                  >
                    #{pr.number} {PR_GROUP_LABEL[pr.group]}
                  </button>
                )}
              </span>
            );
          })()}
          {(() => {
            const outLinks = LINK_TYPES.flatMap((lt) => (t.links[lt] ?? []).map((id) => ({ lt, id })));
            const inBlocks = (incoming.get(t.id) ?? []).filter((x) => x.type === "blocks");
            if (!outLinks.length && !inBlocks.length) return null;
            const tip = [
              ...outLinks.map((l) => `${LINK_LABELS[l.lt]} ${l.id}`),
              ...inBlocks.map((b) => `bloqué par ${b.from}`),
            ].join(" · ");
            return (
              <span className="tree-links" title={tip}>
                {outLinks.slice(0, 2).map((l) => (
                  <span key={`${l.lt}-${l.id}`} className={`tree-link-badge lt-${l.lt}`}>
                    {l.lt === "blocks" ? `⛔ ${l.id}` : l.lt === "depends_on" ? `⏳ ${l.id}` : l.lt === "duplicate" ? `≡ ${l.id}` : `🔗 ${l.id}`}
                  </span>
                ))}
                {inBlocks.slice(0, 1).map((b) => (
                  <span key={`in-${b.from}`} className="tree-link-badge lt-blocked">
                    🔒 {b.from}
                  </span>
                ))}
                {outLinks.length + inBlocks.length > 3 && (
                  <span className="tree-link-badge">+{outLinks.length + inBlocks.length - 3}</span>
                )}
              </span>
            );
          })()}
          {ps.length > 0 && !isLeaf(t) && <span className="tree-count">{done}/{ps.length}</span>}
          {planning === t.id && (
            <span className="tree-planning-pill" title={s.planningStep ?? "Découpe IA en cours…"}>
              <i className="pulse-orb sm" /> IA…
            </span>
          )}
          <span className="tree-actions" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="tree-action-trigger"
              title="Actions du ticket"
              aria-expanded={menuFor === t.id}
              onClick={() => setMenuFor(menuFor === t.id ? null : t.id)}
            >
              Actions ▾
            </button>
            {menuFor === t.id && (
              <div className="tree-action-menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  className="go"
                  disabled={
                    busy &&
                    !(
                      t.type === "cycle" &&
                      !run.awaiting &&
                      !planning &&
                      canLaunchParallelCycle(t, tickets, activeRuns, project.mode, {
                        autopilot: project.maxParallelAutopilotCycles,
                        copilot: project.maxParallelCopilotCycles,
                      }).ok
                    )
                  }
                  onClick={() => {
                    setMenuFor(null);
                    setOpen({ ...open, [t.id]: true });
                    s.launch(t, project.mode);
                  }}
                >
                  ⚡ Lancer IA ({s.settings.engine === "agy" ? "AGY" : s.settings.engine === "local" ? "Local" : "Claude"})
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="go"
                  disabled={
                    busy &&
                    !(
                      t.type === "cycle" &&
                      !run.awaiting &&
                      !planning &&
                      canLaunchParallelCycle(t, tickets, activeRuns, project.mode, {
                        autopilot: project.maxParallelAutopilotCycles,
                        copilot: project.maxParallelCopilotCycles,
                      }).ok
                    )
                  }
                  onClick={() => {
                    setMenuFor(null);
                    s.openInTerminal(t);
                    if (s.settings.terminalApp === "integrated") onLaunched();
                  }}
                >
                  ▶ Lancer dans le Terminal
                </button>
                {canHaveKids && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={
                    busy &&
                    !(
                      t.type === "cycle" &&
                      !run.awaiting &&
                      !planning &&
                      canLaunchParallelCycle(t, tickets, activeRuns, project.mode, {
                        autopilot: project.maxParallelAutopilotCycles,
                        copilot: project.maxParallelCopilotCycles,
                      }).ok
                    )
                  }
                    onClick={() => {
                      setMenuFor(null);
                      setOpen({ ...open, [t.id]: true });
                      s.plan(t);
                    }}
                  >
                    ✨ Découper avec l'IA
                  </button>
                )}
                <div className="tree-action-sep" />
                <button type="button" role="menuitem" onClick={() => { setMenuFor(null); onEdit(t); }}>
                  ✎ Modifier la fiche
                </button>
                {childTypes.map((ct) => (
                  <button key={ct} type="button" role="menuitem" onClick={() => { setMenuFor(null); startAdd(t.id, ct); }}>
                    {ct === "bug" ? "▲" : "+"} Ajouter : {TYPE_LABELS[ct]}
                  </button>
                ))}
                <div className="tree-action-sep" />
                <button type="button" role="menuitem" disabled={index === 0} onClick={() => { setMenuFor(null); move(t, -1); }}>
                  ↑ Monter
                </button>
                <button type="button" role="menuitem" disabled={index === count - 1} onClick={() => { setMenuFor(null); move(t, 1); }}>
                  ↓ Descendre
                </button>
              </div>
            )}
          </span>
        </div>
        {canHaveKids && isOpen(t.id) && (
          <>
            {kids.map((k, i) => (
              <Fragment key={k.id}>{row(k, depth + 1, i, kids.length)}</Fragment>
            ))}
            {kids.length === 0 && (
              <div className="tree-empty" style={{ paddingLeft: 26 + (depth + 1) * 14 }}>
                vide · + pour ajouter, ✨ pour découper
              </div>
            )}
          </>
        )}
      </>
    );
  };

  const needle = q.trim().toLowerCase();
  const matches = tickets
    .filter((t) => (!kinds.length || kinds.includes(t.type)) && (!needle || `${t.id} ${t.title} ${t.body}`.toLowerCase().includes(needle)))
    .sort((a, b) => ROOT_ORDER.indexOf(a.type) - ROOT_ORDER.indexOf(b.type) || a.order - b.order);
  const sections = ROOT_ORDER.map((type) => ({ type, items: roots.filter((r) => r.type === type).sort((a, b) => a.order - b.order) }));
  return (
    <div className="tree">
      <div className="tree-head">
        <div className="hud-title">À FAIRE</div>
        <AutoModeToggle compact />
      </div>
      <div className="tree-new">
        {ROOT_ORDER.map((type) => (
          <button key={type} className="tree-add" title={`Nouveau : ${TYPE_LABELS[type]} (seul, sans parent)`} onClick={() => startAdd(null, type)}>
            + {TYPE_LABELS[type].toUpperCase()}
          </button>
        ))}
      </div>
      <div className="tree-filter">
        {ROOT_ORDER.map((type) => (
          <button key={type} className={kinds.includes(type) ? "on" : ""} onClick={() => setKinds(kinds.includes(type) ? kinds.filter((k) => k !== type) : [...kinds, type])}>
            {TYPE_LABELS[type]}
          </button>
        ))}
        <input placeholder="Chercher un mot…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {filtering && matches.map((t, i) => <Fragment key={t.id}>{row(t, 0, i, matches.length)}</Fragment>)}
      {filtering && matches.length === 0 && <div className="faint">Aucun résultat.</div>}
      {!filtering && roots.length === 0 && <div className="faint">Rien pour l'instant. Tape une demande en bas, ou utilise les boutons +.</div>}
      {!filtering && sections.map(({ type, items }) =>
        items.length === 0 ? null : (
          <Fragment key={type}>
            {type !== "feature" && <div className="tree-group">{TYPE_LABELS[type]} · sans parent</div>}
            {items.map((r, i) => (
              <Fragment key={r.id}>{row(r, 0, i, items.length)}</Fragment>
            ))}
          </Fragment>
        ),
      )}
      <div className="tree-help faint">
        Un flow, une feature, un cycle, une pulse ou un fix peut vivre seul ou sous son parent. Clic : sélection. Survol : bouton Actions.
      </div>
    </div>
  );
}
