import { Address } from "../ui/Address.js";
import { Notice } from "../ui/Notice.js";
import { ActivityTable } from "./vault/ActivityTable.js";
import { AgentConsole } from "./vault/AgentConsole.js";
import { PolicyPanel } from "./vault/PolicyPanel.js";
import { RevokePanel } from "./vault/RevokePanel.js";
import { SpendChart } from "./vault/SpendChart.js";
import { VaultStats } from "./vault/VaultStats.js";
import { useVault } from "./vault/useVault.js";

type VaultPageProps = {
  address: string;
  asset: string;
  onMutated: () => void;
};

function LoadingPanel() {
  return (
    <div className="page">
      <a className="back" href="#/">← All vaults</a>
      <p className="muted">Reading the vault from the chain…</p>
    </div>
  );
}

function ErrorPanel({ message, onRetry }: { message: string | null; onRetry: () => void }) {
  return (
    <div className="page">
      <a className="back" href="#/">← All vaults</a>
      <Notice kind="error" title="This vault could not be read">
        {message}
        <div className="notice-actions">
          <button type="button" className="btn sm" onClick={onRetry}>
            Retry
          </button>
        </div>
      </Notice>
    </div>
  );
}

function VaultHeader({
  view,
  onRefresh,
}: {
  view: NonNullable<ReturnType<typeof useVault>["view"]>;
  onRefresh: () => void;
}) {
  const frozen = view.status === "frozen";
  return (
    <header className="page-head">
      <div>
        <a className="back" href="#/">
          ← All vaults
        </a>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 4 }}>
          <h1>{frozen ? "Closed vault" : "Agent vault"}</h1>
          <span className={`tag ${frozen ? "" : "ok"}`}>{view.status}</span>
        </div>
        <div style={{ marginTop: 6 }}>
          <Address value={view.address} href={view.explorerUrl} head={18} tail={8} />
        </div>
      </div>
      <div className="page-head-actions">
        <button type="button" className="btn sm" onClick={onRefresh}>
          Refresh
        </button>
        <a className="btn sm primary" href="#agent-run">
          Run agent
        </a>
      </div>
    </header>
  );
}

export function VaultPage({ address, asset, onMutated }: VaultPageProps) {
  const { view, payments, error, historyError, loading, refresh } = useVault(address);

  if (loading && !view) return <LoadingPanel />;
  if (!view) return <ErrorPanel message={error} onRetry={refresh} />;

  const frozen = view.status === "frozen";

  function reload() {
    refresh();
    onMutated();
  }

  return (
    <div className="page">
      <VaultHeader view={view} onRefresh={reload} />

      {frozen ? (
        <Notice kind="info" title="Vault closed">
          The NFT is burned and the balance is back with the admin. The policy no
          longer has anything to protect.
        </Notice>
      ) : null}

      {error ? (
        <Notice kind="error" title="The last refresh failed">
          {error} Showing the last state read from the chain.
        </Notice>
      ) : null}

      <VaultStats view={view} asset={asset} />

      <div className="split">
        <section className="card">
          <div className="card-head">
            <h2 className="card-title">Spend against limits</h2>
            <span className="hint">
              last {Math.min(10, payments.filter((row) => row.direction === "out").length)}{" "}
              payments
            </span>
          </div>
          <SpendChart
            payments={payments}
            perPaymentCap={view.policy?.perPaymentUsdm ?? null}
            asset={asset}
          />
        </section>

        <PolicyPanel
          policy={view.policy}
          asset={asset}
          adminHash={view.admin?.keyHash ?? null}
          agentHash={view.agent?.keyHash ?? null}
        />
      </div>

      <div className="vault-layout">
        <div className="column">
          <ActivityTable payments={payments} asset={asset} error={historyError} />
        </div>

        <aside className="column">
          <AgentConsole view={view} asset={asset} onSettled={reload} />
          <RevokePanel view={view} asset={asset} onSettled={reload} />
          {!view.capabilities.spend && view.status === "active" ? (
            <p className="hint">
              Read only. This instance has no policy parameters for the vault,
              because it did not create it or created it before the settlement
              fee, so it cannot build a spend or close.
            </p>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
