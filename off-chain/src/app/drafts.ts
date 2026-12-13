import { deserializeAddress } from "@meshsdk/core";

import type { OutRef } from "../glasswing/protocol.js";
import type { VaultDraft } from "../glasswing/build.js";
import type { AppEnv } from "./env.js";
import { HttpError } from "./http.js";

/**
 * A creation draft is the whole wizard state: two seeds picked from the admin
 * wallet, the policy the user chose, and the two addresses. It holds no secrets,
 * so the client round-trips it and the server re-derives every script from it.
 */

const DRAFT_VERSION = 1;
const DECIMALS = 1_000_000n;
const MIN_SEED_LOVELACE = 5_000_000n;
/** Deposit, agent fee, fees and the three 5 ADA outputs the split makes. */
const MIN_ADMIN_LOVELACE = 60_000_000n;
const MIN_WINDOW_HOURS = 1;
const MAX_WINDOW_HOURS = 720;
const MAX_ALLOWLIST = 20;
const MAX_NAME_LENGTH = 60;
const FEE_CAP_LOVELACE = 10_000_000;

export type AllowlistEntry = { address: string; name: string | null };

export type DraftConfig = {
  perPaymentPower: string;
  dailyPower: string;
  intervalMs: number;
  allowlist: string[];
  allowlistNames: AllowlistEntry[];
};

export type DraftJson = {
  v: number;
  adminAddress: string;
  adminKeyHash: string;
  agentAddress: string;
  agentKeyHash: string;
  assetPolicy: string;
  assetName: string;
  perPaymentMax: string;
  periodMax: string;
  intervalMs: number;
  feeCapLovelace: number;
  allowlist: string[];
  allowlistNames: AllowlistEntry[];
  depositUsdm: string;
  seeds: { settings: OutRef; wallet: OutRef };
  /** Added with the settlement fee; drafts created before it lack these. */
  feeBps: number;
  sweepMin: string;
  feeAddress: string;
};

export function parseUsdm(value: unknown, field: string): bigint {
  if (typeof value !== "string" || !/^\d+(\.\d{1,6})?$/.test(value)) {
    throw new HttpError(
      400,
      "invalid_request",
      `${field} must be a decimal amount with up to 6 places`,
    );
  }
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * DECIMALS + BigInt(fraction.padEnd(6, "0"));
}

export function formatUsdm(base: bigint): string {
  return (Number(base) / Number(DECIMALS)).toFixed(6);
}

/** A vault admin is a user-held wallet; only test networks are supported. */
export function paymentKeyHash(address: unknown, field: string): string {
  if (typeof address !== "string" || !address.startsWith("addr_test1")) {
    throw new HttpError(400, "invalid_request", `${field} must be a testnet address`);
  }
  try {
    const { pubKeyHash } = deserializeAddress(address);
    if (!pubKeyHash) throw new Error("not a payment address");
    return pubKeyHash;
  } catch {
    throw new HttpError(400, "invalid_request", `${field} is not a valid payment address`);
  }
}

