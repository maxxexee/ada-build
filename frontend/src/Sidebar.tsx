import { useState, type FormEvent } from "react";

import type { FleetVault } from "./fleet/useFleet.js";
import { amount, shortAddress } from "./lib/format.js";
import { navigate, useRoute } from "./router.js";

function LogoMark() {
  return (
    <svg width="24" height="24" viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path d="M16 15C10 4 2 5 3 12C3.8 17 10 19 16 16Z" fill="rgba(11,56,232,0.10)" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M16 15C22 4 30 5 29 12C28.2 17 22 19 16 16Z" fill="rgba(11,56,232,0.10)" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M16 16C11 17 6 22 8.5 27C11 29.5 15 23 16 17Z" fill="rgba(11,56,232,0.10)" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M16 16C21 17 26 22 23.5 27C21 29.5 17 23 16 17Z" fill="rgba(11,56,232,0.10)" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M16 10V25" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function NavIcon({ name }: { name: "grid" | "plus" | "agent" }) {
  if (name === "plus") {
    return (
      <svg fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" d="M12 4.5v15m7.5-7.5h-15" />
      </svg>
    );
  }
  if (name === "agent") {
    return (
      <svg
        className="agent-icon"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        viewBox="0 0 24 24"
        aria-hidden="true"
      >
        <path strokeLinecap="round" d="M12 3.6v2.4" />
        <circle className="agent-ping" cx="12" cy="2.9" r="1.15" fill="currentColor" stroke="none" />
        <rect x="4" y="6" width="16" height="12.5" rx="4.2" />
        <circle className="agent-eye" cx="9.3" cy="11.6" r="1.2" fill="currentColor" stroke="none" />
        <circle className="agent-eye" cx="14.7" cy="11.6" r="1.2" fill="currentColor" stroke="none" />
        <path strokeLinecap="round" d="M9.8 15.4h4.4" />
      </svg>
    );
  }
  return (
    <svg fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </svg>
  );
}

type SidebarProps = {
  vaults: FleetVault[];
  loading: boolean;
};

function VaultIndex({ vaults, loading }: SidebarProps) {
  const route = useRoute();
  const activeAddress = route.name === "vault" ? route.address : null;

  if (loading) {
    return <p className="hint">Reading the index…</p>;
  }
  if (vaults.length === 0) {
    return <p className="hint">No vaults for this wallet yet.</p>;
  }

  return (
    <div className="vault-nav">
      {vaults.map(({ summary, view }) => {
        const frozen = view?.status === "frozen";
        return (
          <button
            key={summary.address}
            type="button"
            className={`vault-nav-item ${summary.address === activeAddress ? "active" : ""}`}
            onClick={() => navigate(`/vault/${summary.address}`)}
          >
            <span className={`status-dot ${frozen ? "frozen" : ""}`} />
            <span className="vault-nav-body">
              <span className="vault-nav-name">
                {view ? `${amount(view.balance.usdm)} USDM` : "unreadable"}
              </span>
              <span className="vault-nav-addr">{shortAddress(summary.address, 12, 6)}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function OpenByAddress() {
  const [address, setAddress] = useState("");
  const [error, setError] = useState<string | null>(null);

  function open(event: FormEvent) {
    event.preventDefault();
    const value = address.trim();
    if (!value.startsWith("addr_test1") && !value.startsWith("addr1")) {
      setError("A vault address starts with addr_test1 or addr1");
      return;
    }
    setError(null);
    navigate(`/vault/${value}`);
  }

  return (
    <form className="sidebar-block" onSubmit={open}>
      <div className="sidebar-label">
        <span>Open by address</span>
      </div>
      <div className="inline-form">
        <input
          aria-label="Vault address"
          placeholder="addr_test1…"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          spellCheck={false}
        />
        <button type="submit" className="btn sm" aria-label="Open vault">
          Open
        </button>
      </div>
      {error ? <p className="field-error">{error}</p> : null}
    </form>
  );
}

function MainNav({ firstVault }: { firstVault: string | null }) {
  const route = useRoute();
  return (
    <div className="sidebar-block">
      <div className="sidebar-label">
        <span>General</span>
        <button
          type="button"
          className="link"
          onClick={() => navigate("/new")}
          title="Create a vault"
        >
          +
        </button>
      </div>
      <nav className="nav">
        <a
          className={`nav-item ${route.name === "vaults" ? "active" : ""}`}
          href="#/"
          aria-current={route.name === "vaults" ? "page" : undefined}
        >
          <span>
            <NavIcon name="grid" />
            Overview
          </span>
        </a>
        <a
          className={`nav-item ${route.name === "create" ? "active" : ""}`}
          href="#/new"
          aria-current={route.name === "create" ? "page" : undefined}
        >
          <span>
            <NavIcon name="plus" />
            Create vault
          </span>
        </a>
        <a
          className={`nav-item ${route.name === "vault" ? "active" : ""}`}
          href={firstVault ? `#/vault/${firstVault}` : "#/"}
          aria-current={route.name === "vault" ? "page" : undefined}
        >
          <span>
            <NavIcon name="agent" />
            Agent console
          </span>
          <span className="nav-tag">x402</span>
        </a>
      </nav>
    </div>
  );
}

export function Sidebar({ vaults, loading }: SidebarProps) {
  return (
    <aside className="sidebar">
      <div>
        <a className="brand" href="#/">
          <span className="brand-mark">
            <LogoMark />
          </span>
          <span>
            <span className="brand-name">Glasswing</span>
            <span className="brand-sub">Cardano x402 vaults</span>
          </span>
        </a>

        <MainNav firstVault={vaults[0]?.summary.address ?? null} />

        <div className="sidebar-block">
          <div className="sidebar-label">
            <span>Your vaults</span>
            <span className="sidebar-count">{loading ? "…" : vaults.length}</span>
          </div>
          <VaultIndex vaults={vaults} loading={loading} />
        </div>

        <OpenByAddress />
      </div>

      <div className="sidebar-foot">
        <div className="sidebar-note">
          <strong>The script is the authority.</strong>
          Caps, allowlist and the close gate are enforced on every payment by the
          ledger, not by this page.
        </div>
      </div>
    </aside>
  );
}
