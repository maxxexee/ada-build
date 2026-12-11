import type { PaymentRow } from "../../api/types.js";
import { amount } from "../../lib/format.js";

type SpendChartProps = {
  payments: PaymentRow[];
  perPaymentCap: string | null;
  asset: string;
};

const MAX_BARS = 10;

function label(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "n/a";
  const sameDay = date.toDateString() === new Date().toDateString();
  return sameDay
    ? date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/**
 * The last outward payments against the per payment cap. The cap line is the
 * point: a bar that reaches it is the most a single payment can ever be.
 */
export function SpendChart({ payments, perPaymentCap, asset }: SpendChartProps) {
  const bars = payments
    .filter((row) => row.direction === "out")
    .slice(0, MAX_BARS)
    .reverse();

  const cap = perPaymentCap === null ? null : Number(perPaymentCap);
  const largest = Math.max(...bars.map((row) => Number(row.amountUsdm)), 0);
  const scale = Math.max(cap ?? 0, largest, 0.000001);
  const capPercent = cap === null ? null : Math.min(100, (cap / scale) * 100);

  return (
    <div className="chart">
      <div className={`chart-plot ${bars.length === 0 ? "is-empty" : ""}`}>
        {bars.length === 0 ? (
          <span>No payment yet. The chart fills as the agent spends.</span>
        ) : (
          <>
            <div className="chart-gridline" style={{ bottom: "50%" }} />
            <div className="chart-gridline" style={{ bottom: "25%" }} />
            {capPercent !== null ? (
              <div className="chart-cap" style={{ bottom: `${capPercent}%` }}>
                <span>
                  cap {amount(String(cap))} {asset}
                </span>
              </div>
            ) : null}
            {bars.map((row) => {
              const height = Math.max(2, (Number(row.amountUsdm) / scale) * 100);
              return (
                <div
                  key={row.id}
                  className="bar-wrap"
                  title={`${row.merchantName ?? row.counterparty}: ${amount(row.amountUsdm)} ${asset}`}
                >
                  <div
                    className="bar"
                    style={{ height: `${height}%` }}
                    role="img"
                    aria-label={`${amount(row.amountUsdm)} ${asset} paid on ${label(row.createdAt)}`}
                  />
                </div>
              );
            })}
          </>
        )}
      </div>

      {bars.length > 0 ? (
        <div className="chart-axis">
          {bars.map((row) => (
            <span key={row.id}>{label(row.createdAt)}</span>
          ))}
        </div>
      ) : null}

      <div className="chart-legend">
        <span className="legend-key">
          <span className="legend-swatch" /> Paid out
        </span>
        {capPercent !== null ? (
          <span className="legend-key">
            <span className="legend-swatch cap" /> Per payment cap
          </span>
        ) : null}
      </div>
    </div>
  );
}
