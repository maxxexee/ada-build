import {
  applyParamsToScript,
  resolveScriptHash,
  type Asset,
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
  spendingPeriodStateToData,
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
};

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
  // The recipient allowlist checks every output the wallet does not own, which
  // includes the fee payer's change. The agent pays fees, so its address has to
  // be allowed or every spend fails script evaluation.
  const allowed = [...new Set([...config.allowlist, agentAddress])];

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
  state: { period: number; accSpend: number },
): WalletDatum {
  const datum = spenderDatum(scripts);
  return {
    ...datum,
    spenders: datum.spenders.map((spender) =>
      spender.scriptHash === scripts.policyHash
        ? { ...spender, data: spendingPeriodStateToData(state) }
        : spender,
    ),
  };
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
        data: spendingPeriodStateToData({ period: 0, accSpend: 0 }),
      },
      { scriptHash: scripts.allowHash, data: 0 },
      { scriptHash: scripts.feeHash, data: 0 },
    ],
    depositors: [],
  };
}
