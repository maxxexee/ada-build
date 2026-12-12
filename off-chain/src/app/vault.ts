import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { Express, Request, Response } from "express";
import { MeshWallet } from "@meshsdk/core";

import { buildClose, buildSpend, scriptsFor } from "../glasswing/build.js";
import { feeDue } from "../glasswing/protocol.js";
import {
  nftUnitFor,
  readSettingsUtxo,
  readVaultChain,
  type VaultChainState,
} from "../glasswing/read.js";
import { toMeshUnit } from "../x402/wire.js";
import type { AppChain } from "./chain.js";
import { formatUsdm, toVaultDraft, type DraftJson } from "./drafts.js";
import type { AppEnv } from "./env.js";
import { readHistory } from "./history.js";
import { HttpError, route } from "./http.js";
import { findVault, listVaults, upsertVault } from "./store.js";

/**
 * Reading a vault, its activity, and the two authority operations. Reads come
 * from the chain for any address; spending and closing need the policy
 * parameters, which only exist for vaults this instance created.
 */

const DEFAULT_HISTORY_LIMIT = 20;
const MAX_HISTORY_LIMIT = 100;

type Stored = NonNullable<ReturnType<typeof findVault>>;
type Period = VaultChainState["period"];

function addressOf(request: Request): string {
  return String(request.params.address ?? "");
}

function assetUnitOf(stored: Stored | null, env: AppEnv): string {
  return stored ? stored.draft.assetPolicy + stored.draft.assetName : env.asset.unit;
}

function x402Network(env: AppEnv): string {
  return `cardano:${env.network}`;
}

function currentWindow(
  intervalMs: number,
  period: Period,
): { windowEnd: number; spent: bigint } {
  const windowEnd = (Math.floor(Date.now() / intervalMs) + 1) * intervalMs;
  const spent = period && period.period === windowEnd ? BigInt(period.accSpend) : 0n;
  return { windowEnd, spent };
}

async function readState(
  chain: AppChain,
  address: string,
  unit: string,
): Promise<VaultChainState | null> {
  try {
    return await readVaultChain(chain.provider, address, unit);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message === "not_script_address") return null;
    throw new HttpError(502, "chain_unavailable", message);
  }
}

function requireStored(address: string): Stored {
  const stored = findVault(address);
  if (!stored) {
    throw new HttpError(
      404,
      "vault_not_found",
      "This instance did not create this vault, so it cannot spend or close it",
    );
  }
  return stored;
}

/**
 * The settlement terms a vault was created with. A vault stored before the fee
 * existed has none, and this build cannot build a spend for it either, because
 * the fee is part of the policy script parameters.
 */
function settlementFeeOf(
  stored: Stored,
): { bps: number; feeAddress: string; sweepMinUsdm: string } | null {
  const { draft } = stored;
  if (typeof draft.feeBps !== "number" || typeof draft.sweepMin !== "string") {
    return null;
  }
  return {
    bps: draft.feeBps,
    feeAddress: draft.feeAddress,
    sweepMinUsdm: formatUsdm(BigInt(draft.sweepMin)),
  };
}

function policyView(stored: Stored | null): object | null {
  if (!stored) return null;
  return {
    perPaymentUsdm: formatUsdm(BigInt(stored.draft.perPaymentMax)),
    dailyUsdm: formatUsdm(BigInt(stored.draft.periodMax)),
    windowHours: stored.draft.intervalMs / 3_600_000,
    allowlist: stored.draft.allowlistNames.map((entry) => ({
      name: entry.name ?? "",
      address: entry.address,
    })),
    settlementFee: settlementFeeOf(stored),
  };
}

function spendView(stored: Stored | null, state: VaultChainState | null): object | null {
  if (!stored || !state) return null;
  const interval = stored.draft.intervalMs;
  const fee = settlementFeeOf(stored);
  const { windowEnd, spent } = currentWindow(interval, state.period);
  const daily = BigInt(stored.draft.periodMax);
  return {
    windowStart: new Date(windowEnd - interval).toISOString(),
    windowEnd: new Date(windowEnd).toISOString(),
    spentUsdm: formatUsdm(spent),
    remainingUsdm: formatUsdm(daily > spent ? daily - spent : 0n),
    accruedFeeUsdm: fee ? formatUsdm(BigInt(state.period?.accFee ?? 0)) : null,
    sweepAtUsdm: fee?.sweepMinUsdm ?? null,
  };
}

