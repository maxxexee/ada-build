import {
  TxBuilder,
  output,
  toMeshUtxo,
  type Asset,
  type BuiltTx,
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
  nextPeriodState,
  settingsDatum,
  spenderDatum,
  subtractAssets,
  type OutRef,
  type PeriodState,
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

/**
 * An unsigned transaction, plus the build that made it. The build is what a later
 * step passes as `after` so it can be built before the chain indexes this one.
 */
export type UnsignedTx = { cbor: string; txHash: string; built: BuiltTx };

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
/** Matches MIN_SEED_LOVELACE in app/drafts.ts. */
const MIN_SEED_ADA = 5_000_000n;
const TOP_UP_LOVELACE = 2_000_000n;
/** Lovelace a swept fee output carries to satisfy min UTxO. */
const FEE_OUTPUT_ADA = 1_500_000n;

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
  after?: BuiltTx,
): Promise<UnsignedTx> {
  const builder = new TxBuilder({ network: chain.network, provider: chain.provider });
  const built = await builder.build(parts, after ? { payer, after } : { payer });
  return { cbor: built.tx, txHash: built.txHash, built };
}

/**
 * The output a build pays to `address`, as a UTxO a later build can spend before
 * the provider has seen it. Used instead of a chain read between create steps.
 */
export function outputOfBuild(built: BuiltTx, address: string): UTxO | null {
  const found = built.outputs.find((entry) => entry.address === address);
  return found ? toMeshUtxo(found) : null;
}

/**
 * Two outputs that hold only ADA, for the settings and wallet seeds.
 *
 * A create needs one pure ADA UTxO per seed. A wallet whose ADA sits in one
 * UTxO, or in UTxOs that carry the payment asset, has none, so the wizard
 * offers this split instead of asking the user to do it in their wallet.
 */
export async function buildSeedSplit(
  chain: Chain,
  address: string,
): Promise<UnsignedTx> {
  return build(
    chain,
    [
      output({ address, value: { lovelace: MIN_SEED_ADA } }),
      output({ address, value: { lovelace: MIN_SEED_ADA } }),
    ],
    address,
  );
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
  after?: BuiltTx,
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
    after,
  );
}

export async function buildPermissions(
  chain: Chain,
  draft: VaultDraft,
  walletUtxo: UTxO,
  after?: BuiltTx,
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
    after,
  );
}

export async function buildFund(
  chain: Chain,
  draft: VaultDraft,
  walletUtxo: UTxO,
  period: PeriodState | null = null,
  after?: BuiltTx,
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
  return build(chain, parts, draft.adminAddress, after);
}

export type SpendResult = UnsignedTx & {
  nonce: string;
  nextState: PeriodState;
  /** Fee moved to the treasury in this transaction, in asset base units. */
  swept: bigint;
};

export async function buildSpend(
  chain: Chain,
  draft: VaultDraft,
  vault: { utxo: UTxO; period: PeriodState | null },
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

  const current = vault.period ?? { period: 0, accSpend: 0, accFee: 0 };
  const { state: nextState, swept } = nextPeriodState(
    current,
    request.amount,
    draft.config.feeBps,
    draft.config.sweepMin,
    period,
  );

  const payout: Asset[] = [
    { unit: "lovelace", quantity: PAYOUT_ADA.toString() },
    { unit: assetUnitOf(draft), quantity: request.amount.toString() },
  ];
  const feePayout: Asset[] =
    swept > 0n
      ? [
          { unit: "lovelace", quantity: FEE_OUTPUT_ADA.toString() },
          { unit: assetUnitOf(draft), quantity: swept.toString() },
        ]
      : [];
  const parts: PartEntry[] = walletSpendParts({
    script: scripts.wallet,
    walletUtxo: vault.utxo,
    settingsUtxo,
    datum: datumWithState(scripts, nextState),
    payoutAddress: request.payTo,
    payoutAmount: payout,
    changeAmount: subtractAssets(vault.utxo.output.amount, [
      ...payout,
      ...feePayout,
    ]),
    signers: [draft.agentKeyHash],
    spenderScripts: [scripts.policy, scripts.allowlist, scripts.feeCap],
    validFrom: lower,
    validUntil,
  });
  if (feePayout.length > 0) {
    parts.push(output({ address: draft.config.feeAddress, value: feePayout }));
  }

  const built = await builder.build(parts, { payer: draft.agentAddress });
  return {
    cbor: built.tx,
    txHash: built.txHash,
    built,
    nonce: `${vault.utxo.input.txHash}#${vault.utxo.input.outputIndex}`,
    nextState,
    swept,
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
