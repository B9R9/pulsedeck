import { useEffect, useState, type ReactNode } from "react";
import { api, type VaultStatus } from "../lib/api";
import { suggestTicket, type CycleProposal, type PulseProposal, type TicketSuggestion } from "../lib/ai";
import { useStore } from "../lib/store";
import type { LinkType, PermissionMode, Project, RunMode, Status, Ticket, TicketType } from "../lib/types";
import { LINK_LABELS, LINK_TYPES, STATUS_LABELS, TYPE_LABELS } from "../lib/types";
import { WORKFLOW_LABELS } from "../lib/workflow";
import { addLink, deleteTicket, newTicket, draftFromDetection, saveProject, saveSettings, saveTicket, slugify } from "../lib/vault";

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? "wide" : ""}`}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="ghost" onClick={onClose}>
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

export function ProjectModal({
  initial,
  draft,
  detected,
  onClose,
  onSettings,
}: {
  initial?: Project;
  /** Nouveau projet pré-rempli (dossier déjà choisi dans le Finder). */
  draft?: Project;
  detected?: string[];
  onClose: () => void;
  onSettings?: () => void;
}) {
  const { projects, reloadProjects, selectProject, setError } = useStore();
  const [summary, setSummary] = useState<string[]>(detected ?? []);
  const [p, setP] = useState<Project>(
    initial ?? draft ?? { slug: "", name: "", prefix: "", repo: "", mode: "auto", permissionMode: "acceptEdits", workflow: "wf-pulse", notebook: "", body: "" },
  );
  // Choisit un dossier dans le Finder ; un nouveau projet est pré-rempli, un projet existant ne change que de dossier.
  const pick = async () => {
    try {
      const dir = await api.pickFolder("Choisis le dossier du projet", p.repo || undefined);
      if (!dir) return;
      const d = draftFromDetection(await api.detectProject(dir));
      setSummary(d.summary);
      setP((cur) => (initial ? { ...cur, repo: d.project.repo } : { ...d.project, mode: cur.mode, permissionMode: cur.permissionMode }));
    } catch (e) {
      setError(String(e));
    }
  };
  const set = (k: Partial<Project>) => setP((cur) => ({ ...cur, ...k }));
  const save = async () => {
    if (!p.name.trim()) return;
    let slug = p.slug || slugify(p.name);
    if (!initial) {
      let n = 2;
      const base = slug;
      while (projects.some((x) => x.slug === slug)) slug = `${base}-${n++}`;
    }
    const prefix = (p.prefix.trim() || p.name.replace(/[^A-Za-z]/g, "").slice(0, 3) || "PD").toUpperCase();
    try {
      await saveProject({ ...p, slug, prefix });
      await reloadProjects();
      selectProject(slug);
      onClose();
    } catch (e) {
      setError(String(e));
    }
  };
  return (
    <Modal title={initial ? "Modifier le projet" : "Nouveau projet"} onClose={onClose}>
      <label>
        Nom
        <input autoFocus value={p.name} onChange={(e) => set({ name: e.target.value })} placeholder="Mon projet" />
      </label>
      <div className="row">
        <label>
          Préfixe des tickets
          <input
            value={p.prefix}
            onChange={(e) => set({ prefix: e.target.value.toUpperCase() })}
            placeholder="ex. AFT"
            disabled={!!initial}
          />
        </label>
        <label>
          Mode d'exécution
          <select value={p.mode} onChange={(e) => set({ mode: e.target.value as RunMode })}>
            <option value="auto">Auto : les pulses s'enchaînent</option>
            <option value="human">Pause : je valide après chaque pulse</option>
          </select>
        </label>
      </div>
      <label>
        Dossier du code (où Claude Code travaille)
        <div className="row">
          <input value={p.repo} onChange={(e) => set({ repo: e.target.value })} placeholder="/Users/baptiste/mon-projet (facultatif)" />
          <button type="button" className="primary pick" onClick={pick}>
            📁 Choisir dans le Finder…
          </button>
        </div>
      </label>
      {summary.length > 0 && (
        <div className="detected">
          Détecté : {summary.map((x) => (
            <span key={x} className="chip">{x}</span>
          ))}
        </div>
      )}
      <label>
        Permissions de Claude Code dans les sessions lancées par PulseDeck
        <select value={p.permissionMode} onChange={(e) => set({ permissionMode: e.target.value as PermissionMode })}>
          <option value="acceptEdits">Accepte les modifications de fichiers (recommandé)</option>
          <option value="default">Par défaut (les actions non autorisées échouent)</option>
          <option value="plan">Plan uniquement (aucune modification)</option>
          <option value="bypassPermissions">Tout autoriser (commandes comprises)</option>
        </select>
      </label>
      <div className="row">
        <label>
          Workflow Claude Code pour chaque pulse
          <select value={p.workflow} onChange={(e) => set({ workflow: e.target.value })}>
            {Object.entries(WORKFLOW_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          Carnet de suivi des agents
          <input
            value={p.notebook}
            onChange={(e) => set({ notebook: e.target.value })}
            placeholder="docs/runs/run-AAAAMMJJ-HHMMSS.md"
          />
        </label>
      </div>
      <label>
        Contexte du projet (injecté dans chaque session, Markdown, [[liens]] vers le cerveau)
        <textarea rows={6} value={p.body} onChange={(e) => set({ body: e.target.value })} />
      </label>
      <div className="actions">
        {onSettings && <button onClick={onSettings}>Réglages de Claude Code…</button>}
        <span className="spacer" />
        <button onClick={onClose}>Annuler</button>
        <button className="primary" onClick={save} disabled={!p.name.trim()}>
          Enregistrer
        </button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------

export function TicketModal({ ticket, onClose }: { ticket: Ticket; onClose: () => void }) {
  const { tickets, reloadTickets, setError, openInTerminal, openInObsidian } = useStore();
  const [t, setT] = useState<Ticket>({ ...ticket, links: { ...ticket.links } });
  const [linkType, setLinkType] = useState<LinkType>("depends_on");
  const [linkTarget, setLinkTarget] = useState("");
  const set = (k: Partial<Ticket>) => setT((cur) => ({ ...cur, ...k }));
  const others = tickets.filter((x) => x.id !== t.id);

  const save = async () => {
    try {
      await saveTicket(t);
      await reloadTickets();
      onClose();
    } catch (e) {
      setError(String(e));
    }
  };
  const [confirmDel, setConfirmDel] = useState(false);
  const kids = tickets.filter((x) => x.parent === t.id);
  const remove = async () => {
    if (!confirmDel) return setConfirmDel(true);
    await deleteTicket(t);
    await reloadTickets();
    onClose();
  };

  return (
    <Modal title={`${TYPE_LABELS[t.type]} ${t.id}`} onClose={onClose} wide>
      <div className="row">
        <label className="grow">
          Titre
          <input value={t.title} onChange={(e) => set({ title: e.target.value })} />
        </label>
        <label>
          Statut
          <select value={t.status} onChange={(e) => set({ status: e.target.value as Status })}>
            {(Object.keys(STATUS_LABELS) as Status[]).map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {t.type === "bug" && (
        <label>
          Cause du {TYPE_LABELS.bug.toLowerCase()}
          <select value={t.cause ?? "known"} onChange={(e) => set({ cause: e.target.value as "known" | "unknown" })}>
            <option value="known">Connue ou plausible → workflow /wf-fix (corrige, avec test qui échoue d'abord)</option>
            <option value="unknown">Inconnue → workflow /wf-debug (lecture seule, cherche la cause)</option>
          </select>
        </label>
      )}
      <label>
        Description (Markdown — un [[lien]] vers une note du cerveau l'ajoute au contexte de la session)
        <textarea rows={12} value={t.body} onChange={(e) => set({ body: e.target.value })} />
      </label>
      <div className="links">
        <div className="label">Liens</div>
        {LINK_TYPES.flatMap((lt) =>
          (t.links[lt] ?? []).map((id) => (
            <span key={lt + id} className="chip">
              {LINK_LABELS[lt]} {id}
              <button
                className="ghost"
                onClick={() => set({ links: { ...t.links, [lt]: (t.links[lt] ?? []).filter((x) => x !== id) } })}
              >
                ✕
              </button>
            </span>
          )),
        )}
        <div className="row">
          <select value={linkType} onChange={(e) => setLinkType(e.target.value as LinkType)}>
            {LINK_TYPES.map((lt) => (
              <option key={lt} value={lt}>
                {LINK_LABELS[lt]}
              </option>
            ))}
          </select>
          <select value={linkTarget} onChange={(e) => setLinkTarget(e.target.value)}>
            <option value="">— ticket —</option>
            {others.map((o) => (
              <option key={o.id} value={o.id}>
                {o.id} · {o.title}
              </option>
            ))}
          </select>
          <button
            disabled={!linkTarget}
            onClick={() => {
              const copy = { ...t, links: { ...t.links } };
              addLink(copy, linkType, linkTarget);
              setT(copy);
              setLinkTarget("");
            }}
          >
            Ajouter
          </button>
        </div>
      </div>
      <div className="actions">
        <button className="danger" onClick={remove}>
          {confirmDel ? (kids.length ? `Confirmer (${kids.length} enfant(s) orphelin(s))` : "Confirmer la suppression") : "Supprimer"}
        </button>
        <button onClick={() => openInObsidian(t.path)}>Ouvrir dans Obsidian</button>
        <button onClick={() => openInTerminal(t)} title="Session Claude Code interactive, suivie en direct dans PulseDeck">
          ⌨ Terminal
        </button>
        <span className="spacer" />
        <button onClick={onClose}>Annuler</button>
        <button className="primary" onClick={save}>
          Enregistrer
        </button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------

/** Aperçu des propositions de l'IA : on coche ce qu'on garde avant création. */
export function ProposalModal({
  title,
  cycles,
  pulses,
  onAccept,
  onClose,
}: {
  title: string;
  cycles?: CycleProposal[];
  pulses?: PulseProposal[];
  onAccept: (cycles: CycleProposal[], pulses: PulseProposal[]) => Promise<void>;
  onClose: () => void;
}) {
  const [cs, setCs] = useState(() => (cycles ?? []).map((c) => ({ ...c, on: true, pulses: c.pulses.map((p) => ({ ...p, on: true })) })));
  const [ps, setPs] = useState(() => (pulses ?? []).map((p) => ({ ...p, on: true })));
  const [busy, setBusy] = useState(false);
  const accept = async () => {
    setBusy(true);
    await onAccept(
      cs.filter((c) => c.on).map((c) => ({ ...c, pulses: c.pulses.filter((p) => p.on) })),
      ps.filter((p) => p.on),
    );
    setBusy(false);
    onClose();
  };
  return (
    <Modal title={title} onClose={onClose} wide>
      <div className="proposal">
        {cs.map((c, i) => (
          <div key={i} className="prop-cycle">
            <label className="check">
              <input
                type="checkbox"
                checked={c.on}
                onChange={(e) => setCs(cs.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))}
              />
              <strong>{c.title}</strong>
            </label>
            <div className="muted pre">{c.description}</div>
            {c.pulses.map((p, k) => (
              <label key={k} className="check prop-pulse">
                <input
                  type="checkbox"
                  checked={p.on && c.on}
                  disabled={!c.on}
                  onChange={(e) =>
                    setCs(
                      cs.map((x, j) =>
                        j === i ? { ...x, pulses: x.pulses.map((y, l) => (l === k ? { ...y, on: e.target.checked } : y)) } : x,
                      ),
                    )
                  }
                />
                <span>
                  {p.title}
                  <span className="muted pre"> — {p.description}</span>
                </span>
              </label>
            ))}
          </div>
        ))}
        {ps.map((p, k) => (
          <label key={k} className="check prop-pulse">
            <input
              type="checkbox"
              checked={p.on}
              onChange={(e) => setPs(ps.map((y, l) => (l === k ? { ...y, on: e.target.checked } : y)))}
            />
            <span>
              {p.title}
              <span className="muted pre"> — {p.description}</span>
            </span>
          </label>
        ))}
      </div>
      <div className="actions">
        <button onClick={onClose}>Annuler</button>
        <button className="primary" onClick={accept} disabled={busy}>
          Créer la sélection
        </button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------

export function SettingsModal({ onClose }: { onClose: () => void }) {
  const { settings, setSettings, vaultRoot, openInObsidian, setError } = useStore();
  const [claudePath, setClaudePath] = useState(settings.claudePath);
  const [vault, setVault] = useState(vaultRoot);
  const [status, setStatus] = useState<VaultStatus | null>(null);
  const refresh = () => api.vaultStatus().then(setStatus).catch(() => setStatus(null));
  useEffect(() => {
    refresh();
  }, []);
  const ok = (v: boolean) => <span className={v ? "ok" : "ko"}>{v ? "✓" : "✗"}</span>;
  const pickVault = async () => {
    const dir = await api.pickFolder("Choisis le dossier du vault (cerveau)", vault || undefined).catch((e) => (setError(String(e)), null));
    if (dir) setVault(dir);
  };
  return (
    <Modal title="Réglages" onClose={onClose}>
      <label>
        Vault Obsidian (cerveau : tickets, notes, journal)
        <div className="row">
          <input value={vault} onChange={(e) => setVault(e.target.value)} />
          <button type="button" onClick={pickVault}>
            📁 Choisir…
          </button>
        </div>
      </label>
      {vault !== vaultRoot && (
        <div className="actions" style={{ marginTop: 0 }}>
          <span className="faint">Les tickets déjà créés restent dans l'ancien dossier (rien n'est déplacé).</span>
          <button
            className="primary"
            onClick={async () => {
              await api.setVault(vault).catch((e) => setError(String(e)));
              window.location.reload();
            }}
          >
            Utiliser ce vault et recharger
          </button>
        </div>
      )}
      {status && (
        <div className="diag">
          <div>{ok(status.vaultExists)} Dossier du vault : {status.vault} ({status.noteCount} notes Markdown)</div>
          <div>{ok(status.installed)} Obsidian installé{status.running ? " · ouvert en ce moment" : ""}</div>
          <div>{ok(status.registered)} Vault connu d'Obsidian{status.registered ? "" : " (sera ajouté automatiquement au premier clic sur « Ouvrir dans Obsidian »)"}</div>
          <button
            onClick={async () => {
              await openInObsidian();
              setTimeout(refresh, 800);
            }}
          >
            🧠 Ouvrir le vault dans Obsidian
          </button>
        </div>
      )}
      <label>
        Commande Claude Code
        <input value={claudePath} onChange={(e) => setClaudePath(e.target.value)} placeholder="claude" />
      </label>
      <p className="muted">
        « claude » suffit si la commande marche dans ton terminal. Sinon, mets le chemin complet (résultat de{" "}
        <code>which claude</code>).
      </p>
      <div className="actions">
        <button onClick={onClose}>Annuler</button>
        <button
          className="primary"
          onClick={async () => {
            const s = { ...settings, claudePath: claudePath.trim() || "claude" };
            await saveSettings(s);
            setSettings(s);
            onClose();
          }}
        >
          Enregistrer
        </button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------

/** Création d'un ticket : titre + description libre, puis « Suggestion IA » qui relit, regarde le code et complète. */
export function NewTicketModal({
  type,
  parent: parentId,
  onClose,
  onCreated,
}: {
  type: TicketType;
  parent: string | null;
  onClose: () => void;
  onCreated: (t: Ticket) => void;
}) {
  const { project, tickets, settings, reloadTickets, setError } = useStore();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [parent, setParent] = useState<string>(parentId ?? "");
  const [cause, setCause] = useState<"known" | "unknown">("known");
  const [sugg, setSugg] = useState<TicketSuggestion | null>(null);
  const [withPlan, setWithPlan] = useState(true);
  const [busy, setBusy] = useState(false);
  const [before, setBefore] = useState<{ title: string; body: string } | null>(null);
  if (!project) return null;

  const parentType: TicketType | null = type === "cycle" ? "feature" : type === "pulse" || type === "bug" ? "cycle" : null;
  const parents = parentType ? tickets.filter((t) => t.type === parentType) : [];

  const suggest = async () => {
    setBusy(true);
    try {
      const r = await suggestTicket(project, tickets, type, title, body, tickets.find((t) => t.id === parent), settings);
      setBefore({ title, body });
      setTitle(r.title);
      setBody(r.description);
      if (r.cause) setCause(r.cause);
      setSugg(r);
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  };

  const create = async () => {
    if (!title.trim()) return;
    setBusy(true);
    try {
      const all = [...tickets];
      const t = newTicket(project, all, type, { title: title.trim(), body, parent: parent || null });
      if (type === "bug") t.cause = cause;
      for (const l of sugg?.links ?? []) {
        if ((LINK_TYPES as readonly string[]).includes(l.type)) {
          const lt = l.type as LinkType;
          t.links[lt] = [...(t.links[lt] ?? []), l.id];
        }
      }
      await saveTicket(t);
      all.push(t);
      if (type === "feature" && withPlan) {
        for (const c of sugg?.cycles ?? []) {
          const ct = newTicket(project, all, "cycle", { title: c.title, body: c.description, parent: t.id });
          await saveTicket(ct);
          all.push(ct);
          for (const p of c.pulses) {
            const pt = newTicket(project, all, "pulse", { title: p.title, body: p.description, parent: ct.id });
            await saveTicket(pt);
            all.push(pt);
          }
        }
      }
      await reloadTickets();
      onCreated(t);
      onClose();
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };

  const pulseCount = (sugg?.cycles ?? []).reduce((n, c) => n + c.pulses.length, 0);
  return (
    <Modal title={`Nouveau · ${TYPE_LABELS[type]}`} onClose={onClose} wide>
      <label>
        Titre
        <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Idée en quelques mots" />
      </label>
      {parentType && (
        <label>
          {TYPE_LABELS[parentType]} parent (facultatif)
          <select value={parent} onChange={(e) => setParent(e.target.value)}>
            <option value="">— aucun, élément libre —</option>
            {parents.map((p) => (
              <option key={p.id} value={p.id}>
                {p.id} · {p.title}
              </option>
            ))}
          </select>
        </label>
      )}
      {type === "bug" && (
        <label>
          Cause
          <select value={cause} onChange={(e) => setCause(e.target.value as "known" | "unknown")}>
            <option value="known">Connue ou plausible → /wf-fix</option>
            <option value="unknown">Inconnue → /wf-debug (lecture seule)</option>
          </select>
        </label>
      )}
      <label>
        Description (écris comme ça vient, l'IA complétera)
        <textarea rows={10} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Ce que tu veux, le contexte, ce qui ne va pas…" />
      </label>
      {sugg && (
        <div className="suggest">
          {sugg.links.length > 0 && (
            <div>
              <span className="label">Liens proposés</span>{" "}
              {sugg.links.map((l) => (
                <span key={l.type + l.id} className="chip">
                  {LINK_LABELS[l.type as LinkType] ?? l.type} {l.id}
                </span>
              ))}
            </div>
          )}
          {sugg.cycles.length > 0 && (
            <div>
              <label className="check">
                <input type="checkbox" checked={withPlan} onChange={(e) => setWithPlan(e.target.checked)} />
                Créer aussi le découpage proposé : {sugg.cycles.length} cycles, {pulseCount} pulses
              </label>
              <ol className="suggest-plan">
                {sugg.cycles.map((c, i) => (
                  <li key={i}>
                    <b>{c.title}</b>
                    <ul>
                      {c.pulses.map((p, j) => (
                        <li key={j}>{p.title}</li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ol>
            </div>
          )}
          <div className="faint">Suggestion appliquée ci-dessus : modifie le titre et la description avant de créer.</div>
        </div>
      )}
      <div className="row end">
        {before && (
          <button
            className="ghost"
            disabled={busy}
            onClick={() => {
              setTitle(before.title);
              setBody(before.body);
              setSugg(null);
              setBefore(null);
            }}
          >
            ↶ Revenir à mon texte
          </button>
        )}
        <button className="ghost" disabled={busy} onClick={onClose}>
          Annuler
        </button>
        <button disabled={busy || (!title.trim() && !body.trim())} onClick={suggest} title="Claude relit ton texte, explore le code et complète le ticket">
          {busy ? "…" : "✨ Suggestion IA"}
        </button>
        <button className="primary" disabled={busy || !title.trim()} onClick={create}>
          Créer
        </button>
      </div>
    </Modal>
  );
}
