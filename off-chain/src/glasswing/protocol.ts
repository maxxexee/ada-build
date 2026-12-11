import {
  applyParamsToScript,
  deserializeAddress,
  mConStr0,
  resolveScriptHash,
  type Asset,
  type Data,
  type PlutusScript,
} from "@meshsdk/core";
import {
  SETTINGS_TOKEN_NAME,
  feeCapScript,
  fullRecipientAllowListScript,
  settingsScript,
  settingsScriptAddress,
  smartWalletScript,
  smartWalletScriptAddress,
  walletConfigToData,
  type SettingsDatum,
  type WalletDatum,
} from "@contracts-library/meshjs";

import { bundledBlueprint, findValidator } from "../contract.js";

/**
 * Vault derivation, shared by the demo runtime and the self-serve API. Nothing
 * here touches the chain: given a seed outref and two key hashes it produces
 * every script, address and unit the four creation steps need. The policy
 * parameters are compiled into the script, which is why the caps cannot be read
 * back from a foreign vault later.
 */

export const WALLET_TOKEN_NAME = "474c41535357494e47"; // hex "GLASSWING"
export const NETWORK_ID = 0;

/** Both seeds are outrefs: `{ txHash, outputIndex }` from a wallet UTxO. */
export type OutRef = { txHash: string; outputIndex: number };

export type PolicyConfig = {
  assetPolicy: string;
  assetName: string;
  perPaymentMax: bigint;
  periodMax: bigint;
  intervalMs: number;
  allowlist: string[];
  feeCapLovelace: number;
  /** Settlement fee in basis points of the merchant payment, 0 to 10_000. */
  feeBps: number;
  /** Accrued fee, in asset base units, that triggers a sweep to `feeAddress`. */
  sweepMin: bigint;
  /** Collects swept fees. Always added to the recipient allowlist. */
  feeAddress: string;
};

/** The policy spender's datum: a spending window plus the un-swept fee. */
export type PeriodState = { period: number; accSpend: number; accFee: number };

export const BPS_DENOMINATOR = 10_000n;

/** Base units owed on a payment, rounded up so a nonzero rate never charges 0. */
export function feeDue(payment: bigint, feeBps: number): bigint {
  if (payment <= 0n || feeBps === 0) return 0n;
  const numerator = payment * BigInt(feeBps);
  return (numerator + BPS_DENOMINATOR - 1n) / BPS_DENOMINATOR;
}

/**
 * The datum transition the validator enforces: accrual until the threshold is
 * reached, then a full sweep in the same transaction that pays the merchant.
 */
export function nextPeriodState(
  current: PeriodState,
  payment: bigint,
  feeBps: number,
  sweepMin: bigint,
  period: number,
): { state: PeriodState; swept: bigint } {
  const accrued = BigInt(current.accFee) + feeDue(payment, feeBps);
  const swept = accrued >= sweepMin ? accrued : 0n;
  return {
    state: {
      period,
      accSpend:
        current.period === period
          ? current.accSpend + Number(payment)
          : Number(payment),
      accFee: Number(accrued - swept),
    },
    swept,
  };
}

export function periodStateData(state: PeriodState): Data {
  return mConStr0([state.period, state.accSpend, state.accFee]);
}

export type VaultScripts = {
  settings: PlutusScript;
  settingsAddress: string;
  settingsUnit: string;
  settingsPolicy: string;
  wallet: PlutusScript;
  walletHash: string;
  address: string;
  nftUnit: string;
  policy: PlutusScript;
  policyHash: string;
  allowlist: PlutusScript;
  allowHash: string;
  feeCap: PlutusScript;
  feeHash: string;
  config: PolicyConfig;
};

export function glasswingScript(
  walletHash: string,
  config: PolicyConfig,
): PlutusScript {
  if (bundledBlueprint === null) {
    throw new Error("No blueprint bundled. Run the on-chain build first.");
  }
  const code = findValidator(bundledBlueprint, "glasswing_policy.withdraw");
  const params: object[] = [
    { constructor: 1, fields: [{ bytes: walletHash }] },
    { bytes: WALLET_TOKEN_NAME },
    { bytes: config.assetPolicy },
    { bytes: config.assetName },
    { int: Number(config.perPaymentMax) },
    { int: Number(config.periodMax) },
    { int: config.intervalMs },
    { int: config.feeBps },
    { int: Number(config.sweepMin) },
    feeCredentialData(config.feeAddress),
  ];
  return {
    code: applyParamsToScript(code, params, "JSON"),
    version: "V3",
  };
}

