import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import {
  connectWallet,
  walletOptions,
  type WalletConnection,
  type WalletOption,
} from "./cip30.js";

/**
 * One connected admin wallet per tab. The signing key stays in the extension.
 * The last wallet reconnects on load when the extension still trusts this
 * origin, so a reload does not lose the session.
 */

type WalletContextValue = {
  options: WalletOption[];
  address: string | null;
  name: string | null;
  error: string | null;
  connecting: boolean;
  connect: (id: string) => Promise<void>;
  disconnect: () => void;
  sign: (cbor: string) => Promise<string>;
};

const WalletContext = createContext<WalletContextValue | null>(null);
const LAST_WALLET_KEY = "glasswing.wallet";

export function WalletProvider({ children }: { children: ReactNode }) {
  const [options] = useState(walletOptions);
  const [connection, setConnection] = useState<WalletConnection | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);

  const connect = useCallback(
    async (id: string) => {
      setConnecting(true);
      setError(null);
      try {
        const next = await connectWallet(id);
        setConnection(next);
        setName(options.find((option) => option.id === id)?.name ?? id);
        window.localStorage.setItem(LAST_WALLET_KEY, id);
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : String(failure));
      } finally {
        setConnecting(false);
      }
    },
    [options],
  );

  useEffect(() => {
    const saved = window.localStorage.getItem(LAST_WALLET_KEY);
    if (saved === null) return;
    let cancelled = false;
    void connectWallet(saved)
      .then((next) => {
        if (cancelled) return;
        setConnection(next);
        setName(options.find((option) => option.id === saved)?.name ?? saved);
      })
      // A locked wallet throws here. Silence it: the button still works.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [options]);

  const disconnect = useCallback(() => {
    setConnection(null);
    setName(null);
    setError(null);
    window.localStorage.removeItem(LAST_WALLET_KEY);
  }, []);

  const sign = useCallback(
    async (cbor: string) => {
      if (!connection) throw new Error("Connect a wallet before signing");
      return connection.signTx(cbor);
    },
    [connection],
  );

  const value = useMemo<WalletContextValue>(
    () => ({
      options,
      address: connection?.address ?? null,
      name,
      error,
      connecting,
      connect,
      disconnect,
      sign,
    }),
    [options, connection, name, error, connecting, connect, disconnect, sign],
  );

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet(): WalletContextValue {
  const value = useContext(WalletContext);
  if (!value) throw new Error("useWallet must be used inside WalletProvider");
  return value;
}

export function lastWalletId(): string | null {
  return window.localStorage.getItem(LAST_WALLET_KEY);
}
