import { useState } from "react";
import { Modal } from "./Modals";
import { useStore } from "../lib/store";
import type { ProjectSkill, SkillMaturity } from "../lib/types";

const MATURITIES: SkillMaturity[] = ["DRAFT", "VERIFIED", "DEPRECATED"];

const emptySkill = (): ProjectSkill => ({
  id: `skill-${Date.now().toString(36)}`,
  slug: "",
  name: "",
  description: "",
  instructionsMd: "",
  allowedFilePatterns: [],
  verificationCommand: "",
  maturity: "DRAFT",
  usageCount: 0,
  avgRetryRate: 0,
  updatedAt: new Date().toISOString().slice(0, 10),
});

export function SkillsRegistryModal({ onClose, inline }: { onClose: () => void; inline?: boolean }) {
  const { skills, saveSkill, deleteSkill, setInfo, setError } = useStore();
  const [selectedId, setSelectedId] = useState<string>(skills[0]?.id ?? "");
  const [draft, setDraft] = useState<ProjectSkill>(() => skills[0] ?? emptySkill());
  const [patternsText, setPatternsText] = useState<string>(() => (skills[0]?.allowedFilePatterns ?? []).join("\n"));
  const [saving, setSaving] = useState(false);

  const selectSkill = (s: ProjectSkill) => {
    setSelectedId(s.id);
    setDraft({ ...s });
    setPatternsText(s.allowedFilePatterns.join("\n"));
  };

  const startNew = () => {
    const fresh = emptySkill();
    setSelectedId(fresh.id);
    setDraft(fresh);
    setPatternsText("");
  };

  const handleSave = async () => {
    const slug = draft.slug.trim().toLowerCase().replace(/[^a-z0-9-_]+/g, "-");
    const name = draft.name.trim() || slug;
    if (!slug) {
      setError("Le slug du skill est obligatoire (ex. skill-ts).");
      return;
    }
    setSaving(true);
    try {
      const next: ProjectSkill = {
        ...draft,
        slug,
        name,
        description: draft.description.trim(),
        instructionsMd: draft.instructionsMd,
        allowedFilePatterns: patternsText
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean),
        verificationCommand: draft.verificationCommand?.trim() || undefined,
        updatedAt: new Date().toISOString().slice(0, 10),
      };
      await saveSkill(next);
      setDraft(next);
      setInfo(`Skill « ${next.slug} » enregistré.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!skills.some((s) => s.id === draft.id)) return;
    setSaving(true);
    try {
      await deleteSkill(draft.id);
      const remaining = skills.filter((s) => s.id !== draft.id);
      if (remaining[0]) selectSkill(remaining[0]);
      else startNew();
      setInfo(`Skill « ${draft.slug} » supprimé.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const isExisting = skills.some((s) => s.id === draft.id);

  const body = (
    <div style={{ display: "grid", gridTemplateColumns: "250px 1fr", gap: 18, alignItems: "start" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 6, borderRight: "1px solid var(--line)", paddingRight: 12 }}>
          <button type="button" className="btn btn-primary" onClick={startNew}>
            + Nouveau skill
          </button>
          {!skills.length && <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>Aucun skill enregistré.</div>}
          {skills.map((s) => {
            const active = s.id === selectedId;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => selectSkill(s)}
                style={{
                  textAlign: "left",
                  padding: "7px 9px",
                  borderRadius: 6,
                  border: active ? "1px solid var(--accent)" : "1px solid transparent",
                  background: active ? "var(--panel-2, rgba(99,102,241,0.12))" : "transparent",
                  cursor: "pointer",
                }}
              >
                <div style={{ fontWeight: 600, fontSize: 13 }}>{s.name || s.slug}</div>
                <div className="muted" style={{ fontSize: 11, display: "flex", justifyContent: "space-between", gap: 6 }}>
                  <span>{s.slug}</span>
                  <span>{s.maturity}</span>
                </div>
              </button>
            );
          })}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 140px", gap: 8 }}>
            <label className="field">
              <span>Slug</span>
              <input
                value={draft.slug}
                placeholder="ex: skill-ts-strict"
                onChange={(e) => setDraft({ ...draft, slug: e.target.value })}
              />
            </label>
            <label className="field">
              <span>Nom</span>
              <input
                value={draft.name}
                placeholder="ex: TypeScript strict"
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </label>
            <label className="field">
              <span>Maturité</span>
              <select
                value={draft.maturity}
                onChange={(e) => setDraft({ ...draft, maturity: e.target.value as SkillMaturity })}
              >
                {MATURITIES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="field">
            <span>Description</span>
            <input
              value={draft.description}
              placeholder="Quand utiliser ce skill…"
              onChange={(e) => setDraft({ ...draft, description: e.target.value })}
            />
          </label>

          <label className="field">
            <span>Commande de vérification déterministe (Sentinel)</span>
            <input
              value={draft.verificationCommand ?? ""}
              placeholder="ex: npm run build"
              onChange={(e) => setDraft({ ...draft, verificationCommand: e.target.value })}
            />
          </label>

          <label className="field">
            <span>Périmètre de fichiers autorisés (un pattern glob par ligne)</span>
            <textarea
              rows={2}
              value={patternsText}
              placeholder={"src/lib/**/*.ts\nsrc/components/**/*.tsx"}
              onChange={(e) => setPatternsText(e.target.value)}
            />
          </label>

          <label className="field">
            <span>Instructions injectées dans le prompt (Markdown)</span>
            <textarea
              rows={6}
              value={draft.instructionsMd}
              placeholder="Règles procédurales, conventions, garde-fous…"
              onChange={(e) => setDraft({ ...draft, instructionsMd: e.target.value })}
            />
          </label>

          {isExisting && (
            <div className="muted" style={{ fontSize: 12 }}>
              Usages : {draft.usageCount} · Taux moyen de retry : {draft.avgRetryRate} · Mis à jour : {draft.updatedAt}
            </div>
          )}

          <div style={{ display: "flex", justifyContent: "space-between", marginTop: 4 }}>
            {isExisting ? (
              <button type="button" className="btn" onClick={handleDelete} disabled={saving}>
                Supprimer
              </button>
            ) : (
              <span />
            )}
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" className="btn" onClick={onClose}>
                Fermer
              </button>
              <button type="button" className="btn btn-primary" onClick={handleSave} disabled={saving}>
                {saving ? "Enregistrement…" : "Enregistrer"}
              </button>
            </div>
          </div>
        </div>
      </div>
  );

  if (inline) return <div className="ps-page">{body}</div>;
  return (
    <Modal title="Bibliothèque Cognitive — Skills PULSE" onClose={onClose} wide>
      {body}
    </Modal>
  );
}
