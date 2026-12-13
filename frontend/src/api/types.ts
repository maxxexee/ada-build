/** Shapes from spec/api.md. The dashboard has no other source of truth. */

export type Network = "devnet" | "preprod" | "preview" | "mainnet";

export type Health = {
  ok: boolean;
  network: Network;
  provider: "blockfrost" | "devnet" | "blockfrost-compatible";
  asset: { policy: string; name: string; unit: string };
  vaultCount: number;
  fee: { bps: number; feeAddress: string | null; sweepMinUsdm: string };
};

export type VaultSummary = {
  address: string;
  createdAt: string;
  adminAddress: string;
};

export type AllowlistEntry = { name: string; address: string };

export type VaultPolicy = {
  perPaymentUsdm: string;
  dailyUsdm: string;
  windowHours: number;
  allowlist: AllowlistEntry[];
  settlementFee: { bps: number; feeAddress: string; sweepMinUsdm: string } | null;
};

export type SpendWindow = {
  windowStart: string;
  windowEnd: string;
  spentUsdm: string;
  remainingUsdm: string;
  accruedFeeUsdm: string | null;
  sweepAtUsdm: string | null;
};

export type VaultView = {
  address: string;
  network: Network;
  status: "active" | "frozen";
  nftUnit: string;
  explorerUrl: string | null;
  admin: { keyHash: string } | null;
  agent: { keyHash: string } | null;
  policy: VaultPolicy | null;
  balance: { usdm: string; ada: string };
  spend: SpendWindow | null;
  capabilities: { spend: boolean; revoke: boolean; configure: boolean };
};

export type PaymentRow = {
  id: string;
  createdAt: string;
  direction: "out" | "in";
  merchantName: string | null;
  counterparty: string;
  amountUsdm: string;
  status: "settled";
  reason: string | null;
  txHash: string;
  explorerUrl: string | null;
};

export type TxEnvelope = {
  cbor: string;
  hash: string;
  purpose?: string;
  summary?: string;
};

export type CreateStepResult = {
  draft: string;
  /** Null when the step is already on chain and needs no signature. */
  tx: TxEnvelope | null;
  completed?: boolean;
  address?: string;
};

export type CreateStepName = "create" | "settings" | "wallet" | "permissions" | "fund";

/** The create endpoint answers with every transaction the vault needs. */
export type CreatePlanResult = {
  draft: string;
  txs: TxEnvelope[];
  address: string;
  completed?: boolean;
};

export type DraftInput = {
  adminAddress: string;
  agentAddress: string;
  config: {
    perPaymentUsdm: string;
    dailyUsdm: string;
    windowHours: number;
    allowlist: { address: string; name: string }[];
  };
  depositUsdm: string;
};

/** The `accepts[0]` object of an x402 challenge. */
export type PaymentRequirement = {
  scheme: string;
  network: string;
  amount: string;
  asset: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra: unknown;
};

export type PaymentRequired = {
  x402Version: number;
  error: string;
  resource: { url: string; description: string; mimeType: string };
  accepts: PaymentRequirement[];
};

export type SpendBuild = {
  tx: { cbor: string; hash: string };
  nonce: string;
  payment: { amountUsdm: string; asset: string; payTo: string };
  policy: { perPaymentUsdm: string; remainingTodayUsdm: string };
  fee: { bps: number; chargedUsdm: string; sweptUsdm: string };
};

export type SettlementReceipt = {
  success: boolean;
  network: string;
  transaction: string;
};
