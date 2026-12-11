import type { VaultPolicy } from "../../api/types.js";
import { shortAddress } from "../../lib/format.js";

type PolicyPanelProps = {
  policy: VaultPolicy | null;
  asset: string;
  adminHash: string | null;
  agentHash: string | null;
};

export function PolicyPanel({ policy, asset, adminHash, agentHash }: PolicyPanelProps) {
  if (!policy) {
    return (
      <section className="card">
        <h2 className="card-title">Policy</h2>
        <p className="muted">
          The caps are compiled into this vault's script parameters and cannot be
          read back from its address. This instance did not create it, so the
          rules are unknown here. The balance and spend state below are still read
          from the chain.
        </p>
      </section>
    );
  }

  return (
    <section className="card">
      <h2 className="card-title">Policy</h2>
      <dl className="rules">
        <div>
          <dt>Per payment</dt>
          <dd>
            {policy.perPaymentUsdm.replace(/\.?0+$/, "")} {asset}
          </dd>
        </div>
        <div>
          <dt>Daily window</dt>
          <dd>
            {policy.dailyUsdm.replace(/\.?0+$/, "")} {asset}
          </dd>
        </div>
        <div>
          <dt>Window length</dt>
          <dd>{policy.windowHours}h, fixed boundaries</dd>
        </div>
        <div>
          <dt>Agent key hash</dt>
          <dd className="mono" title={agentHash ?? undefined}>
            {agentHash ? shortAddress(agentHash, 12, 8) : "unknown"}
          </dd>
        </div>
        <div>
          <dt>Admin key hash</dt>
          <dd className="mono" title={adminHash ?? undefined}>
            {adminHash ? shortAddress(adminHash, 12, 8) : "unknown"}
          </dd>
        </div>
      </dl>

      <h3 className="card-title allow-head">Merchant allowlist</h3>
      <div className="allow-table">
        {policy.allowlist.map((entry) => (
          <div className="allow-entry" key={entry.address}>
            <span>{entry.name || "unnamed"}</span>
            <span className="mono" title={entry.address}>
              {shortAddress(entry.address, 12, 6)}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}
