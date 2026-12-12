/** Minimal bech32 for Cardano addresses. Keeps the wallet client light. */

const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const GENERATORS = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

function polymod(values: number[]): number {
  let checksum = 1;
  for (const value of values) {
    const top = checksum >>> 25;
    checksum = ((checksum & 0x1ffffff) << 5) ^ value;
    for (let bit = 0; bit < 5; bit += 1) {
      const generator = GENERATORS[bit];
      if (generator !== undefined && (top >>> bit) & 1) checksum ^= generator;
    }
  }
  return checksum;
}

function expandHrp(hrp: string): number[] {
  const expanded: number[] = [];
  for (let index = 0; index < hrp.length; index += 1) {
    expanded.push(hrp.charCodeAt(index) >> 5);
  }
  expanded.push(0);
  for (let index = 0; index < hrp.length; index += 1) {
    expanded.push(hrp.charCodeAt(index) & 31);
  }
  return expanded;
}

function convertBits(
  data: ArrayLike<number>,
  from: number,
  to: number,
  pad: boolean,
): number[] | null {
  let accumulator = 0;
  let bits = 0;
  const result: number[] = [];
  const max = (1 << to) - 1;

  for (const value of Array.from(data)) {
    if (value < 0 || value >> from !== 0) return null;
    accumulator = (accumulator << from) | value;
    bits += from;
    while (bits >= to) {
      bits -= to;
      result.push((accumulator >> bits) & max);
    }
  }

  if (pad) {
    if (bits > 0) result.push((accumulator << (to - bits)) & max);
  } else if (bits >= from || ((accumulator << (to - bits)) & max) !== 0) {
    return null;
  }
  return result;
}

export function encodeBech32(hrp: string, bytes: Uint8Array): string {
  const words = convertBits(bytes, 8, 5, true);
  if (!words) throw new Error("Could not encode the address");
  const checksum = polymod([...expandHrp(hrp), ...words, 0, 0, 0, 0, 0, 0]) ^ 1;
  const tail: number[] = [];
  for (let index = 0; index < 6; index += 1) {
    tail.push((checksum >>> (5 * (5 - index))) & 31);
  }
  return `${hrp}1${[...words, ...tail].map((value) => CHARSET[value]).join("")}`;
}

export function decodeBech32(value: string): { hrp: string; bytes: Uint8Array } {
  const lower = value.toLowerCase();
  const separator = lower.lastIndexOf("1");
  if (separator < 1 || separator + 7 > lower.length) {
    throw new Error("Invalid address");
  }
  const hrp = lower.slice(0, separator);
  const words = lower
    .slice(separator + 1)
    .split("")
    .map((char) => CHARSET.indexOf(char));
  if (words.some((word) => word < 0)) throw new Error("Invalid address");
  if (polymod([...expandHrp(hrp), ...words]) !== 1) {
    throw new Error("Invalid address checksum");
  }
  const bytes = convertBits(words.slice(0, -6), 5, 8, false);
  if (!bytes) throw new Error("Invalid address data");
  return { hrp, bytes: Uint8Array.from(bytes) };
}