function nftUnitOf(address: string, stored: Stored | null): string {
  if (stored) return stored.nftUnit;
  try {
    return nftUnitFor(address);
  } catch {
    return "";
  }
}

function vaultView(
  address: string,
  env: AppEnv,
  stored: Stored | null,
  state: VaultChainState | null,
): object {
  const active = state !== null;
  return {
    address,
    network: env.network,
    status: active ? "active" : "frozen",
    nftUnit: nftUnitOf(address, stored),
    explorerUrl: env.explorerBase ? `${env.explorerBase}/address/${address}` : null,
    admin: stored ? { keyHash: stored.draft.adminKeyHash } : null,
    agent: stored ? { keyHash: stored.draft.agentKeyHash } : null,
    policy: policyView(stored),
    balance: {
      usdm: formatUsdm(active ? state.asset : 0n),
      ada: formatUsdm(active ? state.lovelace : 0n),
    },
    spend: spendView(stored, state),
    // A pre-fee vault is readable but not operable: its policy hash was built
    // from the old parameter list, so this build cannot derive its script.
    capabilities: {
      spend: Boolean(stored && active && settlementFeeOf(stored)),
      revoke: Boolean(stored && active && settlementFeeOf(stored)),
      configure: false,
    },
  };
}

function requirementOf(
  raw: unknown,
  env: AppEnv,
): { asset: string; amount: bigint; payTo: string } {
  if (raw === null || typeof raw !== "object") {
    throw new HttpError(400, "invalid_request", "requirement is required");
  }
  const { asset, amount, payTo, network } = raw as Record<string, unknown>;
  if (typeof asset !== "string" || typeof payTo !== "string") {
    throw new HttpError(400, "invalid_request", "requirement needs asset and payTo");
  }
  if (typeof amount !== "string" || !/^\d+$/.test(amount) || BigInt(amount) <= 0n) {
    throw new HttpError(400, "invalid_request", "requirement.amount must be atomic units");
  }
  if (network !== x402Network(env)) {
    throw new HttpError(400, "invalid_request", `requirement is not for ${x402Network(env)}`);
  }
  return { asset, amount: BigInt(amount), payTo };
}

async function handleVault(
  request: Request,
  response: Response,
  env: AppEnv,
  chain: AppChain,
): Promise<void> {
  const address = addressOf(request);
  const stored = findVault(address);
  const state = await readState(chain, address, assetUnitOf(stored, env));
  if (!state && !stored) {
    throw new HttpError(404, "vault_not_found", "No vault NFT at this address");
  }
  response.json(vaultView(address, env, stored, state));
}

async function handlePayments(
  request: Request,
  response: Response,
  env: AppEnv,
): Promise<void> {
  const address = addressOf(request);
  const stored = findVault(address);
  const limit = Math.min(
    Math.max(Number(request.query.limit ?? DEFAULT_HISTORY_LIMIT), 1),
    MAX_HISTORY_LIMIT,
  );
  const names = new Map<string, string>();
  for (const entry of stored?.draft.allowlistNames ?? []) {
    if (entry.name) names.set(entry.address, entry.name);
  }
  const rows = await readHistory(
    env,
    address,
    assetUnitOf(stored, env),
    limit,
    names,
    env.fee.address ?? undefined,
  );
  response.json({ payments: rows });
}

