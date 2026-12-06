import { useStore } from "../lib/store";
import { saveProject } from "../lib/vault";

/**
 * Toggle du mode d'enchaînement des tickets :
 * - Activé (« Enchaîner auto ») : les pulses d'un cycle/feature s'enchaînent sans pause.
 * - Désactivé : pause après chaque pulse pour validation humaine.
 */
export function AutoModeToggle({ compact = false }: { compact?: boolean }) {
  const { project, run, reloadProjects, command } = useStore();
  if (!project) return null;

  const isAuto = project.mode === "auto";
  const toggle = async () => {
    const mode = isAuto ? "human" : "auto";
    await saveProject({ ...project, mode });
    await reloadProjects();
    if (run.current || run.awaiting) command(mode === "auto" ? "resume" : "pause");
  };

  return (
    <button
      type="button"
      data-tuto="auto-toggle"
      className={`toggle ticket-auto-toggle ${compact ? "compact" : ""} ${isAuto ? "on" : ""}`}
      title={
        isAuto
          ? "Enchaîner auto activé : les pulses s'enchaînent sans pause. Cliquer pour passer en validation après chaque pulse."
          : "Enchaîner auto désactivé : pause après chaque pulse pour validation. Cliquer pour enchaîner automatiquement."
      }
      onClick={() => void toggle()}
    >
      <span className="knob" />
      <span>{compact ? "Enchaîner auto" : "Enchaîner les pulses auto"}</span>
    </button>
  );
}
