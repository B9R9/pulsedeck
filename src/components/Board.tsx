import { useState } from "react";
import { proposeCycles, proposePulses, type CycleProposal, type PulseProposal } from "../lib/ai";
import { useStore } from "../lib/store";
import type { RunMode, Ticket, TicketType } from "../lib/types";
import { STATUS_LABELS } from "../lib/types";
import { childrenOf, newTicket, saveProject, saveTicket } from "../lib/vault";
import { ProposalModal, ProjectModal, TicketModal } from "./Modals";

function StatusDot({ t }: { t: Ticket }) {
  return <span className={`dot ${t.status}`} title={STATUS_LABELS[t.status]} />;
}

function QuickAdd({ placeholder, onAdd }: { placeholder: string; onAdd: (title: string) => Promise<void> }) {
  const [v, setV] = useState("");
  return (
    <input
      className="quick-add"
      value={v}
      placeholder={placeholder}
      onChange={(e) => setV(e.target.value)}
      onKeyDown={async (e) => {
        if (e.key === "Enter" && v.trim()) {
          const title = v.trim();
          setV("");
          await onAdd(title);
        }
      }}
    />
  );
}

export function Board() {
  const { project, tickets, reloadTickets, reloadProjects, launch, openInTerminal, run, settings, setError } = useStore();
  const [featureId, setFeatureId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Ticket | null>(null);
  const [editProject, setEditProject] = useState(false);
  const [aiBusy, setAiBusy] = useState<string | null>(null);
  const [proposal, setProposal] = useState<{
    title: string;
    cycles?: CycleProposal[];
    pulses?: PulseProposal[];
    parent: Ticket;
  } | null>(null);

  if (!project) return <div className="empty">Crée ou choisis un projet dans la colonne de gauche.</div>;

  const features = tickets.filter((t) => t.type === "feature");
  const feature = features.find((f) => f.id === featureId) ?? features[0] ?? null;
  const cycles = feature ? childrenOf(tickets, feature.id).filter((t) => t.type === "cycle") : [];
  const busy = !!run.current;

  const create = async (type: TicketType, title: string, parent: string | null, body = "", all = tickets) => {
    const t = newTicket(project, all, type, { title, parent, body });
    await saveTicket(t);
    return t;
  };

  const add = async (type: TicketType, title: string, parent: string | null) => {
    try {
      const t = await create(type, title, parent);
      await reloadTickets();
      if (type === "feature") setFeatureId(t.id);
    } catch (e) {
      setError(String(e));
    }
  };

  const move = async (t: Ticket, dir: -1 | 1) => {
    const sibs = childrenOf(tickets, t.parent ?? "");
    const i = sibs.findIndex((x) => x.id === t.id);
    const other = sibs[i + dir];
    if (!other) return;
    // Renumérote toute la fratrie pour éviter les ordres en double.
    sibs.splice(i, 1);
    sibs.splice(i + dir, 0, t);
    for (const [k, s] of sibs.entries()) {
      if (s.order !== k + 1) {
        s.order = k + 1;
        await saveTicket(s);
      }
    }
    await reloadTickets();
  };

  const setMode = async (mode: RunMode) => {
    await saveProject({ ...project, mode });
    await reloadProjects();
  };

  const askCycles = async (f: Ticket) => {
    setAiBusy(f.id);
    try {
      const cycles = await proposeCycles(project, f, settings);
      setProposal({ title: `Cycles proposés pour ${f.id}`, cycles, parent: f });
    } catch (e) {
      setError(String(e));
    } finally {
      setAiBusy(null);
    }
  };

  const askPulses = async (c: Ticket) => {
    setAiBusy(c.id);
    try {
      const pulses = await proposePulses(project, feature ?? undefined, c, childrenOf(tickets, c.id), settings);
      setProposal({ title: `Pulses proposées pour ${c.id}`, pulses, parent: c });
    } catch (e) {
      setError(String(e));
    } finally {
      setAiBusy(null);
    }
  };

  const acceptProposal = async (cs: CycleProposal[], ps: PulseProposal[]) => {
    if (!proposal) return;
    const all = [...tickets];
    for (const c of cs) {
      const ct = await create("cycle", c.title, proposal.parent.id, c.description, all);
      all.push(ct);
      for (const p of c.pulses) all.push(await create("pulse", p.title, ct.id, p.description, all));
    }
    for (const p of ps) all.push(await create("pulse", p.title, proposal.parent.id, p.description, all));
    await reloadTickets();
  };

  const RunButtons = ({ t }: { t: Ticket }) => (
    <span className="run-buttons">
      <button className="small" disabled={busy} title={`Lancer (${project.mode === "auto" ? "auto" : "humain"})`} onClick={() => launch(t, project.mode)}>
        ▶
      </button>
      <button className="small ghost" title="Ouvrir une session interactive dans Terminal" onClick={() => openInTerminal(t)}>
        ⌨
      </button>
    </span>
  );

  return (
    <div className="board">
      <div className="project-head">
        <h1>{project.name}</h1>
        <span className="muted">{project.repo || "pas de dossier de code — les sessions tournent dans le vault"}</span>
        <button className="ghost small" onClick={() => setEditProject(true)}>
          ✎ Projet
        </button>
        <span className="spacer" />
        <div className="segmented" title="Mode d'exécution">
          <button className={project.mode === "human" ? "active" : ""} onClick={() => setMode("human")}>
            Humain
          </button>
          <button className={project.mode === "auto" ? "active" : ""} onClick={() => setMode("auto")}>
            Auto
          </button>
        </div>
      </div>

      <div className="board-body">
        <aside className="features">
          <div className="col-title">Features</div>
          {features.map((f) => (
            <div key={f.id} className={`feature-item ${f.id === feature?.id ? "active" : ""}`} onClick={() => setFeatureId(f.id)}>
              <StatusDot t={f} />
              <span className="id">{f.id}</span>
              <span className="title">{f.title}</span>
            </div>
          ))}
          <QuickAdd placeholder="+ Nouvelle feature (Entrée)" onAdd={(title) => add("feature", title, null)} />
        </aside>

        {feature ? (
          <section className="feature-detail">
            <div className="feature-head">
              <StatusDot t={feature} />
              <span className="id">{feature.id}</span>
              <h2 onClick={() => setEditing(feature)}>{feature.title}</h2>
              <button className="ghost small" onClick={() => setEditing(feature)}>
                ✎
              </button>
              <span className="spacer" />
              <button disabled={aiBusy !== null} onClick={() => askCycles(feature)}>
                {aiBusy === feature.id ? "Claude réfléchit…" : "✨ Proposer des cycles"}
              </button>
              <button className="primary" disabled={busy} onClick={() => launch(feature, project.mode)}>
                ▶ Lancer la feature
              </button>
            </div>
            {feature.body ? (
              <div className="feature-body pre" onClick={() => setEditing(feature)}>
                {feature.body}
              </div>
            ) : (
              <div className="feature-body muted" onClick={() => setEditing(feature)}>
                Ajoute une description (objectif, contraintes, [[notes]] du cerveau) pour que Claude propose de bons cycles.
              </div>
            )}

            <div className="cycles">
              {cycles.map((c, ci) => {
                const pulses = childrenOf(tickets, c.id).filter((t) => t.type === "pulse");
                return (
                  <div key={c.id} className="cycle">
                    <div className="cycle-head">
                      <StatusDot t={c} />
                      <span className="id">{c.id}</span>
                      <span className="title" onClick={() => setEditing(c)}>
                        {ci + 1}. {c.title}
                      </span>
                      <RunButtons t={c} />
                    </div>
                    <div className="cycle-tools">
                      <button className="ghost small" onClick={() => move(c, -1)} disabled={ci === 0}>
                        ←
                      </button>
                      <button className="ghost small" onClick={() => move(c, 1)} disabled={ci === cycles.length - 1}>
                        →
                      </button>
                      <button className="ghost small" disabled={aiBusy !== null} onClick={() => askPulses(c)}>
                        {aiBusy === c.id ? "…" : "✨ pulses"}
                      </button>
                    </div>
                    {pulses.map((p, pi) => (
                      <div
                        key={p.id}
                        className={`pulse ${p.status} ${run.current?.ticketId === p.id ? "live" : ""}`}
                        onClick={() => setEditing(p)}
                      >
                        <div className="pulse-top">
                          <StatusDot t={p} />
                          <span className="id">{p.id}</span>
                          <span className="spacer" />
                          <span onClick={(e) => e.stopPropagation()}>
                            <button className="ghost tiny" onClick={() => move(p, -1)} disabled={pi === 0}>
                              ↑
                            </button>
                            <button className="ghost tiny" onClick={() => move(p, 1)} disabled={pi === pulses.length - 1}>
                              ↓
                            </button>
                            <RunButtons t={p} />
                          </span>
                        </div>
                        <div className="pulse-title">{p.title}</div>
                        <div className="pulse-status">{STATUS_LABELS[p.status]}</div>
                      </div>
                    ))}
                    <QuickAdd placeholder="+ Pulse (Entrée)" onAdd={(title) => add("pulse", title, c.id)} />
                  </div>
                );
              })}
              <div className="cycle new-cycle">
                <QuickAdd placeholder="+ Nouveau cycle (Entrée)" onAdd={(title) => add("cycle", title, feature.id)} />
              </div>
            </div>
          </section>
        ) : (
          <div className="empty">Crée une première feature à gauche.</div>
        )}
      </div>

      {editing && <TicketModal ticket={editing} onClose={() => setEditing(null)} />}
      {editProject && <ProjectModal initial={project} onClose={() => setEditProject(false)} />}
      {proposal && (
        <ProposalModal
          title={proposal.title}
          cycles={proposal.cycles}
          pulses={proposal.pulses}
          onAccept={acceptProposal}
          onClose={() => setProposal(null)}
        />
      )}
    </div>
  );
}
