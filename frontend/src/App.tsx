import { useCallback, useEffect, useState } from "react";

import { api } from "./api/client.js";
import type { Health } from "./api/types.js";
import { CreatePage } from "./pages/CreatePage.js";
import { VaultPage } from "./pages/VaultPage.js";
import { VaultsPage } from "./pages/VaultsPage.js";
import { useRoute } from "./router.js";
import { TopBar } from "./TopBar.js";

export default function App() {
  const route = useRoute();
  const [health, setHealth] = useState<Health | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);

  const loadHealth = useCallback(() => {
    api
      .health()
      .then((next) => {
        setHealth(next);
        setHealthError(null);
      })
      .catch((error: unknown) => {
        setHealth(null);
        setHealthError(error instanceof Error ? error.message : String(error));
      });
  }, []);

  useEffect(loadHealth, [loadHealth]);

  return (
    <div className="app">
      <TopBar health={health} healthError={healthError} onRetryHealth={loadHealth} />
      <main className="main">
        {route.name === "vaults" ? (
          <VaultsPage health={health} healthError={healthError} onRetry={loadHealth} />
        ) : null}
        {route.name === "create" ? <CreatePage health={health} /> : null}
        {route.name === "vault" ? (
          <VaultPage address={route.address} asset={health?.asset.name ?? "USDM"} />
        ) : null}
      </main>
      <footer className="footer">
        <span>The limits are enforced by the script, not by this page.</span>
        <span>Glasswing · {health?.network ?? "Cardano"} · x402</span>
      </footer>
    </div>
  );
}
