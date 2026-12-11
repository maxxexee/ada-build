import {
  TxBuilder,
  output,
  type Asset,
  type NetworkInput,
  type PartEntry,
  type UTxO,
} from "@meshsdk/core";
import {
  launchParts,
  slotStart,
  walletCloseParts,
  walletDepositParts,
  walletMintParts,
  walletSpendParts,
  walletUpdatePermissionsParts,
} from "@contracts-library/meshjs";

import type { ChainProvider } from "../node.js";
import {
  NETWORK_ID,
  WALLET_TOKEN_NAME,
  datumWithState,
  deriveVault,
  settingsDatum,
  spenderDatum,
  subtractAssets,
  type OutRef,
  type PolicyConfig,
  type VaultScripts,
} from "./protocol.js";

/**
 * Unsigned transaction building for the self-serve flow. Every function here
 * returns CBOR for a browser wallet to sign; nothing is signed or submitted
 * with a server-held key. Mirrors the demo builders in vault.ts, which keep
 * their own signing path for the devnet scripts.
 */

export type Chain = { provider: ChainProvider; network: NetworkInput };

export type UnsignedTx = { cbor: string; txHash: string };

export type VaultDraft = {
  adminAddress: string;
  adminKeyHash: string;
  agentAddress: string;
  agentKeyHash: string;
  seeds: { settings: OutRef; wallet: OutRef };
  config: PolicyConfig;
  /** USDM base units the fund step moves into the vault. */
  depositUsdm: bigint;
};

const PAYOUT_ADA = 2_000_000n;
const AGENT_FEE_ADA = 5_000_000n;
const DEPOSIT_ADA = 30_000_000n;
const TOP_UP_LOVELACE = 2_000_000n;

export function scriptsFor(draft: VaultDraft): VaultScripts {
  return deriveVault({
    adminKeyHash: draft.adminKeyHash,
    agentKeyHash: draft.agentKeyHash,
    agentAddress: draft.agentAddress,
    seeds: draft.seeds,
    config: draft.config,
  });
}

export function assetUnitOf(draft: VaultDraft): string {
  return draft.config.assetPolicy + draft.config.assetName;
}

async function build(
  chain: Chain,
  parts: PartEntry[],
  payer: string,
): Promise<UnsignedTx> {
  const builder = new TxBuilder({ network: chain.network, provider: chain.provider });
  const built = await builder.build(parts, { payer });
  return { cbor: built.tx, txHash: built.txHash };
}

export async function buildSettings(
  chain: Chain,
  draft: VaultDraft,
  seed: UTxO,
) {
  const scripts = scriptsFor(draft);
  return build(
    chain,
    launchParts({
      script: scripts.settings,
      seedUtxo: seed,
      datum: settingsDatum(draft.agentKeyHash),
      applyAuth: { kind: "key", hash: draft.adminKeyHash },
      networkId: NETWORK_ID,
    }),
    draft.adminAddress,
  );
}

export async function buildWalletMint(
  chain: Chain,
  draft: VaultDraft,
  seed: UTxO,
) {
  const scripts = scriptsFor(draft);
  return build(
    chain,
    walletMintParts({
      script: scripts.wallet,
      walletTokenName: WALLET_TOKEN_NAME,
      seedUtxo: seed,
      datum: { spenders: [], depositors: [] },
      admin: { kind: "key", hash: draft.adminKeyHash },
      registerScripts: [],
      networkId: NETWORK_ID,
    }),
    draft.adminAddress,
  );
}

export async function buildPermissions(
  chain: Chain,
  draft: VaultDraft,
  walletUtxo: UTxO,
) {
  const scripts = scriptsFor(draft);
  return build(
    chain,
    walletUpdatePermissionsParts({
      script: scripts.wallet,
      walletUtxo,
      newDatum: spenderDatum(scripts),
      admin: { kind: "key", hash: draft.adminKeyHash },
      registerScripts: [scripts.policy, scripts.allowlist, scripts.feeCap],
      topUpLovelace: TOP_UP_LOVELACE,
    }),
    draft.adminAddress,
  );
}

export async function buildFund(
  chain: Chain,
  draft: VaultDraft,
  walletUtxo: UTxO,
  period: { period: number; accSpend: number } | null = null,
) {
  const scripts = scriptsFor(draft);
  // A deposit must not reset the spend accumulator; the deposit redeemer keeps
  // the spender state, so the datum it writes has to carry the current one.
  const datum = period ? datumWithState(scripts, period) : spenderDatum(scripts);
  const parts: PartEntry[] = [
    walletDepositParts({
      script: scripts.wallet,
      walletUtxo,
      datum,
      deposit: [
        { unit: "lovelace", quantity: DEPOSIT_ADA.toString() },
        { unit: assetUnitOf(draft), quantity: draft.depositUsdm.toString() },
      ],
    }),
    output({
      address: draft.agentAddress,
      value: { lovelace: AGENT_FEE_ADA },
    }),
  ];
  return build(chain, parts, draft.adminAddress);
}

export type SpendResult = UnsignedTx & {
  nonce: string;
  nextState: { period: number; accSpend: number };
};

export async function buildSpend(
  chain: Chain,
  draft: VaultDraft,
  vault: { utxo: UTxO; period: { period: number; accSpend: number } | null },
  settingsUtxo: UTxO,
  request: { payTo: string; amount: bigint },
): Promise<SpendResult> {
  const scripts = scriptsFor(draft);
  const builder = new TxBuilder({ network: chain.network, provider: chain.provider });
  const lower = slotStart(builder, Date.now());
  const interval = draft.config.intervalMs;
  const period = (Math.floor(lower / interval) + 1) * interval;
  const validUntil = Math.min(period - 1, lower + 120_000);
  if (validUntil <= lower) throw new Error("Too close to the period boundary");

  const current = vault.period ?? { period: 0, accSpend: 0 };
  const nextState = {
    period,
    accSpend:
      current.period === period
        ? current.accSpend + Number(request.amount)
        : Number(request.amount),
  };

  const payout: Asset[] = [
    { unit: "lovelace", quantity: PAYOUT_ADA.toString() },
    { unit: assetUnitOf(draft), quantity: request.amount.toString() },
  ];
  const parts = walletSpendParts({
    script: scripts.wallet,
    walletUtxo: vault.utxo,
    settingsUtxo,
    datum: datumWithState(scripts, nextState),
    payoutAddress: request.payTo,
    payoutAmount: payout,
    changeAmount: subtractAssets(vault.utxo.output.amount, payout),
    signers: [draft.agentKeyHash],
    spenderScripts: [scripts.policy, scripts.allowlist, scripts.feeCap],
    validFrom: lower,
    validUntil,
  });

  const built = await builder.build(parts, { payer: draft.agentAddress });
  return {
    cbor: built.tx,
    txHash: built.txHash,
    nonce: `${vault.utxo.input.txHash}#${vault.utxo.input.outputIndex}`,
    nextState,
  };
}

export async function buildClose(
  chain: Chain,
  draft: VaultDraft,
  walletUtxo: UTxO,
) {
  const scripts = scriptsFor(draft);
  return build(
    chain,
    walletCloseParts({
      script: scripts.wallet,
      walletTokenName: WALLET_TOKEN_NAME,
      walletUtxo,
      admin: { kind: "key", hash: draft.adminKeyHash },
      deregisterScripts: [scripts.policy, scripts.allowlist, scripts.feeCap],
    }),
    draft.adminAddress,
  );
}
