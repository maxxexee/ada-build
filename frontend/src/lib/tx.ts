import { api } from "../api/client.js";

/**
 * CIP-30 `signTx` returns a witness set (CBOR map). Some wallets return the
 * full signed transaction (CBOR array) anyway. The API accepts either: it gets
 * the unsigned transaction plus the witness sets to merge.
 */

/** CBOR major type: the top three bits of the first byte. */
const MAJOR_TYPE_SHIFT = 5;
const WITNESS_SET_MAJOR_TYPE = 5;

const POLL_ATTEMPTS = 10;
const POLL_DELAY_MS = 4_000;

export type Submission = { cbor: string; witnesses?: string[] };

/**
 * Polls the control API until the chain indexes the transaction. The API answers
 * one read at a time, so a slow block is a series of short requests.
 */
export async function waitForTx(
  txHash: string,
  address: string,
  onAttempt?: (attempt: number) => void,
): Promise<boolean> {
  for (let attempt = 0; attempt < POLL_ATTEMPTS; attempt += 1) {
    onAttempt?.(attempt);
    const status = await api.txStatus(txHash, address);
    if (status.confirmed) return true;
    await new Promise((resolve) => window.setTimeout(resolve, POLL_DELAY_MS));
  }
  return false;
}

export function submissionOf(unsigned: string, signed: string): Submission {
  const majorType = Number.parseInt(signed.slice(0, 2), 16) >> MAJOR_TYPE_SHIFT;
  if (majorType === WITNESS_SET_MAJOR_TYPE) {
    return { cbor: unsigned, witnesses: [signed] };
  }
  return { cbor: signed };
}
