import assert from "node:assert/strict";

import {
  MeshWallet,
  resolvePaymentKeyHash,
  type UTxO,
} from "@meshsdk/core";

import {
  buildClose,
  buildFund,
  buildPermissions,
  buildSettings,
  buildSpend,
  buildWalletMint,
  scriptsFor,
  type Chain,
  type VaultDraft,
} from "./build.js";
import {
  lovelaceQuantity,
  readSettingsUtxo,
  readVaultChain,
  waitForVaultTx,
  type VaultChainState,
} from "./read.js";
import type { VaultScripts } from "./protocol.js";
import { createChainContext, mintTestAsset, topUp, type ChainContext } from "./vault.js";

/**
 * Proof of the self-serve mechanism against a local devnet, without HTTP: build
 * every transaction unsigned, sign it with a separate wallet (the browser in
 * the real flow), submit, and check the chain. Run with `npm run bridge:devnet`.
 */

const DAY_MS = 86_400_000;
const PER_PAYMENT_MAX = 2_000_000n;
const PERIOD_MAX = 10_000_000n;
const DEPOSIT_USDM = 20_000_000n;

function outref(utxo: UTxO) {
  return { txHash: utxo.input.txHash, outputIndex: utxo.input.outputIndex };
}

function keyOf(utxo: UTxO): string {
  return `${utxo.input.txHash}#${utxo.input.outputIndex}`;
}

async function freshAdaSeed(
  provider: Chain["provider"],
  address: string,
  exclude: Set<string>,
): Promise<UTxO> {
  const utxos = await provider.fetchAddressUTxOs(address);
  const seed = utxos
    .filter(
      (utxo) =>
        !exclude.has(keyOf(utxo)) &&
        utxo.output.amount.every((asset) => asset.unit === "lovelace") &&
        lovelaceQuantity(utxo) >= 5_000_000n,
    )
    .sort((a, b) => (lovelaceQuantity(a) < lovelaceQuantity(b) ? -1 : 1))[0];
  if (!seed) throw new Error("No fresh pure ADA UTxO for a seed");
  return seed;
}

