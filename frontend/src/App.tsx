import { lazy, Suspense, useCallback, useEffect, useState } from "react";

import { api } from "./api/client.js";
import type { Health } from "./api/types.js";
import { useFleet } from "./fleet/useFleet.js";
import { DemoVaultPage } from "./pages/DemoVaultPage.js";
import { VaultsPage } from "./pages/VaultsPage.js";

// The create wizard and the vault console carry the wallet signing library.
// Keep it out of the first load, so the overview and the demo open fast.
const CreatePage = lazy(() =>
  import("./pages/CreatePage.js").then((module) => ({ default: module.CreatePage })),
);
const VaultPage = lazy(() =>
  import("./pages/VaultPage.js").then((module) => ({ default: module.VaultPage })),
);
import { useRoute } from "./router.js";
import { Sidebar } from "./Sidebar.js";
import { StatusBar } from "./StatusBar.js";

type RouteViewProps = {
  route: ReturnType<typeof useRoute>;
  health: Health | null;
  healthError: string | null;
  fleet: ReturnType<typeof useFleet>;
  onRetry: () => void;
};

function RouteView({ route, health, healthError, fleet, onRetry }: RouteViewProps) {
  if (route.name === "create") return <CreatePage health={health} />;
  if (route.name === "demo") return <DemoVaultPage />;
  if (route.name === "vault") {
    return (
      <VaultPage
        address={route.address}
        asset={health?.asset.name ?? "USDM"}
        onMutated={onRetry}
      />
    );
  }
  return (
    <VaultsPage
      fleet={fleet}
      health={health}
      healthError={healthError}
      onRetry={onRetry}
    />
  );
}

export default function App() {
  const route = useRoute();
  const fleet = useFleet();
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

  // The demo is static. Do not ask the API for health while it is open.
  useEffect(() => {
    if (route.name !== "demo") loadHealth();
  }, [loadHealth, route.name]);

  const { refresh: refreshFleet } = fleet;
  const viewKey = route.name === "vault" ? `vault:${route.address}` : route.name;

  // A new vault lands on its page after the wizard, so the index has to be
  // rebuilt on navigation rather than only when this tab first loads.
  useEffect(() => {
    void refreshFleet();
  }, [refreshFleet, viewKey]);

  const reload = useCallback(() => {
    loadHealth();
    void refreshFleet();
  }, [loadHealth, refreshFleet]);

  return (
    <div className="shell">
      <Sidebar
        vaults={fleet.vaults}
        loading={fleet.status === "loading"}
      />

      <div className="workspace">
        <StatusBar
          health={health}
          healthError={healthError}
          onRetryHealth={loadHealth}
          vaultCount={fleet.status === "ready" ? fleet.vaults.length : null}
          demo={route.name === "demo"}
        />

        <main className="main">
          <div className="view-enter" key={viewKey}>
            <Suspense
              fallback={
                <div className="page">
                  <p className="muted">Loading…</p>
                </div>
              }
            >
              <RouteView
                route={route}
                health={health}
                healthError={healthError}
                fleet={fleet}
                onRetry={reload}
              />
            </Suspense>
          </div>
        </main>

        <footer className="footer">
          <span>The limits are enforced by the script, not by this page.</span>
          <span>
            Glasswing · {health?.network ?? "Cardano"} · x402
          </span>
        </footer>
      </div>
    </div>
  );
}
