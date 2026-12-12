import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { config as loadDotenv } from "dotenv";
import {
  BlockfrostProvider,
  KoiosProvider,
  MeshWallet,
  TxBuilder,
  output,
  type NetworkInput,
  type UTxO,
} from "@meshsdk/core";

import {
  buildFund,
  buildPermissions,
  buildSettings,
  buildWalletMint,
  scriptsFor,
  type Chain,
  type UnsignedTx,
  type VaultDraft,
} from "../glasswing/build.js";
import type { OutRef, VaultScripts } from "../glasswing/protocol.js";
import { readSettingsUtxo, readVaultChain } from "../glasswing/read.js";
import { buildDraft, toVaultDraft, type DraftJson } from "./drafts.js";
import { readFee, type AppEnv } from "./env.js";
import { upsertVault } from "./store.js";

/**
 * Deploys the validators to preprod and prints the addresses and policy IDs the
 * README needs. Uses a hosted Blockfrost key when one is set, otherwise the
 * public Koios preprod endpoint, which needs no key. The admin wallet must hold
 * test ADA; the vault is funded with tUSDM only when the admin holds enough.
 *
 *   PREPROD_MNEMONIC="..." npm run deploy:preprod
 */

const KOIOS_PREPROD = "https://preprod.koios.rest/api/v1";

/**
 * Mesh builds a URL-based Koios provider with an `Authorization: Bearer undefined`
 * header, which the public endpoint answers with 403. `fetchAddressUTxOs` swallows
 * that failure and returns an empty list, so a funded wallet looks empty and the
 * deploy stops at the funding gate. Dropping the header keeps the endpoint keyless.
 */
type AxiosDefaults = {
  defaults: { headers: Record<string, unknown> & { common: Record<string, unknown> } };
};

class KeylessKoiosProvider extends KoiosProvider {
  constructor(url: string) {
    super(url);
    const headers = (this as unknown as { _axiosInstance: AxiosDefaults })._axiosInstance.defaults
      .headers;
    delete headers.Authorization;
    delete headers.common.Authorization;
  }
}
const USDM_PREPROD_POLICY = "e675b46e4d2242c991a8932a99db3044e80515ae14b4c4ccf6b3f4c9";
const USDM_PREPROD_NAME = "0014df10745553444d";
const DAY_MS = 86_400_000;
const DEPOSIT_USDM = 20_000_000n;
const MIN_TOTAL_LOVELACE = 45_000_000n;
const SEED_LOVELACE = 5_000_000n;
const AGENT_FILE = join(process.cwd(), ".data", "preprod-agent.json");

function wordsOf(name: string): string[] | null {
  const raw = (process.env[name] ?? "").trim();
  return raw === "" ? null : raw.split(/\s+/);
}

function agentWallet(): { wallet: MeshWallet; words: string[]; restored: boolean } {
  const fromEnv = wordsOf("PREPROD_AGENT_MNEMONIC");
  if (fromEnv) {
    return {
      wallet: new MeshWallet({ networkId: 0, key: { type: "mnemonic", words: fromEnv } }),
      words: fromEnv,
      restored: true,
    };
  }
  try {
    const saved = JSON.parse(readFileSync(AGENT_FILE, "utf8")) as { words: string[] };
    return {
      wallet: new MeshWallet({ networkId: 0, key: { type: "mnemonic", words: saved.words } }),
      words: saved.words,
      restored: true,
    };
  } catch {
    const words = MeshWallet.brew() as string[];
    return {
      wallet: new MeshWallet({ networkId: 0, key: { type: "mnemonic", words } }),
      words,
      restored: false,
    };
  }
}

function providerAndNetwork(): { provider: Chain["provider"]; network: NetworkInput } {
  const key = (process.env.BLOCKFROST_API_KEY ?? "").trim();
  if (key) {
    if (!key.toLowerCase().includes("preprod")) {
      throw new Error("BLOCKFROST_API_KEY is not a preprod project id; refusing to deploy");
    }
    return { provider: new BlockfrostProvider(key), network: "preprod" };
  }
  console.log("[deploy] no Blockfrost key, using the public Koios preprod endpoint");
  return { provider: new KeylessKoiosProvider(KOIOS_PREPROD), network: "preprod" };
}

