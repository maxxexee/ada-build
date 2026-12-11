import { MeshWallet } from "@meshsdk/core";

import {
  createChainContext,
  deployVault,
  mintTestAsset,
  topUp,
  type ChainContext,
  type Vault,
  type VaultConfig,
} from "../glasswing/vault.js";
import { createMerchant, type Merchant } from "../x402/merchant.js";

/**
 * The demo runtime: one vault, one agent, and the merchants it may pay. It is
 * intentionally process-local; the audit trail is the in-memory payment list.
 */

export type DemoMerchant = {
  key: string;
  name: string;
  url: string;
  price: bigint;
  address: string;
};

export type StoredPayment = {
  id: string;
  createdAt: string;
  merchantKey: string;
  amount: bigint;
  status: "settled" | "rejected_policy" | "rejected_chain" | "pending";
  reason: string | null;
  txHash: string | null;
  remainingAfter: bigint | null;
};

export type Runtime = {
  ctx: ChainContext;
  vault: Vault;
  asset: { policy: string; nameHex: string; unit: string };
  networkTag: string;
  displayNetwork: "devnet" | "preprod";
  frozen: boolean;
  payments: StoredPayment[];
  merchants: Record<string, DemoMerchant>;
  merchantAllowlist: { name: string; address: string }[];
  servers: Merchant[];
};

const USDM_NAME = "5553444d"; // hex "USDM"
const DAY_MS = 86_400_000;

async function freshAddress(): Promise<string> {
  const words = MeshWallet.brew();
  if (!Array.isArray(words)) throw new Error("Could not brew a mnemonic");
  const wallet = new MeshWallet({
    networkId: 0,
    key: { type: "mnemonic", words },
  });
  await wallet.init();
  return wallet.getChangeAddress();
}

export async function startRuntime(): Promise<Runtime> {
  const ctx = await createChainContext();
  console.log(`[control] wallet ${ctx.address}`);
  await topUp(ctx);

  const asset = await mintTestAsset(ctx, USDM_NAME, 100_000_000n);
  const merchantAddress = await freshAddress();
  const unlistedAddress = await freshAddress();
  const x402Asset = `${asset.policy}.${asset.nameHex}`;

  const config: VaultConfig = {
    assetPolicy: asset.policy,
    assetName: asset.nameHex,
    perPaymentMax: 2_000_000n,
    periodMax: 10_000_000n,
    intervalMs: DAY_MS,
    allowlist: [ctx.address, merchantAddress],
    feeCapLovelace: 10_000_000,
  };
  const vault = await deployVault(ctx, config, 20_000_000n);
  console.log(`[control] vault ${vault.address}`);

  const networkTag = ctx.adminUrl ? "cardano:devnet" : "cardano:preprod";
  const displayNetwork = ctx.adminUrl ? "devnet" : "preprod";

  const definitions = [
    {
      key: "premium-feed",
      name: "Premium Feed",
      port: 4021,
      price: 1_500_000n,
      payTo: merchantAddress,
      title: "Premium report",
      body: "Glasswing settled this request inside policy.",
    },
    {
      key: "market-data",
      name: "Market Data",
      port: 4022,
      price: 1_000_000n,
      payTo: merchantAddress,
      title: "Market snapshot",
      body: "The agent bought a market snapshot.",
    },
    {
      key: "unlisted-feed",
      name: "Unlisted Feed",
      port: 4023,
      price: 1_500_000n,
      payTo: unlistedAddress,
      title: "Unlisted report",
      body: "This merchant is not on the allowlist.",
    },
    {
      key: "over-cap",
      name: "Over Cap",
      port: 4024,
      price: 4_000_000n,
      payTo: merchantAddress,
      title: "Over cap report",
      body: "This payment exceeds the per-payment cap.",
    },
  ];

  const merchants: Record<string, DemoMerchant> = {};
  const servers: Merchant[] = [];
  for (const definition of definitions) {
    const server = createMerchant({
      provider: ctx.provider,
      network: networkTag,
      payTo: definition.payTo,
      asset: x402Asset,
      price: definition.price,
      resource: { title: definition.title, body: definition.body },
      port: definition.port,
    });
    servers.push(server);
    merchants[definition.key] = {
      key: definition.key,
      name: definition.name,
      url: `${server.url}/premium/report`,
      price: definition.price,
      address: definition.payTo,
    };
  }

  await Promise.all(
    servers.map((server) =>
      server.server.listening
        ? Promise.resolve()
        : new Promise<void>((resolve) =>
            server.server.once("listening", () => resolve()),
          ),
    ),
  );

  return {
    ctx,
    vault,
    asset,
    networkTag,
    displayNetwork,
    frozen: false,
    payments: [],
    merchants,
    merchantAllowlist: [
      { name: "Premium Feed", address: merchantAddress },
      { name: "Market Data", address: merchantAddress },
    ],
    servers,
  };
}

export async function stopRuntime(runtime: Runtime): Promise<void> {
  await Promise.all(runtime.servers.map((server) => server.close()));
}
