import assert from "node:assert/strict";

import { MeshWallet, resolvePaymentKeyHash, type UTxO } from "@meshsdk/core";

import {
  buildCreatePlan,
  buildSeedSplit,
  scriptsFor,
  type Chain,
  type VaultDraft,
} from "./build.js";
import {
  lovelaceQuantity,
  readSettingsUtxo,
  readVaultChain,
  waitForVaultTx,
} from "./read.js";
import { createChainContext, mintTestAsset, topUp, type ChainContext } from "./vault.js";

/**
 * The create as it ships: one request, two signed transactions. The first
 * launches the settings script; the second mints the vault NFT with its three
 * spenders already installed and the deposit in the same UTxO. Run with
 * `npm run e2e:create` against a devnet.
 */

const DAY_MS = 86_400_000;
const PER_PAYMENT_MAX = 2_000_000n;
const PERIOD_MAX = 10_000_000n;
const DEPOSIT_USDM = 20_000_000n;
const MIN_SEED_ADA = 5_000_000n;

function outref(utxo: UTxO) {
  return { txHash: utxo.input.txHash, outputIndex: utxo.input.outputIndex };
}

function keyOf(utxo: UTxO): string {
  return `${utxo.input.txHash}#${utxo.input.outputIndex}`;
}

async function waitFor(check: () => Promise<boolean>, timeoutMs = 90_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  throw new Error("timed out waiting for the indexer");
}

async function signAndSubmit(
  chain: Chain,
  wallet: MeshWallet,
  cbor: string,
  label: string,
): Promise<string> {
  const signed = await wallet.signTx(cbor, true);
  const txHash = await chain.provider.submitTx(signed);
  console.log(`[${label}] ${txHash}`);
  return txHash;
}

async function pureSeeds(provider: ChainContext["provider"], address: string): Promise<UTxO[]> {
  const utxos = await provider.fetchAddressUTxOs(address);
  return utxos
    .filter(
      (utxo) =>
        utxo.output.amount.every((asset) => asset.unit === "lovelace") &&
        lovelaceQuantity(utxo) >= MIN_SEED_ADA &&
        lovelaceQuantity(utxo) <= 20_000_000n,
    )
    .sort((a, b) => (lovelaceQuantity(a) < lovelaceQuantity(b) ? -1 : 1));
}

async function main(): Promise<void> {
  const ctx = await createChainContext();
  await topUp(ctx);
  const chain: Chain = { provider: ctx.provider, network: ctx.network };
  const asset = await mintTestAsset(ctx, "5553444d", 100_000_000n);
  const assetUnit = asset.policy + asset.nameHex;
  await waitFor(async () => {
    const utxos = await ctx.provider.fetchAddressUTxOs(ctx.address);
    return utxos.some((utxo) =>
      utxo.output.amount.some((entry) => entry.unit === assetUnit),
    );
  });
  // The devnet indexer can still list the input the mint spent for a moment.
  await new Promise((resolve) => setTimeout(resolve, 5_000));

  // Three clean ADA UTxOs: two seeds and the collateral. A real wallet gets
  // this from the wizard's split when it has none.
  const split = await buildSeedSplit(chain, ctx.address);
  await signAndSubmit(chain, ctx.wallet, split.cbor, "split");
  await waitFor(async () => (await pureSeeds(ctx.provider, ctx.address)).length >= 3);

  const seeds = await pureSeeds(ctx.provider, ctx.address);
  assert.ok(seeds.length >= 3, "the split must leave three clean UTxOs");
  const settingsSeed = seeds[0]!;
  const walletSeed = seeds[1]!;
  const collateralUtxo = seeds[2]!;

  const words = MeshWallet.brew();
  if (!Array.isArray(words)) throw new Error("Could not brew a mnemonic");
  const agent = new MeshWallet({ networkId: 0, key: { type: "mnemonic", words } });
  await agent.init();
  const agentAddress = await agent.getChangeAddress();

  const draft: VaultDraft = {
    adminAddress: ctx.address,
    adminKeyHash: ctx.keyHash,
    agentAddress,
    agentKeyHash: resolvePaymentKeyHash(agentAddress),
    seeds: { settings: outref(settingsSeed), wallet: outref(walletSeed) },
    config: {
      assetPolicy: asset.policy,
      assetName: asset.nameHex,
      perPaymentMax: PER_PAYMENT_MAX,
      periodMax: PERIOD_MAX,
      intervalMs: DAY_MS,
      allowlist: [ctx.address],
      feeCapLovelace: 10_000_000,
      feeBps: 25,
      sweepMin: 2_000_000n,
      feeAddress: ctx.address,
    },
    depositUsdm: DEPOSIT_USDM,
  };

  const plan = await buildCreatePlan(
    chain,
    draft,
    { settings: settingsSeed, wallet: walletSeed },
    collateralUtxo,
  );
  const scripts = scriptsFor(draft);
  console.log(
    `[plan] ${plan.txs.length} transactions, ` +
      plan.txs.map((tx) => `${Math.round(tx.cbor.length / 2)} bytes`).join(", "),
  );

  const [settingsTx, vaultTx] = plan.txs;
  assert.ok(settingsTx && vaultTx, "the plan must hold two transactions");
  assert.ok(
    settingsTx.cbor.length / 2 < 16_384 && vaultTx.cbor.length / 2 < 16_384,
    "each transaction must fit the node limit",
  );

  const settingsHash = await signAndSubmit(chain, ctx.wallet, settingsTx.cbor, "settings");
  await waitFor(async () =>
    Boolean(
      await readSettingsUtxo(ctx.provider, scripts.settingsAddress, scripts.settingsUnit),
    ),
  );

  const vaultHash = await signAndSubmit(chain, ctx.wallet, vaultTx.cbor, "vault+fund");
  assert.equal(
    await waitForVaultTx(ctx.provider, scripts.address, scripts.nftUnit, vaultHash),
    true,
    "the vault NFT did not appear",
  );

  const state = await readVaultChain(ctx.provider, scripts.address, assetUnit);
  assert.ok(state, "the vault is not readable");
  assert.equal(state.asset, DEPOSIT_USDM, "the deposit is not in the vault");
  assert.equal(state.spenders.length, 3, "the vault must hold three spenders");
  assert.deepEqual(
    state.period,
    { period: 0, accSpend: 0, accFee: 0 },
    "the period must start at zero",
  );
  assert.ok(state.lovelace >= 30_000_000n, "the vault must hold its ADA deposit");

  const agentFunds = await ctx.provider.fetchAddressUTxOs(agentAddress);
  assert.ok(
    agentFunds.some((utxo) => lovelaceQuantity(utxo) >= 5_000_000n),
    "the agent must receive its fee ADA",
  );

  console.log(
    `[vault] ${scripts.address} funded with ${DEPOSIT_USDM} and three spenders after two signatures`,
  );
  console.log(`[settings tx] ${settingsHash}`);
  console.log(`[vault tx] ${vaultHash}`);
  console.log("\ntwo-transaction create verified");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