function lovelaceOf(utxo: UTxO): bigint {
  const entry = utxo.output.amount.find((asset) => asset.unit === "lovelace");
  return BigInt(entry?.quantity ?? "0");
}

function usdmIn(utxos: UTxO[], unit: string): bigint {
  return utxos.reduce(
    (sum, utxo) =>
      sum + BigInt(utxo.output.amount.find((asset) => asset.unit === unit)?.quantity ?? "0"),
    0n,
  );
}

async function waitFor(check: () => Promise<boolean>, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }
  throw new Error("timed out waiting for preprod confirmation");
}

async function submit(
  provider: Chain["provider"],
  wallet: MeshWallet,
  tx: UnsignedTx,
  label: string,
  confirmed: () => Promise<boolean>,
): Promise<string> {
  const signed = await wallet.signTx(tx.cbor, true);
  const hash = await provider.submitTx(signed);
  console.log(`[${label}] ${hash}`);
  await waitFor(confirmed, 240_000);
  return hash;
}

function explorer(path: string): string {
  return `https://preprod.cardanoscan.io/${path}`;
}

function pureSeeds(utxos: UTxO[]): UTxO[] {
  return utxos.filter(
    (utxo) =>
      utxo.output.amount.every((asset) => asset.unit === "lovelace") &&
      lovelaceOf(utxo) >= SEED_LOVELACE,
  );
}

/**
 * Each NFT mint consumes a pure ADA output as its seed, so a wallet funded by a
 * single faucet request has one too few. Splitting the largest ADA-only output
 * keeps the script self-serve instead of asking for a second faucet round.
 */
async function ensureSeeds(
  chain: Chain,
  wallet: MeshWallet,
  address: string,
  utxos: UTxO[],
): Promise<UTxO[]> {
  if (pureSeeds(utxos).length >= 2) return utxos;
  const builder = new TxBuilder({ network: chain.network, provider: chain.provider });
  const seed = { address, value: { lovelace: SEED_LOVELACE } };
  const built = await builder.build([output(seed), output(seed)], { payer: address });
  const hash = await chain.provider.submitTx(await wallet.signTx(built.tx, true));
  console.log(`[split] ${hash} (two pure ADA seeds for the NFT mints)`);
  await waitFor(
    async () => pureSeeds(await chain.provider.fetchAddressUTxOs(address)).length >= 2,
    240_000,
  );
  return chain.provider.fetchAddressUTxOs(address);
}

function preprodEnv(): AppEnv {
  return {
    network: "preprod",
    networkId: 0,
    provider: { kind: "custom", url: KOIOS_PREPROD },
    restUrl: KOIOS_PREPROD,
    restHeaders: {},
    asset: {
      policy: USDM_PREPROD_POLICY,
      nameHex: USDM_PREPROD_NAME,
      unit: USDM_PREPROD_POLICY + USDM_PREPROD_NAME,
      label: "USDM",
    },
    explorerBase: "https://preprod.cardanoscan.io",
    host: "127.0.0.1",
    port: 4000,
    fee: readFee("preprod"),
    allowedOrigin: null,
  };
}

function requireFunds(adminAddress: string, utxos: UTxO[]): void {
  const total = utxos.reduce((sum, utxo) => sum + lovelaceOf(utxo), 0n);
  if (total >= MIN_TOTAL_LOVELACE) return;
  console.error(`\nAdmin wallet ${adminAddress} holds ${Number(total) / 1_000_000} ADA.`);
  console.error("Fund it with test ADA first:");
  console.error("  https://faucet.preprod.world.dev.cardano.org/basic-faucet");
  console.error("Paste the address, complete the captcha, wait a minute, then re-run.\n");
  process.exit(2);
}