async function handleSpend(
  request: Request,
  response: Response,
  env: AppEnv,
  chain: AppChain,
): Promise<void> {
  const address = addressOf(request);
  const stored = requireStored(address);
  const draft = toVaultDraft(stored.draft, env);
  const requirement = requirementOf(request.body?.requirement, env);
  const unit = draft.config.assetPolicy + draft.config.assetName;

  if (toMeshUnit(requirement.asset) !== unit) {
    throw new HttpError(422, "asset_not_supported", `The vault only spends ${env.asset.label}`);
  }
  if (!new Set([...draft.config.allowlist, draft.agentAddress]).has(requirement.payTo)) {
    throw new HttpError(422, "merchant_not_allowed", "The payee is not on the vault allowlist");
  }
  if (requirement.amount > draft.config.perPaymentMax) {
    throw new HttpError(
      422,
      "per_payment_cap",
      `The payment exceeds the per payment cap of ${formatUsdm(draft.config.perPaymentMax)}`,
    );
  }

  const state = await readState(chain, address, unit);
  if (!state) {
    throw new HttpError(409, "vault_frozen", "The vault has been closed");
  }
  const { spent } = currentWindow(draft.config.intervalMs, state.period);
  const daily = draft.config.periodMax;
  const remaining = daily > spent ? daily - spent : 0n;
  if (requirement.amount > remaining) {
    throw new HttpError(422, "daily_cap", `Only ${formatUsdm(remaining)} remains in this window`);
  }
  if (state.asset < requirement.amount) {
    throw new HttpError(422, "insufficient_balance", "The vault does not hold enough for this payment");
  }

  const scripts = scriptsFor(draft);
  const settings = await readSettingsUtxo(
    chain.provider,
    scripts.settingsAddress,
    scripts.settingsUnit,
  );
  if (!settings) {
    throw new HttpError(502, "chain_unavailable", "The vault settings UTxO could not be read");
  }

  let result;
  try {
    result = await buildSpend(chain, draft, state, settings, {
      payTo: requirement.payTo,
      amount: requirement.amount,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("period boundary")) {
      throw new HttpError(409, "retry_later", "Too close to a window boundary");
    }
    throw new HttpError(422, "policy_rejected", message.slice(0, 200));
  }

  response.json({
    tx: { cbor: result.cbor, hash: result.txHash },
    nonce: result.nonce,
    payment: {
      amountUsdm: formatUsdm(requirement.amount),
      asset: `${draft.config.assetPolicy}.${draft.config.assetName}`,
      payTo: requirement.payTo,
    },
    policy: {
      perPaymentUsdm: formatUsdm(draft.config.perPaymentMax),
      remainingTodayUsdm: formatUsdm(remaining - requirement.amount),
    },
    fee: {
      bps: stored.draft.feeBps,
      chargedUsdm: formatUsdm(feeDue(requirement.amount, stored.draft.feeBps)),
      sweptUsdm: formatUsdm(result.swept),
    },
  });
}

async function handleRevoke(
  request: Request,
  response: Response,
  env: AppEnv,
  chain: AppChain,
): Promise<void> {
  const address = addressOf(request);
  const stored = requireStored(address);
  const requestedAdmin = request.body?.adminAddress;
  if (typeof requestedAdmin === "string" && requestedAdmin !== stored.draft.adminAddress) {
    throw new HttpError(409, "not_admin", "The connected wallet is not the vault admin");
  }
  const draft = toVaultDraft(stored.draft, env);
  const state = await readState(
    chain,
    address,
    draft.config.assetPolicy + draft.config.assetName,
  );
  if (!state) {
    throw new HttpError(409, "vault_frozen", "The vault has already been closed");
  }
  const tx = await buildClose(chain, draft, state.utxo);
  response.json({ tx: { cbor: tx.cbor, hash: tx.txHash } });
}

/**
 * The index is scoped to one admin wallet. A missing or unknown address gets
 * an empty list, so one browser cannot enumerate every vault this instance
 * created. Balances and spend state still come from the chain.
 */
function handleList(request: Request, response: Response): void {
  const admin = String(request.query.admin ?? "").trim();
  const mine = admin
    ? listVaults().filter((vault) => vault.draft.adminAddress === admin)
    : [];
  response.json({
    vaults: mine.map((vault) => ({
      address: vault.address,
      createdAt: vault.createdAt,
      adminAddress: vault.draft.adminAddress,
    })),
  });
}

/**
 * The judge button. It pays the vault's own agent address, which the derived
 * allowlist always contains, and signs with the demo key this instance holds.
 * The vault caps and the daily budget bound what one press can move. Without
 * GLASSWING_DEMO_KEY the route does not exist, so a normal instance is inert.
 */
const DEMO_AMOUNT = 1_500_000n;

function demoDraftPath(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "../../../deployments/demo-draft.json");
}