function parseConfig(raw: unknown): DraftConfig {
  if (raw === null || typeof raw !== "object") {
    throw new HttpError(400, "invalid_request", "config is required");
  }
  const config = raw as Record<string, unknown>;
  const perPaymentMax = parseUsdm(config.perPaymentUsdm, "perPaymentUsdm");
  const periodMax = parseUsdm(config.dailyUsdm, "dailyUsdm");
  if (perPaymentMax <= 0n) {
    throw new HttpError(400, "invalid_request", "perPaymentUsdm must be positive");
  }
  if (perPaymentMax > periodMax) {
    throw new HttpError(
      400,
      "invalid_request",
      "perPaymentUsdm must not exceed dailyUsdm",
    );
  }
  const windowHours = config.windowHours;
  if (
    typeof windowHours !== "number" ||
    !Number.isInteger(windowHours) ||
    windowHours < MIN_WINDOW_HOURS ||
    windowHours > MAX_WINDOW_HOURS
  ) {
    throw new HttpError(
      400,
      "invalid_request",
      `windowHours must be an integer from ${MIN_WINDOW_HOURS} to ${MAX_WINDOW_HOURS}`,
    );
  }

  const rawAllowlist = config.allowlist;
  if (!Array.isArray(rawAllowlist) || rawAllowlist.length === 0) {
    throw new HttpError(400, "invalid_request", "allowlist must contain at least one address");
  }
  if (rawAllowlist.length > MAX_ALLOWLIST) {
    throw new HttpError(400, "invalid_request", `allowlist is limited to ${MAX_ALLOWLIST}`);
  }
  const entries: AllowlistEntry[] = rawAllowlist.map((item, index) => {
    const entry = (item ?? {}) as Record<string, unknown>;
    paymentKeyHash(entry.address, `allowlist[${index}].address`);
    const name =
      typeof entry.name === "string" && entry.name.trim() !== ""
        ? entry.name.trim().slice(0, MAX_NAME_LENGTH)
        : null;
    return { address: entry.address as string, name };
  });
  const duplicate = entries.find(
    (entry, index) =>
      entries.findIndex((other) => other.address === entry.address) !== index,
  );
  if (duplicate) {
    throw new HttpError(400, "invalid_request", "allowlist contains a duplicate address");
  }

  return {
    perPaymentPower: perPaymentMax.toString(),
    dailyPower: periodMax.toString(),
    intervalMs: windowHours * 3_600_000,
    allowlist: entries.map((entry) => entry.address),
    allowlistNames: entries,
  };
}

type UtxoLike = {
  input: { txHash: string; outputIndex: number };
  output: { amount: { unit: string; quantity: string }[] };
};

function lovelaceOf(utxo: UtxoLike): bigint {
  const entry = utxo.output.amount.find((asset) => asset.unit === "lovelace");
  return BigInt(entry?.quantity ?? "0");
}

function outrefOf(utxo: UtxoLike): OutRef {
  return { txHash: utxo.input.txHash, outputIndex: utxo.input.outputIndex };
}

export function pickSeeds(utxos: UtxoLike[]): { settings: OutRef; wallet: OutRef } {
  const total = utxos.reduce((sum, utxo) => sum + lovelaceOf(utxo), 0n);
  if (total < MIN_ADMIN_LOVELACE) {
    throw new HttpError(
      400,
      "invalid_request",
      "admin wallet needs at least 60 ADA for the deposit, the agent fee and the create",
    );
  }
  const pure = utxos
    .filter(
      (utxo) =>
        utxo.output.amount.every((asset) => asset.unit === "lovelace") &&
        lovelaceOf(utxo) >= MIN_SEED_LOVELACE,
    )
    .sort((a, b) => (lovelaceOf(a) < lovelaceOf(b) ? -1 : 1));
  if (pure.length < 2) {
    throw new HttpError(
      400,
      "insufficient_seeds",
      `This wallet has ${pure.length} ADA-only UTxO${pure.length === 1 ? "" : "s"} of at least 5 ADA. A vault needs two, one per script seed.`,
    );
  }
  return { settings: outrefOf(pure[0]), wallet: outrefOf(pure[1]) };
}

export function buildDraft(
  input: Record<string, unknown>,
  env: AppEnv,
  utxos: UtxoLike[],
): DraftJson {
  const adminAddress = input.adminAddress as string;
  const agentAddress = input.agentAddress as string;
  const adminKeyHash = paymentKeyHash(adminAddress, "adminAddress");
  const agentKeyHash = paymentKeyHash(agentAddress, "agentAddress");
  if (adminKeyHash === agentKeyHash) {
    throw new HttpError(400, "invalid_request", "agentAddress must differ from adminAddress");
  }
  const config = parseConfig(input.config);
  const depositUsdm =
    input.depositUsdm === undefined
      ? 20n * DECIMALS
      : parseUsdm(input.depositUsdm, "depositUsdm");
  if (depositUsdm <= 0n) {
    throw new HttpError(400, "invalid_request", "depositUsdm must be positive");
  }

  return {
    v: DRAFT_VERSION,
    adminAddress,
    adminKeyHash,
    agentAddress,
    agentKeyHash,
    assetPolicy: env.asset.policy,
    assetName: env.asset.nameHex,
    perPaymentMax: config.perPaymentPower,
    periodMax: config.dailyPower,
    intervalMs: config.intervalMs,
    feeCapLovelace: FEE_CAP_LOVELACE,
    allowlist: config.allowlist,
    allowlistNames: config.allowlistNames,
    depositUsdm: depositUsdm.toString(),
    seeds: pickSeeds(utxos),
    feeBps: env.fee.bps,
    feeAddress: env.fee.address ?? adminAddress,
    sweepMin: env.fee.sweepMin.toString(),
  };
}

