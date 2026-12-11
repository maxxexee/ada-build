import type { PaymentRow } from "../../api/types.js";
import { amount, shortAddress, timestamp } from "../../lib/format.js";

type ActivityTableProps = {
  payments: PaymentRow[];
  asset: string;
  error: string | null;
};

function PaymentRow({ row, asset }: { row: PaymentRow; asset: string }) {
  return (
    <tr>
      <td>
        <div className="merchant-cell">
          <span className="merchant-icon">{row.direction === "in" ? "IN" : "402"}</span>
          <div style={{ minWidth: 0 }}>
            <span className="merchant-name">
              {row.merchantName ?? shortAddress(row.counterparty, 10, 6)}
            </span>
            <span className="merchant-meta" title={row.txHash}>
              {row.reason ?? shortAddress(row.counterparty, 12, 6)}
            </span>
          </div>
        </div>
      </td>
      <td>
        <span className="table-amount">
          {row.direction === "out" ? "-" : "+"}
          {amount(row.amountUsdm)}
        </span>
        <span className="hint"> {asset}</span>
      </td>
      <td>
        <span className={`tag ${row.direction}`}>{row.direction}</span>
      </td>
      <td className="mono">{timestamp(row.createdAt)}</td>
      <td className="right">
        {row.explorerUrl ? (
          <a className="link" href={row.explorerUrl} target="_blank" rel="noreferrer">
            tx
          </a>
        ) : (
          <span className="hint">n/a</span>
        )}
      </td>
    </tr>
  );
}

export function ActivityTable({ payments, asset, error }: ActivityTableProps) {
  return (
    <section className="card">
      <div className="card-head">
        <h2 className="card-title">Activity</h2>
        <span className="hint">read from the vault address</span>
      </div>

      {error ? <p className="field-error">{error}</p> : null}

      {payments.length === 0 && !error ? (
        <p className="card-sub">
          No movement yet. Every payment and deposit appears here after the
          provider indexes it.
        </p>
      ) : null}

      {payments.length > 0 ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Merchant / activity</th>
                <th>Amount</th>
                <th>Direction</th>
                <th>Time</th>
                <th className="right">Explorer</th>
              </tr>
            </thead>
            <tbody>
              {payments.map((row) => (
                <PaymentRow key={row.id} row={row} asset={asset} />
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
