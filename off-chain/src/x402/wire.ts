/** x402 v2 wire types for the Cardano exact scheme. */

export type ResourceInfo = {
  url: string;
  description: string;
  mimeType: string;
};

export type PaymentRequirement = {
  scheme: "exact";
  network: string;
  amount: string;
  asset: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra: {
    assetTransferMethod: "default";
    confirmationPolicy: { l1Confirmations: number };
    /** Single-use challenge nonce the payer echoes back in its payload. */
    challengeNonce?: string;
  };
};

export type PaymentRequired = {
  x402Version: 2;
  error: string;
  resource: ResourceInfo;
  accepts: PaymentRequirement[];
};

export type PaymentPayload = {
  x402Version: 2;
  resource: ResourceInfo;
  accepted: PaymentRequirement;
  payload: {
    /** Signed, unbroadcast transaction CBOR, base64 encoded. */
    transaction: string;
    /** The single-use nonce from the 402 challenge, echoed unchanged. */
    nonce: string;
  };
};

export type SettlementResponse = {
  success: boolean;
  network: string;
  transaction: string;
  errorReason?: string;
  extra?: { status: "confirmed" | "pending" };
};

export function encodeHeader(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64");
}

export function decodeHeader<T>(value: string): T {
  return JSON.parse(Buffer.from(value, "base64").toString("utf8")) as T;
}

/** x402 writes `policyId.assetNameHex`; Mesh concatenates them. */
export function toMeshUnit(asset: string): string {
  return asset.replace(".", "");
}

export function toX402Asset(policy: string, nameHex: string): string {
  return `${policy}.${nameHex}`;
}
