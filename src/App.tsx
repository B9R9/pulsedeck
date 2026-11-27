import { useState } from "react";
import { api } from "./lib/api";
import { StoreProvider, useStore } from "./lib/store";
import { Board } from "./components/Board";
import { ProjectModal, SettingsModal } from "./components/Modals";
import { RunnerBar, SessionsPane, SessionsWindow, useSessions } from "./components/Sessions";

export default function App() {
  if (window.location.hash === "#sessions") return <SessionsWindow />;
  return (
    <StoreProvider>
      <Main />
    </StoreProvider>
  );
}

function Main() {
  const { ready, projects, project, selectProject, run, command, error, setError } = useStore();
  const sessions = useSessions();
  const [newProject, setNewProject] = useState(false);
  const [settings, setSettings] = useState(false);
  const [showSessions, setShowSessions] = useState(true);

  if (!ready) return <div className="empty">Chargement du vault…</div>;

  return (
    <div className="app">
      <nav className="sidebar">
        <div className="brand">PulseDeck</div>
        <div className="col-title">Projets</div>
        {projects.map((p) => (
          <div key={p.slug} className={`project-item ${p.slug === project?.slug ? "active" : ""}`} onClick={() => selectProject(p.slug)}>
            <span className="prefix">{p.prefix}</span> {p.name}
          </div>
        ))}
        <button className="ghost left" onClick={() => setNewProject(true)}>
          + Nouveau projet
        </button>
        <span className="spacer-v" />
        <button className="ghost left" onClick={() => api.openInObsidian()}>
          🧠 Ouvrir le cerveau (Obsidian)
        </button>
        <button className="ghost left" onClick={() => setShowSessions(!showSessions)}>
          {showSessions ? "Masquer" : "Afficher"} le panneau Sessions
        </button>
        <button className="ghost left" onClick={() => api.openSessionsWindow()}>
          ⧉ Fenêtre Sessions
        </button>
        <button className="ghost left" onClick={() => setSettings(true)}>
          ⚙ Réglages
        </button>
      </nav>

      <main className="main">
        {error && (
          <div className="error-bar">
            <span className="pre">{error}</span>
            <button className="ghost" onClick={() => setError(null)}>
              ✕
            </button>
          </div>
        )}
        <RunnerBar run={run} onCommand={(c) => command(c)} />
        <Board />
      </main>

      {showSessions && (
        <aside className="side-sessions">
          <SessionsPane sessions={sessions} />
        </aside>
      )}

      {newProject && <ProjectModal onClose={() => setNewProject(false)} />}
      {settings && <SettingsModal onClose={() => setSettings(false)} />}
    </div>
  );
}
