import { percent } from "../lib/format.js";

type MeterProps = {
  used: string;
  total: string;
  label: string;
};

/** Spend against the daily cap, as a bar and a label. */
export function Meter({ used, total, label }: MeterProps) {
  const filled = percent(used, total);
  return (
    <div className="meter-block">
      <div
        className="meter"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(filled)}
      >
        <span style={{ width: `${filled}%` }} />
      </div>
      <span className="meter-label">{label}</span>
    </div>
  );
}