export function deriveVault(params: {
  adminKeyHash: string;
  agentKeyHash: string;
  agentAddress: string;
  seeds: { settings: OutRef; wallet: OutRef };
  config: PolicyConfig;
}): VaultScripts {
  const { adminKeyHash, agentKeyHash, agentAddress, seeds, config } = params;
  // The recipient allowlist checks every output the wallet does not own. That
  // covers the agent's change and the settlement sweep, so both addresses have
  // to be allowed or those transactions fail script evaluation.
  const allowed = [
    ...new Set([...config.allowlist, agentAddress, config.feeAddress]),
  ];

  const settings = settingsScript({
    seedUtxo: seeds.settings,
    proposeAuth: { kind: "key", hash: adminKeyHash },
    applyAuth: { kind: "key", hash: adminKeyHash },
    applyDelay: 60_000,
    settingsTokenName: SETTINGS_TOKEN_NAME,
  });
  const settingsAddress = settingsScriptAddress(settings, NETWORK_ID);
  const settingsPolicy = resolveScriptHash(settings.code, settings.version);

  const wallet = smartWalletScript({
    seedUtxo: seeds.wallet,
    settingsPolicy,
    settingsTokenName: SETTINGS_TOKEN_NAME,
    walletTokenName: WALLET_TOKEN_NAME,
    admin: { kind: "key", hash: adminKeyHash },
  });
  const address = smartWalletScriptAddress(wallet, NETWORK_ID);
  const walletHash = resolveScriptHash(wallet.code, wallet.version);
  const nftUnit = walletHash + WALLET_TOKEN_NAME;

  const policy = glasswingScript(walletHash, config);
  const policyHash = resolveScriptHash(policy.code, policy.version);
  const allowlist = fullRecipientAllowListScript({
    wallet: { kind: "script", hash: walletHash },
    walletTokenName: WALLET_TOKEN_NAME,
    allowed,
  });
  const feeCap = feeCapScript({
    wallet: { kind: "script", hash: walletHash },
    walletTokenName: WALLET_TOKEN_NAME,
    maxFee: config.feeCapLovelace,
  });

  return {
    settings,
    settingsAddress,
    settingsUnit: settingsPolicy + SETTINGS_TOKEN_NAME,
    settingsPolicy,
    wallet,
    walletHash,
    address,
    nftUnit,
    policy,
    policyHash,
    allowlist,
    allowHash: resolveScriptHash(allowlist.code, allowlist.version),
    feeCap,
    feeHash: resolveScriptHash(feeCap.code, feeCap.version),
    config,
  };
}

export function settingsDatum(agentKeyHash: string): SettingsDatum {
  return {
    current: walletConfigToData({ members: [agentKeyHash], threshold: 1 }),
    next: null,
    nextApply: null,
  };
}

export function datumWithState(
  scripts: VaultScripts,
  state: PeriodState,
): WalletDatum {
  const datum = spenderDatum(scripts);
  return {
    ...datum,
    spenders: datum.spenders.map((spender) =>
      spender.scriptHash === scripts.policyHash
        ? { ...spender, data: periodStateData(state) }
        : spender,
    ),
  };
}

/** Plutus `Credential`: constructor 0 for a key hash, 1 for a script hash. */
function feeCredentialData(address: string): object {
  const { pubKeyHash, scriptHash } = deserializeAddress(address);
  if (pubKeyHash) return { constructor: 0, fields: [{ bytes: pubKeyHash }] };
  if (scriptHash) return { constructor: 1, fields: [{ bytes: scriptHash }] };
  throw new Error(`Fee address has no credential: ${address}`);
}

/** Remove a payout from a vault's assets, keeping min ADA for the change. */
export function subtractAssets(
  assets: Asset[],
  payout: Asset[],
  minChangeLovelace = 1_500_000n,
): Asset[] {
  const remaining = new Map(assets.map((asset) => [asset.unit, BigInt(asset.quantity)]));
  for (const asset of payout) {
    const current = remaining.get(asset.unit) ?? 0n;
    const next = current - BigInt(asset.quantity);
    if (next < 0n) throw new Error(`Vault lacks ${asset.unit}`);
    remaining.set(asset.unit, next);
  }
  const lovelace = BigInt(remaining.get("lovelace") ?? 0n);
  if (lovelace < minChangeLovelace) {
    throw new Error("Vault change would fall below min ADA");
  }
  return [...remaining.entries()]
    .filter(([, quantity]) => quantity > 0n)
    .map(([unit, quantity]) => ({ unit, quantity: quantity.toString() }));
}

export function spenderDatum(scripts: VaultScripts): WalletDatum {
  return {
    spenders: [
      {
        scriptHash: scripts.policyHash,
        data: periodStateData({ period: 0, accSpend: 0, accFee: 0 }),
      },
      { scriptHash: scripts.allowHash, data: 0 },
      { scriptHash: scripts.feeHash, data: 0 },
    ],
    depositors: [],
  };
}
