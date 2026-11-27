import { StoreProvider } from "./lib/store";
import { Hud } from "./components/Hud";
import { SessionsWindow } from "./components/Sessions";

export default function App() {
  if (window.location.hash === "#sessions") return <SessionsWindow />;
  return (
    <StoreProvider>
      <Hud />
    </StoreProvider>
  );
}