export function encodeDraft(draft: DraftJson): string {
  return Buffer.from(JSON.stringify(draft), "utf8").toString("base64url");
}

export function decodeDraft(value: unknown): DraftJson {
  if (typeof value !== "string" || value.length === 0) {
    throw new HttpError(400, "invalid_request", "draft is required");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
  } catch {
    throw new HttpError(400, "invalid_request", "draft is not valid base64 JSON");
  }
  const draft = parsed as DraftJson;
  if (draft?.v !== DRAFT_VERSION) {
    throw new HttpError(400, "invalid_request", "draft version is not supported");
  }
  return draft;
}

/** Rebuild the typed draft the transaction builders take, re-deriving the keys. */
export function toVaultDraft(draft: DraftJson, env: AppEnv): VaultDraft {
  const adminKeyHash = paymentKeyHash(draft.adminAddress, "adminAddress");
  const agentKeyHash = paymentKeyHash(draft.agentAddress, "agentAddress");
  if (adminKeyHash !== draft.adminKeyHash || agentKeyHash !== draft.agentKeyHash) {
    throw new HttpError(400, "invalid_request", "draft keys do not match its addresses");
  }
  if (draft.assetPolicy !== env.asset.policy || draft.assetName !== env.asset.nameHex) {
    throw new HttpError(
      409,
      "asset_mismatch",
      "this draft was made for a different asset than this instance serves",
    );
  }
  const perPaymentMax = BigInt(draft.perPaymentMax);
  const periodMax = BigInt(draft.periodMax);
  if (perPaymentMax <= 0n || periodMax <= 0n || perPaymentMax > periodMax) {
    throw new HttpError(400, "invalid_request", "draft caps are inconsistent");
  }
  if (
    typeof draft.feeBps !== "number" ||
    typeof draft.feeAddress !== "string" ||
    typeof draft.sweepMin !== "string"
  ) {
    throw new HttpError(
      409,
      "vault_predates_fee",
      "This vault was created before the settlement fee and cannot be operated by this build",
    );
  }
  // The client holds the draft, so the fee terms must be the ones this instance
  // set. Without this, a caller can zero the fee before the create steps and the
  // vault is built with a rate the operator never chose. Caps and the window are
  // the user's choice; the fee is not.
  const feeAddress = env.fee.address ?? draft.adminAddress;
  if (
    draft.feeBps !== env.fee.bps ||
    draft.feeAddress !== feeAddress ||
    draft.sweepMin !== env.fee.sweepMin.toString()
  ) {
    throw new HttpError(
      409,
      "fee_terms_mismatch",
      "This draft was created with different fee terms than this instance charges",
    );
  }
  // The policy counts every output to the fee address as fee, so a merchant with
  // that address cannot be paid while a fee is due. Refuse the draft instead of
  // building a vault whose only merchant can never be paid.
  if (env.fee.bps > 0 && draft.allowlist.includes(feeAddress)) {
    throw new HttpError(
      409,
      "fee_address_allowlisted",
      "A merchant may not be the fee address while a fee is charged",
    );
  }
  return {
    adminAddress: draft.adminAddress,
    adminKeyHash,
    agentAddress: draft.agentAddress,
    agentKeyHash,
    seeds: draft.seeds,
    depositUsdm: BigInt(draft.depositUsdm),
    config: {
      assetPolicy: draft.assetPolicy,
      assetName: draft.assetName,
      perPaymentMax,
      periodMax,
      intervalMs: draft.intervalMs,
      allowlist: draft.allowlist,
      feeCapLovelace: draft.feeCapLovelace,
      feeBps: draft.feeBps,
      sweepMin: BigInt(draft.sweepMin),
      feeAddress: draft.feeAddress,
    },
  };
}
