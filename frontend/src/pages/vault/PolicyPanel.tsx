import type { VaultPolicy } from "../../api/types.js";
import { shortAddress } from "../../lib/format.js";

type PolicyPanelProps = {
  policy: VaultPolicy | null;
  asset: string;
  adminHash: string | null;
  agentHash: string | null;
};

function feeLabel(fee: VaultPolicy["settlementFee"], asset: string): string {
  if (!fee || fee.bps === 0) return "none";
  const rate = fee.bps / 100;
  return `${rate}% of each payment, swept at ${Number(fee.sweepMinUsdm)} ${asset}`;
}

export function PolicyPanel({ policy, asset, adminHash, agentHash }: PolicyPanelProps) {
  if (!policy) {
    return (
      <section className="card">
        <h2 className="card-title">Policy</h2>
        <p className="card-sub">
          The caps are compiled into this vault's script parameters and cannot be
          read back from its address. This instance did not create it, so the
          rules are unknown here. The balance and spend state are still read from
          the chain.
        </p>
      </section>
    );
  }

  return (
    <section className="card">
      <div className="card-head">
        <h2 className="card-title">Policy</h2>
        <span className="tag">script parameters</span>
      </div>

      <dl className="rules">
        <div>
          <dt>Per payment</dt>
          <dd>
            {policy.perPaymentUsdm.replace(/\.?0+$/, "")} {asset}
          </dd>
        </div>
        <div>
          <dt>Window budget</dt>
          <dd>
            {policy.dailyUsdm.replace(/\.?0+$/, "")} {asset} / {policy.windowHours}h
          </dd>
        </div>
        <div>
          <dt>Settlement fee</dt>
          <dd>{feeLabel(policy.settlementFee, asset)}</dd>
        </div>
        <div>
          <dt>Agent key</dt>
          <dd title={agentHash ?? undefined}>
            {agentHash ? shortAddress(agentHash, 10, 6) : "unknown"}
          </dd>
        </div>
        <div>
          <dt>Admin key</dt>
          <dd title={adminHash ?? undefined}>
            {adminHash ? shortAddress(adminHash, 10, 6) : "unknown"}
          </dd>
        </div>
      </dl>

      <div>
        <div className="section-label" style={{ marginBottom: 8 }}>
          Allowlisted merchants
        </div>
        <div className="chips">
          {policy.allowlist.map((entry) => (
            <span className="tag-chip" key={entry.address} title={entry.address}>
              {entry.name || shortAddress(entry.address, 10, 5)}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}
