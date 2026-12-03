import { StoreProvider } from "./lib/store";
import { Hud } from "./components/Hud";
import { PanelWindow } from "./components/PanelWindow";
import { SessionsWindow } from "./components/Sessions";
import type { PanelId } from "./lib/multiscreen";

const DETACHABLE_PANELS = new Set<string>(["flux", "terminals", "workflow", "board", "github", "map"]);

export default function App() {
  const hash = window.location.hash;
  if (hash === "#sessions") return <SessionsWindow />;
  if (hash.startsWith("#panel=")) {
    const id = hash.slice("#panel=".length);
    if (DETACHABLE_PANELS.has(id)) {
      return <PanelWindow panelId={id as Exclude<PanelId, "sessions">} />;
    }
  }
  return (
    <StoreProvider>
      <Hud />
    </StoreProvider>
  );
}
