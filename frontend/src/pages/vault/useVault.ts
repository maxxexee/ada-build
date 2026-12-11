import { useCallback, useEffect, useState } from "react";

import { api } from "../../api/client.js";
import type { PaymentRow, VaultView } from "../../api/types.js";
import { describeError } from "../../lib/errors.js";

const POLL_MS = 20_000;

/** Vault view and activity, refreshed on a timer while the tab is visible. */
export function useVault(address: string) {
  const [view, setView] = useState<VaultView | null>(null);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      setView(await api.vault(address));
      setError(null);
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setLoading(false);
    }
  }, [address]);

  const loadPayments = useCallback(async () => {
    try {
      setPayments((await api.payments(address)).payments);
      setHistoryError(null);
    } catch (failure) {
      setHistoryError(describeError(failure));
    }
  }, [address]);

  const refresh = useCallback(() => {
    void load();
    void loadPayments();
  }, [load, loadPayments]);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(() => {
      if (!document.hidden) refresh();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  return { view, payments, error, historyError, loading, refresh };
}
