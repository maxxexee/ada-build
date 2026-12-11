import { formatUsdm } from "./drafts.js";
import type { AppEnv } from "./env.js";

/**
 * Payment rows come from the vault address's transaction history through the
 * Blockfrost-compatible REST surface, so they survive a restart. A row is the
 * net movement of the counted asset for one transaction at the vault address.
 */

export type PaymentRow = {
  id: string;
  createdAt: string;
  direction: "out" | "in";
  merchantName: string | null;
  counterparty: string;
  amountUsdm: string;
  status: "settled";
  reason: null;
  txHash: string;
  explorerUrl: string | null;
};

type AssetEntry = { unit: string; quantity: string };
type AddressedEntry = { address: string; amount: AssetEntry[] };
type TxUtxos = { inputs: AddressedEntry[]; outputs: AddressedEntry[] };
type TxSummary = { tx_hash: string; block_time: number };

const CACHE_MS = 15_000;
const REQUEST_TIMEOUT_MS = 20_000;
const cache = new Map<string, { at: number; rows: PaymentRow[] }>();

async function fetchJson<T>(env: AppEnv, path: string): Promise<T> {
  const response = await fetch(`${env.restUrl}${path}`, {
    headers: env.restHeaders,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`chain history request failed: HTTP ${response.status}`);
  }
  return (await response.json()) as T;
}

function quantityAt(entries: AddressedEntry[], address: string, unit: string): bigint {
  return entries
    .filter((entry) => entry.address === address)
    .flatMap((entry) => entry.amount)
    .filter((asset) => asset.unit === unit)
    .reduce((sum, asset) => sum + BigInt(asset.quantity), 0n);
}

function otherParty(
  entries: AddressedEntry[],
  address: string,
  unit: string,
  skip?: string,
): string {
  const match = entries.find(
    (entry) =>
      entry.address !== address &&
      entry.address !== skip &&
      entry.amount.some((asset) => asset.unit === unit),
  );
  return match?.address ?? "";
}

export async function readHistory(
  env: AppEnv,
  address: string,
  unit: string,
  limit: number,
  names: Map<string, string>,
  feeAddress?: string,
): Promise<PaymentRow[]> {
  const cacheKey = `${address}:${unit}:${limit}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.rows;

  const transactions = await fetchJson<TxSummary[]>(
    env,
    `/addresses/${address}/transactions?count=${limit}&order=desc`,
  );
  const rows: PaymentRow[] = [];
  for (const transaction of transactions.slice(0, limit)) {
    const utxos = await fetchJson<TxUtxos>(env, `/txs/${transaction.tx_hash}/utxos`);
    const before = quantityAt(utxos.inputs, address, unit);
    const after = quantityAt(utxos.outputs, address, unit);
    const delta = after - before;
    if (delta === 0n) continue;
    const direction = delta < 0n ? "out" : "in";
    // A swept fee leaves the vault in the same transaction as the payment.
    // Reporting it as part of the merchant amount would overstate what the
    // merchant was paid, so the row shows the settlement only.
    const fee =
      direction === "out" && feeAddress
        ? quantityAt(utxos.outputs, feeAddress, unit)
        : 0n;
    const amount = (delta < 0n ? -delta : delta) - fee;
    if (amount <= 0n) continue;
    const counterparty = otherParty(
      direction === "out" ? utxos.outputs : utxos.inputs,
      address,
      unit,
      direction === "out" ? feeAddress : undefined,
    );
    rows.push({
      id: transaction.tx_hash,
      createdAt: new Date(transaction.block_time * 1000).toISOString(),
      direction,
      merchantName: names.get(counterparty) ?? null,
      counterparty,
      amountUsdm: formatUsdm(amount),
      status: "settled",
      reason: null,
      txHash: transaction.tx_hash,
      explorerUrl: env.explorerBase
        ? `${env.explorerBase}/transaction/${transaction.tx_hash}`
        : null,
    });
  }

  cache.set(cacheKey, { at: Date.now(), rows });
  return rows;
}
