/** Display helpers. Amounts arrive as fixed point decimal strings. */

const GROUPED = new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 });

export function amount(value: string): string {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? GROUPED.format(parsed) : value;
}

export function shortAddress(address: string, head = 10, tail = 6): string {
  if (address.length <= head + tail + 1) return address;
  return `${address.slice(0, head)}…${address.slice(-tail)}`;
}

export function timeLeft(iso: string): string {
  const remaining = new Date(iso).getTime() - Date.now();
  if (!Number.isFinite(remaining) || remaining <= 0) return "resets now";
  const minutes = Math.ceil(remaining / 60_000);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`;
  if (hours > 0) return `${hours}h ${String(rest).padStart(2, "0")}m`;
  return `${rest}m`;
}

export function timestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Atomic units to a grouped decimal string, for x402 quote amounts. */
export function atomic(value: string, decimals = 6): string {
  const padded = value.padStart(decimals + 1, "0");
  const whole = Number(padded.slice(0, -decimals));
  const fraction = padded.slice(-decimals).replace(/0+$/, "");
  const head = Number.isFinite(whole) ? whole.toLocaleString("en-US") : padded;
  return fraction ? `${head}.${fraction}` : head;
}

export function percent(part: string, whole: string): number {
  const total = Number(whole);
  if (!Number.isFinite(total) || total <= 0) return 0;
  return Math.min(100, Math.max(0, (Number(part) / total) * 100));
}
