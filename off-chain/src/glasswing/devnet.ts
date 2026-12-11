import { MeshWallet } from "@meshsdk/core";

import {
  createChainContext,
  deployVault,
  mintTestAsset,
  pay,
  readPeriodState,
  topUp,
  type VaultConfig,
} from "./vault.js";

/**
 * Devnet scenario for Glasswing: mint test USDM, deploy a vault with the
 * policy, settle one payment, then prove the per-payment cap and the recipient
 * allowlist reject before anything is submitted.
 */

const USDM_NAME = "5553444d"; // hex "USDM"
const DAY_MS = 86_400_000;

async function secondAddress(): Promise<string> {
  const words = MeshWallet.brew();
  if (!Array.isArray(words)) throw new Error("Could not brew a second mnemonic");
  const wallet = new MeshWallet({
    networkId: 0,
    key: { type: "mnemonic", words },
  });
  await wallet.init();
  return wallet.getChangeAddress();
}

async function main(): Promise<void> {
  const ctx = await createChainContext();
  console.log(`[wallet] ${ctx.address}`);
  await topUp(ctx);
  console.log("[faucet] topped up");

  const asset = await mintTestAsset(ctx, USDM_NAME, 100_000_000n);
  const unlisted = await secondAddress();

  const config: VaultConfig = {
    assetPolicy: asset.policy,
    assetName: asset.nameHex,
    perPaymentMax: 2_000_000n,
    periodMax: 10_000_000n,
    intervalMs: DAY_MS,
    allowlist: [ctx.address],
    feeCapLovelace: 10_000_000,
    feeBps: 25,
    sweepMin: 2_000_000n,
    feeAddress: ctx.address,
  };

  console.log(`[asset] ${asset.unit}`);
  let vault = await deployVault(ctx, config, 20_000_000n);
  console.log(`[vault] ${vault.address}`);

  const inside = await pay(ctx, vault, {
    payTo: ctx.address,
    amount: 1_500_000n,
  });
  console.log(`[pay.inside] settled ${inside.txHash}`);
  vault = { ...vault, utxo: inside.utxo, datum: inside.datum };
  console.log(
    `[state] ${JSON.stringify(readPeriodState(vault.datum, vault.policyHash))}`,
  );

  try {
    await pay(ctx, vault, { payTo: ctx.address, amount: 4_000_000n });
    throw new Error("Over-cap payment unexpectedly passed");
  } catch (error) {
    console.log(
      `[pay.over_cap] rejected: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  try {
    await pay(ctx, vault, { payTo: unlisted, amount: 1_500_000n });
    throw new Error("Unlisted recipient unexpectedly passed");
  } catch (error) {
    console.log(
      `[pay.unlisted] rejected: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  console.log("[result] scenario complete");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
