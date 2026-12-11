import { useCallback, useEffect, useState, type FormEvent } from "react";

import { api } from "../api/client.js";
import type { Health, VaultSummary } from "../api/types.js";
import { describeError } from "../lib/errors.js";
import { shortAddress, timestamp } from "../lib/format.js";
import { navigate } from "../router.js";
import { Notice } from "../ui/Notice.js";

type VaultsPageProps = {
  health: Health | null;
  healthError: string | null;
  onRetry: () => void;
};

type List =
  | { status: "loading" }
  | { status: "ready"; vaults: VaultSummary[] }
  | { status: "error"; message: string };

const HEADERS = ["vault", "admin", "created", ""];

function VaultRow({ vault }: { vault: VaultSummary }) {
  return (
    <a className="vault-row" href={`#/vault/${vault.address}`}>
      <span className="vault-address">{shortAddress(vault.address, 16, 8)}</span>
      <span className="vault-meta">{shortAddress(vault.adminAddress, 10, 6)}</span>
      <span className="vault-meta">{timestamp(vault.createdAt)}</span>
      <span className="vault-open">open</span>
    </a>
  );
}

function VaultList({ list, onRefresh }: { list: List; onRefresh: () => void }) {
  return (
    <section className="card">
      <div className="card-head">
        <h2 className="card-title">Created through this instance</h2>
        <button type="button" className="link" onClick={onRefresh}>
          refresh
        </button>
      </div>
      {list.status === "loading" ? <p className="muted">Reading the index…</p> : null}
      {list.status === "error" ? <Notice kind="error">{list.message}</Notice> : null}
      {list.status === "ready" && list.vaults.length === 0 ? (
        <div className="empty">
          <p>No vault yet. Create one with your own wallet in four signatures.</p>
          <a className="btn primary" href="#/new">
            Create the first vault
          </a>
        </div>
      ) : null}
      {list.status === "ready" && list.vaults.length > 0 ? (
        <div className="vault-list">
          <div className="vault-row head">
            {HEADERS.map((label, index) => (
              <span key={index}>{label}</span>
            ))}
          </div>
          {list.vaults.map((vault) => (
            <VaultRow key={vault.address} vault={vault} />
          ))}
        </div>
      ) : null}
    </section>
  );
}

function OpenByAddress() {
  const [address, setAddress] = useState("");
  const [error, setError] = useState<string | null>(null);

  function open(event: FormEvent) {
    event.preventDefault();
    const value = address.trim();
    if (!value.startsWith("addr_test1")) {
      setError("A vault address starts with addr_test1");
      return;
    }
    setError(null);
    navigate(`/vault/${value}`);
  }

  return (
    <section className="card">
      <h2 className="card-title">Open by address</h2>
      <p className="muted">
        Any vault address can be read. Spending and closing need the policy
        parameters, which only exist for vaults this instance created.
      </p>
      <form className="inline-form" onSubmit={open}>
        <input
          aria-label="Vault address"
          placeholder="addr_test1…"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          spellCheck={false}
        />
        <button type="submit" className="btn">
          Open
        </button>
      </form>
      {error ? <p className="field-error">{error}</p> : null}
    </section>
  );
}

export function VaultsPage({ health, healthError, onRetry }: VaultsPageProps) {
  const [list, setList] = useState<List>({ status: "loading" });

  const load = useCallback(() => {
    setList({ status: "loading" });
    api
      .vaults()
      .then(({ vaults }) => setList({ status: "ready", vaults }))
      .catch((error: unknown) =>
        setList({ status: "error", message: describeError(error) }),
      );
  }, []);

  useEffect(load, [load]);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Vaults</h1>
          <p className="lede">
            A spending account your agent can use, inside limits the script
            enforces on every payment. The balance is held by the contract, not
            by this app.
          </p>
        </div>
        <a className="btn primary" href="#/new">
          New vault
        </a>
      </header>

      {healthError ? (
        <Notice kind="error" title="The control API is not answering">
          {healthError} Start it with <code>npm run control</code> in{" "}
          <code>off-chain</code>, then retry.
          <div className="notice-actions">
            <button type="button" className="btn" onClick={onRetry}>
              Retry
            </button>
          </div>
        </Notice>
      ) : null}

      {health ? (
        <dl className="strip">
          <div>
            <dt>network</dt>
            <dd>{health.network}</dd>
          </div>
          <div>
            <dt>provider</dt>
            <dd>{health.provider}</dd>
          </div>
          <div>
            <dt>asset</dt>
            <dd>{health.asset.name}</dd>
          </div>
          <div>
            <dt>vaults here</dt>
            <dd>{health.vaultCount}</dd>
          </div>
        </dl>
      ) : null}

      <VaultList list={list} onRefresh={load} />
      <OpenByAddress />
    </div>
  );
}
