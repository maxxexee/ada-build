import type { VaultView } from "../../api/types.js";
import { amount, percent, timeLeft } from "../../lib/format.js";

type VaultStatsProps = {
  view: VaultView;
  asset: string;
};

function WindowKpi({ view, asset }: VaultStatsProps) {
  const frozen = view.status === "frozen";
  const policy = view.policy;
  const spend = view.spend;
  const used = spend && policy ? percent(spend.spentUsdm, policy.dailyUsdm) : null;
  const tone = used === null ? "" : used >= 100 ? "full" : used >= 80 ? "warn" : "";

  return (
    <section className="kpi">
      <div className="kpi-head">
        <span>Window usage</span>
        {spend && policy ? (
          <span className="hint mono">
            {amount(spend.spentUsdm)} / {amount(policy.dailyUsdm)}
          </span>
        ) : null}
      </div>

      {used === null || !spend || !policy ? (
        <>
          <div className="kpi-value">
            0<small>%</small>
          </div>
          <div className="kpi-foot">
            <span>
              {frozen
                ? "The vault is closed."
                : "Policy parameters unknown here, so the window is not shown."}
            </span>
          </div>
        </>
      ) : (
        <>
          <div className="kpi-value">
            {Math.round(used)}
            <small>%</small>
          </div>
          <div className="meter-block">
            <div className={`meter ${tone}`}>
              <span style={{ width: `${used}%` }} />
            </div>
            <div className="kpi-foot">
              <span>
                {amount(spend.remainingUsdm)} {asset} left
              </span>
              <span>{timeLeft(spend.windowEnd)}</span>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

export function VaultStats({ view, asset }: VaultStatsProps) {
  const frozen = view.status === "frozen";

  return (
    <div className="grid-3 stagger">
      <section className="kpi">
        <div className="kpi-head">
          <span>{asset} balance</span>
          <span className="hint">{frozen ? "closed" : "spendable"}</span>
        </div>
        <div className="kpi-value">
          {amount(view.balance.usdm)}
          <small>{asset}</small>
        </div>
        <div className="kpi-foot">
          <span>held by the vault script</span>
        </div>
      </section>

      <section className="kpi">
        <div className="kpi-head">
          <span>ADA balance</span>
          <span className="hint">fees and min UTxO</span>
        </div>
        <div className="kpi-value">
          {amount(view.balance.ada)}
          <small>ADA</small>
        </div>
        <div className="kpi-foot">
          <span>{view.network}</span>
        </div>
      </section>

      <WindowKpi view={view} asset={asset} />
    </div>
  );
}