async function prepareAgent(): Promise<string> {
  const agent = agentWallet();
  await agent.wallet.init();
  if (!agent.restored) {
    mkdirSync(dirname(AGENT_FILE), { recursive: true });
    writeFileSync(AGENT_FILE, `${JSON.stringify({ words: agent.words }, null, 2)}\n`, {
      mode: 0o600,
    });
    console.log(`[agent] phrase saved to ${AGENT_FILE} (gitignored)`);
  }
  return agent.wallet.getChangeAddress();
}

function seedFor(utxos: UTxO[], outref: OutRef, label: string): UTxO {
  const seed = utxos.find(
    (utxo) =>
      utxo.input.txHash === outref.txHash && utxo.input.outputIndex === outref.outputIndex,
  );
  if (!seed) throw new Error(`${label} seed vanished between draft and build`);
  return seed;
}

/** Settings NFT, vault NFT and the three spender permissions, in that order. */
async function deployValidators(
  chain: Chain,
  admin: MeshWallet,
  typed: VaultDraft,
  draft: DraftJson,
  utxos: UTxO[],
  env: AppEnv,
): Promise<VaultScripts> {
  const { provider } = chain;
  const scripts = scriptsFor(typed);
  await submit(
    provider,
    admin,
    await buildSettings(chain, typed, seedFor(utxos, draft.seeds.settings, "settings")),
    "settings",
    async () =>
      (await readSettingsUtxo(provider, scripts.settingsAddress, scripts.settingsUnit)) !== null,
  );
  await submit(
    provider,
    admin,
    await buildWalletMint(chain, typed, seedFor(utxos, draft.seeds.wallet, "wallet")),
    "wallet.mint",
    async () => (await readVaultChain(provider, scripts.address, env.asset.unit)) !== null,
  );
  upsertVault({
    address: scripts.address,
    nftUnit: scripts.nftUnit,
    draft,
    createdAt: new Date().toISOString(),
  });

  const minted = await readVaultChain(provider, scripts.address, env.asset.unit);
  if (!minted) throw new Error("vault NFT not readable after mint");
  const before = minted.utxo.input.txHash;
  await submit(
    provider,
    admin,
    await buildPermissions(chain, typed, minted.utxo),
    "permissions",
    async () => {
      const next = await readVaultChain(provider, scripts.address, env.asset.unit);
      return next?.spenders.length === 3 && next.utxo.input.txHash !== before;
    },
  );
  return scripts;
}

/**
 * The deposit is paid from the admin wallet, so its tUSDM balance is the gate. The
 * vault balance is still zero here, which made an earlier version skip funding
 * even though the wallet held plenty.
 */
async function fundVault(
  chain: Chain,
  admin: MeshWallet,
  typed: VaultDraft,
  scripts: VaultScripts,
  env: AppEnv,
  adminAddress: string,
): Promise<boolean> {
  const { provider } = chain;
  const state = await readVaultChain(provider, scripts.address, env.asset.unit);
  const walletUtxos = await provider.fetchAddressUTxOs(adminAddress);
  if (!state || usdmIn(walletUtxos, env.asset.unit) < DEPOSIT_USDM) {
    console.log("[fund] skipped: the admin wallet holds no tUSDM, the vault is created and empty");
    return false;
  }
  await submit(
    provider,
    admin,
    await buildFund(chain, typed, state.utxo, state.period),
    "fund",
    async () => {
      const next = await readVaultChain(provider, scripts.address, env.asset.unit);
      return (next?.asset ?? 0n) >= DEPOSIT_USDM;
    },
  );
  return true;
}

