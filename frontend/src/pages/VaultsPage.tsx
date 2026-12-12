import type { Health } from "../api/types.js";
import type { useFleet } from "../fleet/useFleet.js";
import { amount, shortAddress } from "../lib/format.js";
import { navigate } from "../router.js";
import { Notice } from "../ui/Notice.js";
import { useWallet } from "../wallet/context.js";

type VaultsPageProps = {
  fleet: ReturnType<typeof useFleet>;
  health: Health | null;
  healthError: string | null;
  onRetry: () => void;
};

function FleetStats({ fleet }: { fleet: VaultsPageProps["fleet"] }) {
  return (
    <dl className="stat-strip">
      <div>
        <dt>Held by the scripts</dt>
        <dd>
          {amount(fleet.totalUsdm.toFixed(6))} USDM
        </dd>
      </div>
      <div>
        <dt>Your vaults</dt>
        <dd>{fleet.vaults.length}</dd>
      </div>
      <div>
        <dt>Active</dt>
        <dd>{fleet.active}</dd>
      </div>
      <div>
        <dt>Closed</dt>
        <dd>{fleet.vaults.length - fleet.active}</dd>
      </div>
    </dl>
  );
}

function VaultCard({ entry }: { entry: VaultsPageProps["fleet"]["vaults"][number] }) {
  const { summary, view } = entry;
  const frozen = view?.status === "frozen";
  const spent = view?.spend ? Number(view.spend.spentUsdm) : null;
  const daily = view?.policy ? Number(view.policy.dailyUsdm) : null;
  const used = spent !== null && daily !== null && daily > 0 ? (spent / daily) * 100 : null;

  return (
    <button
      type="button"
      className="vault-card"
      onClick={() => navigate(`/vault/${summary.address}`)}
    >
      <div className="vault-card-head">
        <span className="vault-card-name">{frozen ? "Closed vault" : "Agent vault"}</span>
        <span className={`tag ${frozen ? "" : "ok"}`}>{frozen ? "closed" : "active"}</span>
      </div>

      <div>
        <div className="vault-card-balance">
          {view ? amount(view.balance.usdm) : "n/a"}
          <small>USDM</small>
        </div>
        <div className="hint">{view ? `${amount(view.balance.ada)} ADA for fees` : "balance unreadable"}</div>
      </div>

      {used !== null ? (
        <div className="meter-block">
          <div className="meter">
            <span style={{ width: `${Math.min(100, used)}%` }} />
          </div>
          <div className="meter-label">
            <span>
              {amount(view?.spend?.spentUsdm ?? "0")} of {amount(view?.policy?.dailyUsdm ?? "0")} this window
            </span>
            <span>{Math.round(used)}%</span>
          </div>
        </div>
      ) : (
        <p className="hint">
          {frozen ? "The policy has nothing left to protect." : "Policy parameters unknown here."}
        </p>
      )}

      <div className="vault-card-foot">
        <span className="mono">{shortAddress(summary.address, 12, 6)}</span>
        <span>open →</span>
      </div>
    </button>
  );
}

function EmptyState() {
  const wallet = useWallet();

  if (!wallet.address) {
    return (
      <div className="empty-state">
        <div className="empty-icon">+</div>
        <h2>Connect your wallet</h2>
        <p className="muted">
          This index is scoped to the admin wallet. Connect in the top bar to see
          your vaults, or open one by address from the sidebar.
        </p>
      </div>
    );
  }

  return (
    <div className="empty-state">
      <div className="empty-icon">+</div>
      <h2>No vault for this wallet yet</h2>
      <p className="muted">
        Create an on-chain spending account with a per payment cap, a daily budget
        and an allowlist. Four signatures, then the agent can pay.
      </p>
      <button type="button" className="btn primary" onClick={() => navigate("/new")}>
        Create the first vault
      </button>
    </div>
  );
}

function OverviewHero({
  refreshing,
  onRetry,
}: {
  refreshing: boolean;
  onRetry: () => void;
}) {
  return (
    <section className="hero">
      <div>
        <div className="eyebrow">Spending authority</div>
        <h1>Program your money.</h1>
        <p className="lede">
          Set a per payment cap, a daily budget and an allowlist. The script
          enforces them; the agent key cannot raise them or close the vault.
          This page only reads that state.
        </p>
      </div>
      <div className="hero-actions">
        <button type="button" className="btn primary" onClick={() => navigate("/new")}>
          New vault
        </button>
        <button type="button" className="btn" onClick={onRetry} disabled={refreshing}>
          {refreshing ? "Refreshing…" : "Refresh"}
        </button>
      </div>
    </section>
  );
}

export function VaultsPage({ fleet, health, healthError, onRetry }: VaultsPageProps) {
  return (
    <div className="page">
      <OverviewHero refreshing={fleet.status === "loading"} onRetry={onRetry} />

      {healthError ? (
        <Notice kind="error" title="The control API is not answering">
          {healthError} Start it with <code>npm run control</code> in{" "}
          <code>off-chain</code>, or <code>just frontend</code> from the root.
          <div className="notice-actions">
            <button type="button" className="btn sm" onClick={onRetry}>
              Retry
            </button>
          </div>
        </Notice>
      ) : null}

      {fleet.status === "error" ? (
        <Notice kind="error" title="The vault index could not be read">
          {fleet.error}
        </Notice>
      ) : null}

      <FleetStats fleet={fleet} />

      {health ? (
        <p className="hint">
          Network {health.network}, provider{" "}
          {health.provider === "devnet" ? "local devnet" : health.provider}, asset{" "}
          {health.asset.name}. The index is scoped to your admin wallet; balances
          and spend state are read from the chain.
        </p>
      ) : null}

      {fleet.status === "ready" && fleet.vaults.length === 0 ? <EmptyState /> : null}

      {fleet.vaults.length > 0 ? (
        <div className="vault-cards stagger">
          {fleet.vaults.map((entry) => (
            <VaultCard key={entry.summary.address} entry={entry} />
          ))}
        </div>
      ) : null}

      <section className="card">
        <div className="card-head">
          <h2 className="card-title">How a payment gets refused</h2>
          <span className="hint">the order the ledger checks them</span>
        </div>
        <div className="grid-3 stagger">
          <div>
            <div className="section-label">1 · Per payment</div>
            <p className="card-sub">
              A payment above the cap cannot be built. There is no transaction to
              sign, not a failed one.
            </p>
          </div>
          <div>
            <div className="section-label">2 · This window</div>
            <p className="card-sub">
              The vault datum carries the accumulator. Spending past the budget
              leaves the state inconsistent, so the script rejects it.
            </p>
          </div>
          <div>
            <div className="section-label">3 · This merchant</div>
            <p className="card-sub">
              Every output that is not the vault itself must be on the allowlist.
              A compromised agent cannot pay an attacker.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
