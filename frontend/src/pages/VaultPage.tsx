import { Address } from "../ui/Address.js";
import { Notice } from "../ui/Notice.js";
import { ActivityTable } from "./vault/ActivityTable.js";
import { AgentConsole } from "./vault/AgentConsole.js";
import { BalanceCards } from "./vault/BalanceCards.js";
import { PolicyPanel } from "./vault/PolicyPanel.js";
import { RevokePanel } from "./vault/RevokePanel.js";
import { useVault } from "./vault/useVault.js";

type VaultPageProps = {
  address: string;
  asset: string;
};

function LoadingPanel() {
  return (
    <div className="page">
      <a className="back" href="#/">
        All vaults
      </a>
      <p className="muted">Reading the vault from the chain…</p>
    </div>
  );
}

function ErrorPanel({ message, onRetry }: { message: string | null; onRetry: () => void }) {
  return (
    <div className="page">
      <a className="back" href="#/">
        All vaults
      </a>
      <Notice kind="error" title="This vault could not be read">
        {message}
        <div className="notice-actions">
          <button type="button" className="btn" onClick={onRetry}>
            Retry
          </button>
        </div>
      </Notice>
    </div>
  );
}

export function VaultPage({ address, asset }: VaultPageProps) {
  const { view, payments, error, historyError, loading, refresh } = useVault(address);

  if (loading && !view) return <LoadingPanel />;
  if (!view) return <ErrorPanel message={error} onRetry={refresh} />;

  const frozen = view.status === "frozen";

  return (
    <div className="page">
      <a className="back" href="#/">
        All vaults
      </a>

      <header className="page-head vault-head">
        <div>
          <h1>Vault</h1>
          <Address value={view.address} href={view.explorerUrl} head={18} tail={8} />
        </div>
        <span className={`pill ${view.status}`}>{view.status}</span>
      </header>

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

      <div className="vault-grid">
        <div className="column">
          <BalanceCards view={view} asset={asset} />
          <PolicyPanel
            policy={view.policy}
            asset={asset}
            adminHash={view.admin?.keyHash ?? null}
            agentHash={view.agent?.keyHash ?? null}
          />
          <ActivityTable payments={payments} asset={asset} error={historyError} />
        </div>

        <aside className="column">
          <AgentConsole view={view} asset={asset} onSettled={refresh} />
          <RevokePanel view={view} asset={asset} onSettled={refresh} />
          {!view.capabilities.spend && view.status === "active" ? (
            <p className="hint">
              Read only. This instance has no policy parameters for the vault, so
              it cannot build a spend or close.
            </p>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