function demoDraft(env: AppEnv): {
  raw: DraftJson;
  draft: ReturnType<typeof toVaultDraft>;
  address: string;
} {
  const path = demoDraftPath();
  if (!existsSync(path)) {
    throw new HttpError(404, "demo_disabled", "This instance has no demo vault");
  }
  const raw = JSON.parse(readFileSync(path, "utf8")) as DraftJson;
  const draft = toVaultDraft(raw, env);
  return { raw, draft, address: scriptsFor(draft).address };
}

/**
 * Put the demo vault into the local index at startup. The index holds the
 * policy parameters, which cannot be read back from the vault address, so
 * without this entry the judge page falls back to static caps and window usage.
 * Money and spend state still come from the chain. Needs the demo key and the
 * demo draft; a normal instance stays inert.
 */
export function seedDemoVault(env: AppEnv): void {
  if ((process.env.GLASSWING_DEMO_KEY ?? "").trim() === "") return;
  if (!existsSync(demoDraftPath())) return;
  const { raw, address } = demoDraft(env);
  if (findVault(address)) return;
  upsertVault({
    address,
    nftUnit: nftUnitFor(address),
    draft: raw,
    createdAt: new Date().toISOString(),
  });
}

async function handleDemoPay(
  _request: Request,
  response: Response,
  env: AppEnv,
  chain: AppChain,
): Promise<void> {
  const phrase = (process.env.GLASSWING_DEMO_KEY ?? "").trim();
  if (phrase === "") {
    throw new HttpError(404, "demo_disabled", "This instance has no demo key");
  }
  const { draft, address } = demoDraft(env);
  const unit = draft.config.assetPolicy + draft.config.assetName;
  const state = await readState(chain, address, unit);
  if (!state) {
    throw new HttpError(409, "vault_frozen", "The demo vault holds no funds or is closed");
  }
  const scripts = scriptsFor(draft);
  const settings = await readSettingsUtxo(
    chain.provider,
    scripts.settingsAddress,
    scripts.settingsUnit,
  );
  if (!settings) {
    throw new HttpError(502, "chain_unavailable", "The demo settings UTxO could not be read");
  }

  // The seller is the first allowlist entry, which is the merchant a demo
  // deployment configures. The agent address is only a fallback for the old
  // vault whose allowlist held the fee address.
  const payTo = draft.config.allowlist[0] ?? draft.agentAddress;
  const built = await buildSpend(chain, draft, state, settings, {
    payTo,
    amount: DEMO_AMOUNT,
  });
  const wallet = new MeshWallet({
    networkId: env.networkId,
    key: { type: "mnemonic", words: phrase.split(/\s+/) },
  });
  await wallet.init();
  const signed = await wallet.signTx(built.cbor, false);
  // The builder opens the validity window at the next slot, so a submit that
  // lands a few seconds early is rejected. Retry inside the window.
  for (let attempt = 0; ; attempt += 1) {
    try {
      await chain.provider.submitTx(signed);
      break;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!message.includes("OutsideValidityIntervalUTxO") || attempt >= 3) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 15_000));
    }
  }

  response.json({
    txHash: built.txHash,
    explorerUrl: env.explorerBase
      ? `${env.explorerBase}/transaction/${built.txHash}`
      : null,
    amountUsdm: formatUsdm(DEMO_AMOUNT),
    payTo,
  });
}

export function registerVaultRoutes(app: Express, env: AppEnv, chain: AppChain): void {
  app.get("/api/vaults", handleList);
  app.get("/api/vaults/:address", route((q, s) => handleVault(q, s, env, chain)));
  app.get("/api/vaults/:address/payments", route((q, s) => handlePayments(q, s, env)));
  app.post("/api/vaults/:address/spend", route((q, s) => handleSpend(q, s, env, chain)));
  app.post("/api/vaults/:address/revoke", route((q, s) => handleRevoke(q, s, env, chain)));
  app.post("/api/demo/pay", route((q, s) => handleDemoPay(q, s, env, chain)));
}
