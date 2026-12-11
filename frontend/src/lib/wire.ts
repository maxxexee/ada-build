/** x402 headers are base64 of UTF-8 JSON. Browsers have atob and btoa only. */

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export function encodeBase64Json(value: unknown): string {
  return toBase64(new TextEncoder().encode(JSON.stringify(value)));
}

export function decodeBase64Json<T>(value: string): T {
  return JSON.parse(new TextDecoder().decode(fromBase64(value))) as T;
}

export function hexToBase64(hex: string): string {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return toBase64(bytes);
}
