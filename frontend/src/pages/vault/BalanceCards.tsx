import type { VaultView } from "../../api/types.js";
import { amount, timeLeft, timestamp } from "../../lib/format.js";
import { Meter } from "../../ui/Meter.js";

type BalanceCardsProps = {
  view: VaultView;
  asset: string;
};

export function BalanceCards({ view, asset }: BalanceCardsProps) {
  const policy = view.policy;
  const spend = view.spend;

  return (
    <div className="balance-grid">
      <section className="card balance-card">
        <h2 className="card-title">Balance</h2>
        <div className="balance">
          {amount(view.balance.usdm)}
          <span className="unit">{asset}</span>
        </div>
        <div className="sub">{amount(view.balance.ada)} ADA for fees and min UTxO</div>
        <span className="hint">held by the vault script, not by this app</span>
      </section>

      <section className="card">
        <h2 className="card-title">This window</h2>
        {spend && policy ? (
          <>
            <Meter
              used={spend.spentUsdm}
              total={policy.dailyUsdm}
              label={`${amount(spend.spentUsdm)} of ${amount(policy.dailyUsdm)} ${asset} spent`}
            />
            <div className="row">
              <span className="label">remaining</span>
              <span className="mono">
                {amount(spend.remainingUsdm)} {asset}
              </span>
            </div>
            <div className="row">
              <span className="label">resets</span>
              <span title={timestamp(spend.windowEnd)}>in {timeLeft(spend.windowEnd)}</span>
            </div>
          </>
        ) : (
          <p className="muted">
            {view.status === "frozen"
              ? "The vault is closed."
              : "The spend window is unknown here because this instance did not create the vault."}
          </p>
        )}
      </section>
    </div>
  );
}
