import { useState } from "react";

import type { Health } from "./api/types.js";
import { shortAddress } from "./lib/format.js";
import { useWallet } from "./wallet/context.js";

type StatusBarProps = {
  health: Health | null;
  healthError: string | null;
  onRetryHealth: () => void;
  vaultCount: number | null;
  demo?: boolean;
};

function ApiChip({ health, healthError, onRetryHealth }: Omit<StatusBarProps, "vaultCount">) {
  if (health) {
    return (
      <span className="chip good" title={`provider: ${health.provider}`}>
        <span className="live-dot" />
        API online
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

function WalletControl() {
  const wallet = useWallet();
  const [open, setOpen] = useState(false);

  if (wallet.address) {
    return (
      <span className="wallet">
        <span className="chip">
          <span className="status-dot" />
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
        className="btn sm primary"
        onClick={() => setOpen((value) => !value)}
        disabled={wallet.connecting}
      >
        {wallet.connecting ? (
          <>
            <span className="spinner" /> connecting
          </>
        ) : (
          "Connect wallet"
        )}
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

function providerLabel(health: Health | null): string {
  if (!health) return "unknown";
  return health.provider === "devnet" ? "local node" : health.provider;
}

export function StatusBar(props: StatusBarProps) {
  const { health, vaultCount } = props;

  if (props.demo) {
    return (
      <header className="statusbar">
        <div className="statusbar-left">
          <span className="chip good">
            <span className="live-dot" />
            Judge vault
          </span>
        </div>
        <div className="statusbar-center">
          <span className="chip">Preprod</span>
          <span className="chip">Read only</span>
        </div>
        <div className="statusbar-right">
          <a className="btn sm" href="/signin.html">
            Sign in
          </a>
        </div>
      </header>
    );
  }

  return (
    <header className="statusbar">
      <div className="statusbar-left">
        <span className="chip">
          <span className="status-dot" />
          <strong>{health ? health.network : "Cardano"}</strong> · {providerLabel(health)}
        </span>
      </div>
      <div className="statusbar-center">
        <span className="chip">
          Asset <strong>{health?.asset.name ?? "USDM"}</strong>
        </span>
        <span className="chip">
          Vaults <strong>{vaultCount ?? "…"}</strong>
        </span>
        <ApiChip {...props} />
        {props.healthError ? (
          <a className="chip" href="#/demo">
            Judge vault
          </a>
        ) : null}
      </div>
      <div className="statusbar-right">
        <WalletControl />
      </div>
    </header>
  );
}
