import { useState } from "react";

import type { Health } from "./api/types.js";
import { shortAddress } from "./lib/format.js";
import { useRoute } from "./router.js";
import { useWallet } from "./wallet/context.js";

type TopBarProps = {
  health: Health | null;
  healthError: string | null;
  onRetryHealth: () => void;
};

function NetworkChip({ health, healthError, onRetryHealth }: TopBarProps) {
  if (health) {
    return (
      <span className="chip" title={`provider: ${health.provider}`}>
        <span className="dot" />
        {health.network} · {health.asset.name}
      </span>
    );
  }
  return (
    <button
      type="button"
      className={`chip ${healthError ? "bad" : ""}`}
      onClick={onRetryHealth}
      title={healthError ?? "Checking the control API"}
    >
      {healthError ? "API offline · retry" : "checking API"}
    </button>
  );
}

function WalletMenu() {
  const wallet = useWallet();
  const [open, setOpen] = useState(false);

  if (wallet.address) {
    return (
      <span className="wallet">
        <span className="chip">
          {wallet.name ?? "wallet"} · {shortAddress(wallet.address, 8, 5)}
        </span>
        <button type="button" className="link" onClick={wallet.disconnect}>
          disconnect
        </button>
      </span>
    );
  }

  return (
    <span className="wallet">
      <button
        type="button"
        className="btn"
        onClick={() => setOpen((value) => !value)}
        disabled={wallet.connecting}
      >
        {wallet.connecting ? "connecting" : "connect wallet"}
      </button>
      {open ? (
        <div className="wallet-menu">
          {wallet.options.length === 0 ? (
            <p className="menu-note">
              No CIP-30 wallet found in this browser. Install Lace or Eternl, then
              reload.
            </p>
          ) : (
            wallet.options.map((option) => (
              <button
                key={option.id}
                type="button"
                className="menu-item"
                onClick={() => {
                  setOpen(false);
                  void wallet.connect(option.id);
                }}
              >
                {option.icon ? <img src={option.icon} alt="" width={16} height={16} /> : null}
                {option.name}
              </button>
            ))
          )}
        </div>
      ) : null}
      {wallet.error ? <span className="menu-error">{wallet.error}</span> : null}
    </span>
  );
}

export function TopBar(props: TopBarProps) {
  const route = useRoute();
  return (
    <header className="topbar">
      <a className="brand" href="#/">
        <span className="brand-mark" aria-hidden="true" />
        Glasswing
      </a>
      <nav className="nav">
        <a className={route.name === "vaults" ? "active" : ""} href="#/">
          Vaults
        </a>
        <a className={route.name === "create" ? "active" : ""} href="#/new">
          New vault
        </a>
      </nav>
      <div className="topbar-right">
        <NetworkChip {...props} />
        <WalletMenu />
      </div>
    </header>
  );
}
