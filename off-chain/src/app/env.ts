import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";

/**
 * Configuration for the self-serve API. Unlike the demo runtime this needs no
 * mnemonic: the server builds unsigned transactions and never signs. The chain
 * is reached through a local devnet (INDEXER_URL) or a hosted Blockfrost
 * project (BLOCKFROST_API_KEY), which is the provider key a reviewer supplies.
 */

export type AppProvider =
  | { kind: "custom"; url: string }
  | { kind: "hosted"; projectId: string };

export type AppEnv = {
  network: "devnet" | "preview" | "preprod" | "mainnet";
  networkId: 0 | 1;
  provider: AppProvider;
  /** Blockfrost-compatible REST base, used for history reads. */
  restUrl: string;
  restHeaders: Record<string, string>;
  asset: { policy: string; nameHex: string; unit: string; label: string };
  explorerBase: string | null;
  host: string;
  port: number;
  /**
   * Settlement fee applied to vaults this instance creates. `address` is null
   * when the fee is switched off, which keeps a self-hosted instance free.
   */
  fee: { address: string | null; bps: number; sweepMin: bigint };
  /**
   * Origin allowed to call the API cross-origin. Null means same-origin only,
   * which is the hosted layout: one server serves the site, the dashboard and
   * the API. Set it only when the app runs on another origin.
   */
  allowedOrigin: string | null;
};

const DEFAULT_FEE_BPS = 25;
const DEFAULT_SWEEP_MIN_USDM = "2";

const NETWORK_IDS = { preview: 0, preprod: 0, mainnet: 1 } as const;
const EXPLORERS = {
  preview: "https://preview.cardanoscan.io",
  preprod: "https://preprod.cardanoscan.io",
  mainnet: "https://cardanoscan.io",
} as const;

type PublicNetwork = keyof typeof NETWORK_IDS;

function envFiles(): string[] {
  return ["../.env", ".env.local", ".env"];
}

function readEnv(): void {
  for (const path of envFiles()) {
    if (existsSync(path)) loadDotenv({ path, override: false });
  }
}

function required(name: string, missing: string[]): string {
  const value = (process.env[name] ?? "").trim();
  if (!value) missing.push(name);
  return value;
}

function demeterUrl(network: PublicNetwork, apiKey: string): string {
  return `https://${apiKey}.cardano-${network}.blockfrost-m1.dmtr.host/api/v0`;
}

export function loadAppEnv(): AppEnv {
  readEnv();

  const networkRaw = (process.env.CARDANO_NETWORK ?? "preprod").trim();
  if (!(networkRaw in NETWORK_IDS)) {
    throw new Error(
      "CARDANO_NETWORK must be one of preview, preprod, mainnet (or set INDEXER_URL for a devnet)",
    );
  }
  const network = networkRaw as PublicNetwork;

  const missing: string[] = [];
  const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
  const blockfrostKey = (process.env.BLOCKFROST_API_KEY ?? "").trim();
  const demeterKey = (process.env.DEMETER_API_KEY ?? "").trim();

  let provider: AppProvider;
  let restUrl: string;
  let restHeaders: Record<string, string> = {};
  let displayNetwork: AppEnv["network"];

  if (indexerUrl) {
    provider = { kind: "custom", url: indexerUrl };
    restUrl = indexerUrl.replace(/\/+$/, "");
    displayNetwork = "devnet";
  } else if (blockfrostKey) {
    provider = { kind: "hosted", projectId: blockfrostKey };
    restUrl = `https://cardano-${network}.blockfrost.io/api/v0`;
    restHeaders = { project_id: blockfrostKey };
    displayNetwork = network;
  } else if (demeterKey) {
    restUrl = demeterUrl(network, demeterKey);
    provider = { kind: "custom", url: restUrl };
    displayNetwork = network;
  } else {
    missing.push("BLOCKFROST_API_KEY (or DEMETER_API_KEY, or INDEXER_URL for a devnet)");
    provider = { kind: "custom", url: "" };
    restUrl = "";
    displayNetwork = network;
  }

  const policy = required("USDM_POLICY_ID", missing);
  const nameHex = required("USDM_ASSET_NAME", missing);
  if (policy && !/^[0-9a-f]{56}$/.test(policy)) {
    throw new Error("USDM_POLICY_ID must be 56 lowercase hex characters");
  }
  if (nameHex && (!/^[0-9a-f]*$/.test(nameHex) || nameHex.length % 2 !== 0)) {
    throw new Error("USDM_ASSET_NAME must be an even-length hex string");
  }
  if (missing.length > 0) {
    throw new Error(`Missing configuration: ${missing.join(", ")}`);
  }

  const fee = readFee(displayNetwork);
  const allowedOrigin = readAllowedOrigin();
  const port = Number(process.env.PORT ?? 4000);
  const host = (process.env.HOST ?? "127.0.0.1").trim() || "127.0.0.1";
  return {
    network: displayNetwork,
    networkId: displayNetwork === "mainnet" ? 1 : 0,
    provider,
    restUrl,
    restHeaders,
    asset: {
      policy,
      nameHex,
      unit: policy + nameHex,
      label: (process.env.USDM_LABEL ?? "USDM").trim() || "USDM",
    },
    explorerBase: displayNetwork === "devnet" ? null : EXPLORERS[displayNetwork],
    host,
    port: Number.isSafeInteger(port) && port > 0 ? port : 4000,
    fee,
    allowedOrigin,
  };
}

