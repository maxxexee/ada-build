import type { PaymentRow } from "../../api/types.js";
import { amount, shortAddress, timestamp } from "../../lib/format.js";

type ActivityTableProps = {
  payments: PaymentRow[];
  asset: string;
  error: string | null;
};

export function ActivityTable({ payments, asset, error }: ActivityTableProps) {
  return (
    <section className="card">
      <div className="card-head">
        <h2 className="card-title">Activity</h2>
        <span className="hint">read from the vault address</span>
      </div>
      {error ? <p className="field-error">{error}</p> : null}
      {payments.length === 0 && !error ? (
        <p className="muted">
          No movement yet. Every payment and deposit appears here after the
          provider indexes it.
        </p>
      ) : null}
      {payments.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>time</th>
              <th>counterparty</th>
              <th>direction</th>
              <th className="right">amount</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {payments.map((row) => (
              <tr key={row.id}>
                <td className="mono">{timestamp(row.createdAt)}</td>
                <td title={row.counterparty}>
                  {row.merchantName ?? shortAddress(row.counterparty, 10, 6)}
                </td>
                <td>
                  <span className={`tag ${row.direction}`}>{row.direction}</span>
                </td>
                <td className="right mono">
                  {row.direction === "out" ? "-" : "+"}
                  {amount(row.amountUsdm)} {asset}
                </td>
                <td className="right">
                  {row.explorerUrl ? (
                    <a className="link" href={row.explorerUrl} target="_blank" rel="noreferrer">
                      tx
                    </a>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}