async function waitFor(check: () => Promise<boolean>, timeoutMs = 60_000): Promise<void> {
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

async function newWallet(): Promise<MeshWallet> {
  const words = MeshWallet.brew();
  if (!Array.isArray(words)) throw new Error("Could not brew a mnemonic");
  const wallet = new MeshWallet({ networkId: 0, key: { type: "mnemonic", words } });
  await wallet.init();
  return wallet;
}

type Deployment = {
  draft: VaultDraft;
  scripts: VaultScripts;
  state: VaultChainState;
  settingsUtxo: UTxO;
};

async function expectConfirmed(
  ctx: ChainContext,
  address: string,
  unit: string,
  hash: string,
  message: string,
): Promise<void> {
  assert.equal(await waitForVaultTx(ctx.provider, address, unit, hash), true, message);
}

/** The four creation steps, each confirmed before the next is built. */
async function deployVault(
  ctx: ChainContext,
  chain: Chain,
  seedDraft: VaultDraft,
  assetUnit: string,
): Promise<Deployment> {
  const spentSeeds = new Set<string>();
  const settingsSeed = await freshAdaSeed(ctx.provider, ctx.address, spentSeeds);
  spentSeeds.add(keyOf(settingsSeed));

  const settingsScripts = scriptsFor({
    ...seedDraft,
    seeds: { ...seedDraft.seeds, settings: outref(settingsSeed) },
  });
  const settingsTx = await buildSettings(chain, seedDraft, settingsSeed);
  const settingsHash = await signAndSubmit(chain, ctx.wallet, settingsTx.cbor, "settings");
  await expectConfirmed(
    ctx,
    settingsScripts.settingsAddress,
    settingsScripts.settingsUnit,
    settingsHash,
    "settings UTxO did not appear",
  );

  const walletSeed = await freshAdaSeed(ctx.provider, ctx.address, spentSeeds);
  spentSeeds.add(keyOf(walletSeed));
  const draft: VaultDraft = {
    ...seedDraft,
    seeds: { settings: outref(settingsSeed), wallet: outref(walletSeed) },
  };
  const scripts = scriptsFor(draft);

  const mintTx = await buildWalletMint(chain, draft, walletSeed);
  const mintHash = await signAndSubmit(chain, ctx.wallet, mintTx.cbor, "wallet.mint");
  await expectConfirmed(
    ctx,
    scripts.address,
    scripts.nftUnit,
    mintHash,
    "vault NFT did not appear",
  );

  let state = await readVaultChain(ctx.provider, scripts.address, assetUnit);
  assert.ok(state, "vault unreadable after mint");

  const permissionsTx = await buildPermissions(chain, draft, state.utxo);
  const permissionsHash = await signAndSubmit(
    chain,
    ctx.wallet,
    permissionsTx.cbor,
    "permissions",
  );
  await expectConfirmed(
    ctx,
    scripts.address,
    scripts.nftUnit,
    permissionsHash,
    "permissions update did not confirm",
  );

  state = await readVaultChain(ctx.provider, scripts.address, assetUnit);
  assert.ok(state, "vault unreadable after permissions");
  assert.equal(state.spenders.length, 3, "expected three spenders");
  assert.deepEqual(
    state.period,
    { period: 0, accSpend: 0, accFee: 0 },
    "period should start at zero",
  );

  const funded = await fundVault(ctx, chain, draft, scripts, state, assetUnit);
  return { draft, scripts, ...funded };
}

/** Move the deposit in, then prove the vault holds exactly that balance. */
async function fundVault(
  ctx: ChainContext,
  chain: Chain,
  draft: VaultDraft,
  scripts: VaultScripts,
  state: VaultChainState,
  assetUnit: string,
): Promise<{ state: VaultChainState; settingsUtxo: UTxO }> {
  const settingsUtxo = await readSettingsUtxo(
    ctx.provider,
    scripts.settingsAddress,
    scripts.settingsUnit,
  );
  assert.ok(settingsUtxo, "settings UTxO missing");

  const fundTx = await buildFund(chain, draft, state.utxo, state.period);
  const fundHash = await signAndSubmit(chain, ctx.wallet, fundTx.cbor, "fund");
  await expectConfirmed(
    ctx,
    scripts.address,
    scripts.nftUnit,
    fundHash,
    "deposit did not confirm",
  );

  const funded = await readVaultChain(ctx.provider, scripts.address, assetUnit);
  assert.ok(funded, "vault unreadable after fund");
  assert.equal(funded.asset, DEPOSIT_USDM, "vm balance mismatch");
  return { state: funded, settingsUtxo };
}

/**
 * Mesh evaluates the scripts while building, so a payment the policy refuses
 * never produces a transaction at all. That is the stronger outcome.
 */
async function provePolicyRefusals(
  chain: Chain,
  deployment: Deployment,
  merchantAddress: string,
  unlistedAddress: string,
): Promise<void> {
  const { draft, state, settingsUtxo } = deployment;
  await assert.rejects(
    buildSpend(chain, draft, state, settingsUtxo, {
      payTo: merchantAddress,
      amount: 4_000_000n,
    }),
    "over-cap payment should be rejected during the build",
  );
  console.log("[over-cap] rejected by policy");

  await assert.rejects(
    buildSpend(chain, draft, state, settingsUtxo, {
      payTo: unlistedAddress,
      amount: 1_000_000n,
    }),
    "unlisted merchant should be rejected during the build",
  );
  console.log("[unlisted] rejected by allowlist");
}

/**
 * The agent key must not close, even when it holds the phrase and the vault
 * UTxO. The close parts name the admin credential, so a close signed only by
 * the agent leaves the settings script's required signer missing and the node
 * refuses it. The vault has to survive the attempt.
 */
async function proveAgentCannotClose(
  ctx: ChainContext,
  chain: Chain,
  deployment: Deployment,
  agent: MeshWallet,
  assetUnit: string,
): Promise<void> {
  const close = await buildClose(chain, deployment.draft, deployment.state.utxo);
  await assert.rejects(
    async () => {
      const signed = await agent.signTx(close.cbor, true);
      await chain.provider.submitTx(signed);
    },
    "an agent-signed close must be refused",
  );
  const after = await readVaultChain(
    ctx.provider,
    deployment.scripts.address,
    assetUnit,
  );
  assert.ok(after, "the vault must still exist after the agent close attempt");
  console.log("[agent-close] refused");
}

async function closeVault(
  ctx: ChainContext,
  chain: Chain,
  deployment: Deployment,
  assetUnit: string,
): Promise<void> {
  const closeTx = await buildClose(chain, deployment.draft, deployment.state.utxo);
  const closeHash = await signAndSubmit(chain, ctx.wallet, closeTx.cbor, "close");
  await new Promise((resolve) => setTimeout(resolve, 6_000));
  const after = await readVaultChain(
    ctx.provider,
    deployment.scripts.address,
    assetUnit,
  );
  assert.equal(after, null, "vault should be gone after close");
  console.log(`[close] ${closeHash} vault closed`);
}

async function main(): Promise<void> {
  const ctx = await createChainContext();
  await topUp(ctx);
  const chain: Chain = { provider: ctx.provider, network: ctx.network };
  const asset = await mintTestAsset(ctx, "5553444d", 100_000_000n);
  const assetUnit = asset.policy + asset.nameHex;
  // The seed selection below must see the post-mint UTxO set, not the one the
  // mint spent from.
  await waitFor(async () => {
    const utxos = await ctx.provider.fetchAddressUTxOs(ctx.address);
    return utxos.some((utxo) =>
      utxo.output.amount.some((entry) => entry.unit === assetUnit),
    );
  });
  await new Promise((resolve) => setTimeout(resolve, 4_000));

  const agent = await newWallet();
  const merchant = await newWallet();
  const unlisted = await newWallet();
  const agentAddress = await agent.getChangeAddress();
  const merchantAddress = await merchant.getChangeAddress();
  const unlistedAddress = await unlisted.getChangeAddress();

  const settingsSeed = await freshAdaSeed(ctx.provider, ctx.address, new Set());
  const draft: VaultDraft = {
    adminAddress: ctx.address,
    adminKeyHash: ctx.keyHash,
    agentAddress,
    agentKeyHash: resolvePaymentKeyHash(agentAddress),
    seeds: { settings: outref(settingsSeed), wallet: outref(settingsSeed) },
    config: {
      assetPolicy: asset.policy,
      assetName: asset.nameHex,
      perPaymentMax: PER_PAYMENT_MAX,
      periodMax: PERIOD_MAX,
      intervalMs: DAY_MS,
      allowlist: [merchantAddress],
      feeCapLovelace: 10_000_000,
      feeBps: 25,
      sweepMin: 2_000_000n,
      feeAddress: ctx.address,
    },
    depositUsdm: DEPOSIT_USDM,
  };

  const deployment = await deployVault(ctx, chain, draft, assetUnit);
  const { scripts, settingsUtxo } = deployment;
  console.log(`[vault] ${scripts.address} funded`);

  const spend = await buildSpend(chain, deployment.draft, deployment.state, settingsUtxo, {
    payTo: merchantAddress,
    amount: 1_500_000n,
  });
  const spendHash = await signAndSubmit(chain, agent, spend.cbor, "spend");
  assert.equal(
    await waitForVaultTx(ctx.provider, scripts.address, scripts.nftUnit, spendHash),
    true,
    "spend did not confirm",
  );

  const afterSpend = await readVaultChain(ctx.provider, scripts.address, assetUnit);
  assert.ok(afterSpend, "vault unreadable after spend");
  assert.equal(afterSpend.asset, DEPOSIT_USDM - 1_500_000n, "spend did not leave the vault");
  assert.equal(afterSpend.period?.accSpend, 1_500_000, "policy state not recorded");

  const current: Deployment = { ...deployment, state: afterSpend };
  await provePolicyRefusals(chain, current, merchantAddress, unlistedAddress);
  await proveAgentCannotClose(ctx, chain, current, agent, assetUnit);
  await closeVault(ctx, chain, current, assetUnit);

  console.log("\nself-serve flow verified");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
