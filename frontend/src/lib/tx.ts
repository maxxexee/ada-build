/**
 * CIP-30 `signTx` returns a witness set (CBOR map). Some wallets return the
 * full signed transaction (CBOR array) anyway. The API accepts either: it gets
 * the unsigned transaction plus the witness sets to merge.
 */

const WITNESS_SET_MAJOR_TYPE = 5;

export type Submission = { cbor: string; witnesses?: string[] };

export function submissionOf(unsigned: string, signed: string): Submission {
  const majorType = Number.parseInt(signed.slice(0, 2), 16) >> 4;
  if (majorType === WITNESS_SET_MAJOR_TYPE) {
    return { cbor: unsigned, witnesses: [signed] };
  }
  return { cbor: signed };
}
