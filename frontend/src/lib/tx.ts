/**
 * CIP-30 `signTx` returns a witness set (CBOR map). Some wallets return the
 * full signed transaction (CBOR array) anyway. The API accepts either: it gets
 * the unsigned transaction plus the witness sets to merge.
 */

/** CBOR major type: the top three bits of the first byte. */
const MAJOR_TYPE_SHIFT = 5;
const WITNESS_SET_MAJOR_TYPE = 5;

export type Submission = { cbor: string; witnesses?: string[] };

export function submissionOf(unsigned: string, signed: string): Submission {
  const majorType = Number.parseInt(signed.slice(0, 2), 16) >> MAJOR_TYPE_SHIFT;
  if (majorType === WITNESS_SET_MAJOR_TYPE) {
    return { cbor: unsigned, witnesses: [signed] };
  }
  return { cbor: signed };
}
