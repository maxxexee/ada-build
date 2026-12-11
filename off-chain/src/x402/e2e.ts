import { once } from "node:events";

import {
  createChainContext,
  deployVault,
  mintTestAsset,
  topUp,
  type Vault,
  type VaultConfig,
} from "../glasswing/vault.js";
import { buy } from "./agent.js";
import { createMerchant } from "./merchant.js";

/**
 * x402 end to end: the agent buys a report from a self-settling merchant, then
 * tries a payment above the per-payment cap. The cap attempt fails during
 * script evaluation, so no transaction is ever broadcast.
 */

const USDM_NAME = "5553444d";
const NETWORK = "cardano:devnet";
const DAY_MS = 86_400_000;

async function main(): Promise<void> {
  const ctx = await createChainContext();
  console.log(`[wallet] ${ctx.address}`);
  await topUp(ctx);

  const asset = await mintTestAsset(ctx, USDM_NAME, 100_000_000n);
  const x402Asset = `${asset.policy}.${asset.nameHex}`;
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
  let vault: Vault = await deployVault(ctx, config, 20_000_000n);

  const cheap = createMerchant({
    provider: ctx.provider,
    network: NETWORK,
    payTo: ctx.address,
    asset: x402Asset,
    price: 1_500_000n,
    resource: { title: "Premium report", body: "Glasswing settled this request." },
    port: 4021,
  });
  const expensive = createMerchant({
    provider: ctx.provider,
    network: NETWORK,
    payTo: ctx.address,
    asset: x402Asset,
    price: 4_000_000n,
    resource: { title: "Expensive report", body: "This should never be served." },
    port: 4022,
  });
  if (!cheap.server.listening) await once(cheap.server, "listening");
  if (!expensive.server.listening) await once(expensive.server, "listening");

  try {
    const paid = await buy(ctx, vault, `${cheap.url}/premium/report`, {
      network: NETWORK,
    });
    console.log(`[x402.paid] status ${paid.status}`);
    console.log(`[x402.resource] ${JSON.stringify(paid.body)}`);
    vault = paid.vault;

    try {
      await buy(ctx, vault, `${expensive.url}/premium/report`, {
        network: NETWORK,
        skipLocalCheck: true,
      });
      throw new Error("Over-cap payment unexpectedly passed");
    } catch (error) {
      console.log(
        `[x402.over_cap] rejected: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  } finally {
    await cheap.close();
    await expensive.close();
  }

  console.log("[result] x402 scenario complete");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
