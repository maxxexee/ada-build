import { createChainContext, mintTestAsset, topUp } from "../glasswing/vault.js";

/**
 * On a local devnet there is no real USDM, so the API runs against a test asset.
 * This mints 100 of it to the configured wallet and prints the two environment
 * values the server needs. Run with `npm run dev:asset` while the devnet is up.
 */

const USDM_NAME = "5553444d"; // hex "USDM"
const AMOUNT = 100_000_000n;

async function waitForAsset(
  provider: Awaited<ReturnType<typeof createChainContext>>["provider"],
  address: string,
  unit: string,
): Promise<boolean> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const utxos = await provider.fetchAddressUTxOs(address);
    if (utxos.some((utxo) => utxo.output.amount.some((asset) => asset.unit === unit))) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  return false;
}

async function main(): Promise<void> {
  const ctx = await createChainContext();
  await topUp(ctx);
  const asset = await mintTestAsset(ctx, USDM_NAME, AMOUNT);
  const seen = await waitForAsset(ctx.provider, ctx.address, asset.policy + asset.nameHex);
  if (!seen) throw new Error("the test asset did not appear at the wallet");

  console.log("\nAdd these to off-chain/.env.local (or export them), then start the API:\n");
  console.log(`USDM_POLICY_ID=${asset.policy}`);
  console.log(`USDM_ASSET_NAME=${asset.nameHex}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
