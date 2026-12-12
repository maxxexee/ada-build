import { useCallback, useEffect, useState } from "react";

import { api } from "../api/client.js";
import type { VaultSummary, VaultView } from "../api/types.js";
import { describeError } from "../lib/errors.js";
import { useWallet } from "../wallet/context.js";

/** A vault plus its chain view. The view is null when the read failed. */
export type FleetVault = { summary: VaultSummary; view: VaultView | null };

type Fleet = {
  status: "loading" | "ready" | "error";
  vaults: FleetVault[];
  error: string | null;
};

const MAX_VIEWS = 12;

/**
 * The index plus one read per vault, so the sidebar and the overview can show
 * balances without each component fetching on its own. Bounded by MAX_VIEWS:
 * past that the list still renders, without balances.
 *
 * The index is read for the connected admin wallet only. No wallet means no
 * index request and an empty list, never every vault on the instance.
 */
export function useFleet() {
  const wallet = useWallet();
  const admin = wallet.address;
  const [fleet, setFleet] = useState<Fleet>({
    status: "loading",
    vaults: [],
    error: null,
  });

  const refresh = useCallback(async () => {
    if (!admin) {
      setFleet({ status: "ready", vaults: [], error: null });
      return;
    }
    try {
      const { vaults } = await api.vaults(admin);
      const views = await Promise.all(
        vaults
          .slice(0, MAX_VIEWS)
          .map((summary) => api.vault(summary.address).catch(() => null)),
      );
      setFleet({
        status: "ready",
        vaults: vaults.map((summary, index) => ({
          summary,
          view: views[index] ?? null,
        })),
        error: null,
      });
    } catch (failure) {
      setFleet({ status: "error", vaults: [], error: describeError(failure) });
    }
  }, [admin]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const totalUsdm = fleet.vaults.reduce(
    (sum, entry) => sum + Number(entry.view?.balance.usdm ?? 0),
    0,
  );
  const active = fleet.vaults.filter((entry) => entry.view?.status === "active").length;

  return { ...fleet, totalUsdm, active, refresh };
}