function writeReport(input: {
  adminAddress: string;
  agentAddress: string;
  scripts: VaultScripts;
  funded: boolean;
}): void {
  const { adminAddress, agentAddress, scripts, funded } = input;
  const report = {
    network: "preprod",
    deployedAt: new Date().toISOString(),
    adminAddress,
    agentAddress,
    vaultAddress: scripts.address,
    vaultExplorer: explorer(`address/${scripts.address}`),
    settingsAddress: scripts.settingsAddress,
    settingsPolicy: scripts.settingsPolicy,
    vaultNftPolicy: scripts.walletHash,
    vaultNftName: "474c41535357494e47",
    policyScript: scripts.policyHash,
    allowlistScript: scripts.allowHash,
    feeCapScript: scripts.feeHash,
    usdm: {
      policy: USDM_PREPROD_POLICY,
      name: USDM_PREPROD_NAME,
      unit: USDM_PREPROD_POLICY + USDM_PREPROD_NAME,
    },
    caps: {
      perPayment: "2.000000",
      daily: "10.000000",
      windowHours: 24,
      allowlist: [adminAddress],
    },
    funded,
  };
  const out = join(process.cwd(), "..", "deployments", "preprod.json");
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);

  console.log("\nPreprod deployment\n");
  console.log(`vault address      ${scripts.address}`);
  console.log(`vault explorer     ${explorer(`address/${scripts.address}`)}`);
  console.log(`settings address   ${scripts.settingsAddress}`);
  console.log(`settings policy    ${scripts.settingsPolicy}`);
  console.log(`vault NFT policy   ${scripts.walletHash}`);
  console.log(`spending policy    ${scripts.policyHash}`);
  console.log(`allowlist script   ${scripts.allowHash}`);
  console.log(`fee cap script     ${scripts.feeHash}`);
  console.log(`tUSDM              ${USDM_PREPROD_POLICY}.${USDM_PREPROD_NAME}`);
  console.log(`admin              ${adminAddress}`);
  console.log(`agent              ${agentAddress}`);
  console.log(`funded             ${funded ? "yes" : "no"}`);
  console.log(`\nwritten to ${out}`);
}

async function main(): Promise<void> {
  for (const path of ["../.env", ".env.local", ".env"]) {
    if (existsSync(path)) loadDotenv({ path, override: false });
  }
  const adminWords = wordsOf("PREPROD_MNEMONIC") ?? wordsOf("MNEMONIC");
  if (!adminWords) throw new Error("Set PREPROD_MNEMONIC to a funded preprod wallet phrase");

  const { provider, network } = providerAndNetwork();
  const admin = new MeshWallet({ networkId: 0, key: { type: "mnemonic", words: adminWords } });
  await admin.init();
  const adminAddress = await admin.getChangeAddress();
  const chain: Chain = { provider, network };

  const fundedWallet = await provider.fetchAddressUTxOs(adminAddress);
  requireFunds(adminAddress, fundedWallet);
  const utxos = await ensureSeeds(chain, admin, adminAddress, fundedWallet);
  const agentAddress = await prepareAgent();

  const env = preprodEnv();
  const draft: DraftJson = buildDraft(
    {
      adminAddress,
      agentAddress,
      config: {
        perPaymentUsdm: "2.000000",
        dailyUsdm: "10.000000",
        windowHours: 24,
        allowlist: [
          {
            address: process.env.GLASSWING_DEMO_MERCHANT?.trim() || adminAddress,
            name: "Merchant",
          },
        ],
      },
      depositUsdm: "20.000000",
    },
    env,
    utxos,
  );
  const typed = toVaultDraft(draft, env);
  if (typed.config.allowlist.includes(typed.config.feeAddress)) {
    console.error(
      "\nThe allowlist contains the fee address. A payment to that merchant would be counted as a fee",
    );
    console.error(
      "and rejected, because no fee is due. Set GLASSWING_FEE_ADDRESS to an address that is not a merchant,",
    );
    console.error("then re-run.\n");
    process.exit(1);
  }

  const scripts = await deployValidators(chain, admin, typed, draft, utxos, env);
  const funded = await fundVault(chain, admin, typed, scripts, env, adminAddress);
  writeReport({ adminAddress, agentAddress, scripts, funded });
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