/**
 * The API is served from the same origin as the dashboard, so cross-origin
 * access is off unless an operator names one origin. A wildcard let any page
 * call the build endpoints, which spend the provider quota.
 */
function readAllowedOrigin(): string | null {
  const raw = (process.env.GLASSWING_ALLOWED_ORIGIN ?? "").trim();
  if (raw === "") return null;
  if (!/^https?:\/\/[^/]+$/.test(raw)) {
    throw new Error(
      "GLASSWING_ALLOWED_ORIGIN must be one http(s) origin, for example https://glasswing-live.brimble.app",
    );
  }
  return raw;
}

/**
 * The settlement fee is opt-in: no address means no fee, so a self-hosted
 * instance charges nothing. A rate without an address is a configuration error
 * rather than a silent zero.
 */
export function readFee(network: AppEnv["network"]): AppEnv["fee"] {
  const address = (process.env.GLASSWING_FEE_ADDRESS ?? "").trim() || null;
  const bpsRaw = (process.env.GLASSWING_FEE_BPS ?? "").trim();
  const bps = bpsRaw === "" ? (address ? DEFAULT_FEE_BPS : 0) : Number(bpsRaw);
  if (!Number.isInteger(bps) || bps < 0 || bps > 10_000) {
    throw new Error("GLASSWING_FEE_BPS must be an integer from 0 to 10000");
  }
  if (bps > 0 && address === null) {
    throw new Error("GLASSWING_FEE_BPS requires GLASSWING_FEE_ADDRESS");
  }
  if (address !== null) {
    const testnet = network !== "mainnet";
    if (testnet !== address.startsWith("addr_test1")) {
      throw new Error(
        `GLASSWING_FEE_ADDRESS must be a ${testnet ? "testnet" : "mainnet"} address`,
      );
    }
  }
  const sweepRaw = (process.env.GLASSWING_SWEEP_MIN ?? DEFAULT_SWEEP_MIN_USDM).trim();
  if (!/^\d+(\.\d{1,6})?$/.test(sweepRaw)) {
    throw new Error("GLASSWING_SWEEP_MIN must be a decimal USDM amount");
  }
  const [whole, fraction = ""] = sweepRaw.split(".");
  const sweepMin = BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, "0"));
  if (bps > 0 && sweepMin <= 0n) {
    throw new Error("GLASSWING_SWEEP_MIN must be positive when a fee is charged");
  }
  return { address, bps, sweepMin };
}
