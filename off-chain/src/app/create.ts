import { addWitnesses, resolveTxHash, type BuiltTx, type UTxO } from "@meshsdk/core";
import type { Express, Request, Response } from "express";

import {
  buildCreatePlan,
  buildFund,
  buildPermissions,
  buildSeedSplit,
  buildSettings,
  buildWalletMint,
  outputOfBuild,
  scriptsFor,
  type UnsignedTx,
  type VaultDraft,
} from "../glasswing/build.js";
import { readSettingsUtxo, readVaultChain } from "../glasswing/read.js";
import type { OutRef } from "../glasswing/protocol.js";
import type { AppChain } from "./chain.js";
import {
  buildDraft,
  decodeDraft,
  encodeDraft,
  toVaultDraft,
  type DraftJson,
} from "./drafts.js";
import type { AppEnv } from "./env.js";
import { HttpError, route } from "./http.js";
import { upsertVault } from "./store.js";

/**
 * The create wizard: a draft, then one request that answers with every unsigned
 * transaction the vault needs, and one submit endpoint. The build resolves its
 * inputs from the chain, so the client only carries the draft and cannot make
 * the server build against a state it chose.
 *
 * `POST /api/vaults/create` is what the dashboard calls: two transactions, the
 * settings script and then the vault NFT with its spenders and the deposit.
 * The four single step routes stay for the devnet harness and as a fallback.
 */

const SETTLEMENT_TIMEOUT_MS = 90_000;
const POLL_MS = 2_000;
const MIN_SEED_LOVELACE = 5_000_000n;
/** A collateral input must hold at least this much; the node refuses less. */
const MIN_COLLATERAL_LOVELACE = 5_000_000n;
/** Deposit, agent fee and fee headroom the paying UTxOs must still cover. */
const CREATE_FUNDING_LOVELACE = 38_000_000n;


/**
 * Builds this process made whose transaction the chain has not indexed yet.
 *
 * A step can be built against these before its predecessor confirms, which is
 * what lets the wallet sign all four without waiting for four blocks. They are
 * only ever this server's own builds: a step never trusts a transaction it did
 * not make, and a restart forgets them, so the flow falls back to reading the
 * chain and waiting as it did before.
 */
const PENDING_TTL_MS = 15 * 60_000;
const pendingByKey = new Map<string, { built: BuiltTx; at: number }>();

function remember(key: string, built: BuiltTx): void {
  const cutoff = Date.now() - PENDING_TTL_MS;
  for (const [other, entry] of pendingByKey) {
    if (entry.at < cutoff) pendingByKey.delete(other);
  }
  pendingByKey.set(key, { built, at: Date.now() });
}

function recall(key: string): BuiltTx | null {
  const entry = pendingByKey.get(key);
  if (!entry || entry.at < Date.now() - PENDING_TTL_MS) return null;
  return entry.built;
}

type TxView = {
  cbor: string;
  hash: string;
  purpose: string;
  summary: string;
};

function view(tx: UnsignedTx, purpose: string, summary: string): TxView {
  return { cbor: tx.cbor, hash: tx.txHash, purpose, summary };
}

function outrefOf(utxo: UTxO): OutRef {
  return { txHash: utxo.input.txHash, outputIndex: utxo.input.outputIndex };
}

function keyOf(ref: OutRef): string {
  return `${ref.txHash}#${ref.outputIndex}`;
}

function lovelaceOf(utxo: UTxO): bigint {
  const entry = utxo.output.amount.find((asset) => asset.unit === "lovelace");
  return BigInt(entry?.quantity ?? "0");
}

function unitOf(draft: { config: { assetPolicy: string; assetName: string } }): string {
  return draft.config.assetPolicy + draft.config.assetName;
}

async function unspentAda(
  chain: AppChain,
  address: string,
  ref: OutRef,
): Promise<UTxO | null> {
  const utxos = await chain.provider.fetchAddressUTxOs(address);
  return (
    utxos.find(
      (utxo) =>
        utxo.input.txHash === ref.txHash &&
        utxo.input.outputIndex === ref.outputIndex,
    ) ?? null
  );
}

/** The wallet seed can be consumed as a fee input by the settings step. */
async function freshAdaSeed(
  chain: AppChain,
  address: string,
  exclude: Set<string>,
): Promise<UTxO | null> {
  const utxos = await chain.provider.fetchAddressUTxOs(address);
  return (
    utxos
      .filter(
        (utxo) =>
          !exclude.has(`${utxo.input.txHash}#${utxo.input.outputIndex}`) &&
          utxo.output.amount.every((asset) => asset.unit === "lovelace") &&
          lovelaceOf(utxo) >= MIN_SEED_LOVELACE,
      )
      .sort((a, b) => (lovelaceOf(a) < lovelaceOf(b) ? -1 : 1))[0] ?? null
  );
}

/** One read: has the provider indexed this transaction or an output of it? */
async function isIndexed(
  chain: AppChain,
  txHash: string,
  address: string | null,
): Promise<boolean> {
  if (address) {
    const utxos = await chain.provider.fetchAddressUTxOs(address);
    if (utxos.some((utxo) => utxo.input.txHash === txHash)) return true;
  }
  try {
    return Boolean(await chain.provider.fetchTxInfo(txHash));
  } catch {
    return false;
  }
}

/** Holds the request open for `wait: true` callers, such as the e2e harness. */
async function confirmTx(
  chain: AppChain,
  txHash: string,
  address: string | null,
): Promise<boolean> {
  const deadline = Date.now() + SETTLEMENT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (await isIndexed(chain, txHash, address)) return true;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  return false;
}

async function handleDraft(
  request: Request,
  response: Response,
  env: AppEnv,
  chain: AppChain,
): Promise<void> {
  const input = (request.body ?? {}) as Record<string, unknown>;
  const adminAddress = input.adminAddress;
  if (typeof adminAddress !== "string") {
    throw new HttpError(400, "invalid_request", "adminAddress is required");
  }
  const utxos = await chain.provider.fetchAddressUTxOs(adminAddress);
  response.json({ draft: encodeDraft(buildDraft(input, env, utxos)) });
}

async function handleSettings(
  request: Request,
  response: Response,
  env: AppEnv,
  chain: AppChain,
): Promise<void> {
  const json = decodeDraft(request.body?.draft);
  const draft = toVaultDraft(json, env);
  const seed = await unspentAda(chain, draft.adminAddress, json.seeds.settings);
  if (!seed) {
    // A retry after a lost response: the seed is spent because this step's own
    // transaction landed. Report the step as done so the wizard moves on.
    const scripts = scriptsFor(draft);
    const existing = await readSettingsUtxo(
      chain.provider,
      scripts.settingsAddress,
      scripts.settingsUnit,
    );
    if (existing) {
      response.json({ draft: encodeDraft(json), tx: null, completed: true });
      return;
    }
    throw new HttpError(409, "stale_draft", "The seed UTxO has been spent; request a new draft");
  }
  const tx = await buildSettings(chain, draft, seed);
  remember(scriptsFor(draft).settingsUnit, tx.built);
  response.json({
    draft: encodeDraft(json),
    tx: view(tx, "settings", "Launch the settings script"),
  });
}

async function handleWallet(
  request: Request,
  response: Response,
  env: AppEnv,
  chain: AppChain,
): Promise<void> {
  let json: DraftJson = decodeDraft(request.body?.draft);
  let draft = toVaultDraft(json, env);
  const scripts = scriptsFor(draft);
  const settings = await readSettingsUtxo(
    chain.provider,
    scripts.settingsAddress,
    scripts.settingsUnit,
  );
  const pendingSettings = settings ? null : recall(scripts.settingsUnit);
  if (!settings && !pendingSettings) {
    throw new HttpError(409, "previous_step_unconfirmed", "The settings script is not on chain yet");
  }

  let seed = await unspentAda(chain, draft.adminAddress, json.seeds.wallet);
  if (!seed) {
    const replacement = await freshAdaSeed(
      chain,
      draft.adminAddress,
      new Set([keyOf(json.seeds.settings)]),
    );
    if (!replacement) {
      throw new HttpError(
        400,
        "invalid_request",
        "The wallet seed was spent and no replacement ADA UTxO is available",
      );
    }
    seed = replacement;
    json = { ...json, seeds: { ...json.seeds, wallet: outrefOf(seed) } };
    draft = toVaultDraft(json, env);
  }

  const finalScripts = scriptsFor(draft);
  const tx = await buildWalletMint(chain, draft, seed, pendingSettings ?? undefined);
  // The permissions step spends this build's vault output, whether or not the
  // chain has indexed it yet.
  remember(finalScripts.address, tx.built);
  upsertVault({
    address: finalScripts.address,
    nftUnit: finalScripts.nftUnit,
    draft: json,
    createdAt: new Date().toISOString(),
  });
  response.json({
    draft: encodeDraft(json),
    tx: view(tx, "wallet", "Mint the vault NFT"),
    address: finalScripts.address,
  });
}

async function handlePermissions(
  request: Request,
  response: Response,
  env: AppEnv,
  chain: AppChain,
): Promise<void> {
  const json = decodeDraft(request.body?.draft);
  const draft = toVaultDraft(json, env);
  const scripts = scriptsFor(draft);
  const state = await readVaultChain(chain.provider, scripts.address, unitOf(draft));
  const pending = state ? null : recall(scripts.address);
  const walletUtxo = state?.utxo ?? (pending ? outputOfBuild(pending, scripts.address) : null);
  if (!walletUtxo) {
    throw new HttpError(409, "previous_step_unconfirmed", "The vault NFT is not on chain yet");
  }
  const tx = await buildPermissions(chain, draft, walletUtxo, pending ?? undefined);
  remember(scripts.address, tx.built);
  response.json({
    draft: encodeDraft(json),
    tx: view(tx, "permissions", "Install the three spenders"),
  });
}

async function handleFund(
  request: Request,
  response: Response,
  env: AppEnv,
  chain: AppChain,
): Promise<void> {
  const json = decodeDraft(request.body?.draft);
  const draft = toVaultDraft(json, env);
  const scripts = scriptsFor(draft);
  const state = await readVaultChain(chain.provider, scripts.address, unitOf(draft));
  const pending = state ? null : recall(scripts.address);
  const walletUtxo = state?.utxo ?? (pending ? outputOfBuild(pending, scripts.address) : null);
  if (!walletUtxo) {
    throw new HttpError(409, "previous_step_unconfirmed", "The vault is not on chain yet");
  }
  const tx = await buildFund(chain, draft, walletUtxo, state?.period ?? null, pending ?? undefined);
  remember(scripts.address, tx.built);
  // A rebuild after a lost request restores an index entry the process lost.
  upsertVault({
    address: scripts.address,
    nftUnit: scripts.nftUnit,
    draft: json,
    createdAt: new Date().toISOString(),
  });
  response.json({
    draft: encodeDraft(json),
    tx: view(tx, "fund", "Deposit ADA and USDM into the vault"),
  });
}

/**
 * The UTxO the create transaction puts up as collateral: the smallest one that
 * leaves enough ADA behind to pay the deposit, the agent fee and the fees.
 *
 * The coin selection never takes it, so a wallet with one large UTxO and no
 * spare one is refused here with a clear message instead of a node error.
 */
function pickCollateral(utxos: UTxO[], exclude: Set<string>): UTxO | null {
  const spendable = utxos.filter((utxo) => !exclude.has(keyOf(outrefOf(utxo))));
  const candidates = spendable
    .filter((utxo) => lovelaceOf(utxo) >= MIN_COLLATERAL_LOVELACE)
    .sort((a, b) => (lovelaceOf(a) < lovelaceOf(b) ? -1 : 1));
  for (const candidate of candidates) {
    const remaining = spendable
      .filter((utxo) => keyOf(outrefOf(utxo)) !== keyOf(outrefOf(candidate)))
      .reduce((sum, utxo) => sum + lovelaceOf(utxo), 0n);
    if (remaining >= CREATE_FUNDING_LOVELACE) return candidate;
  }
  return null;
}

/**
 * The create as two transactions, built from one chain read: launch the
 * settings script, then mint the vault with its spenders and its deposit.
 * A retry after a lost response reports the vault instead of failing.
 */
async function handleCreate(
  request: Request,
  response: Response,
  env: AppEnv,
  chain: AppChain,
): Promise<void> {
  const json = decodeDraft(request.body?.draft);
  const draft: VaultDraft = toVaultDraft(json, env);
  const scripts = scriptsFor(draft);
  const utxos = await chain.provider.fetchAddressUTxOs(draft.adminAddress);
  const byRef = new Map(utxos.map((utxo) => [keyOf(outrefOf(utxo)), utxo]));
  const settingsSeed = byRef.get(keyOf(json.seeds.settings));
  const walletSeed = byRef.get(keyOf(json.seeds.wallet));

  if (!settingsSeed || !walletSeed) {
    const existing = await readVaultChain(chain.provider, scripts.address, unitOf(draft));
    if (existing) {
      response.json({
        draft: encodeDraft(json),
        txs: [],
        address: scripts.address,
        completed: true,
      });
      return;
    }
    throw new HttpError(409, "stale_draft", "A seed UTxO was spent; start a new draft");
  }

  const collateralUtxo = pickCollateral(
    utxos,
    new Set([keyOf(outrefOf(settingsSeed)), keyOf(outrefOf(walletSeed))]),
  );
  if (!collateralUtxo) {
    throw new HttpError(
      400,
      "insufficient_seeds",
      "This wallet has no ADA UTxO it can spare as collateral. Make the three clean UTxOs first; they fund the two seeds and the collateral.",
    );
  }

  const plan = await buildCreatePlan(
    chain,
    draft,
    { settings: settingsSeed, wallet: walletSeed },
    collateralUtxo,
  );
  upsertVault({
    address: plan.address,
    nftUnit: scripts.nftUnit,
    draft: json,
    createdAt: new Date().toISOString(),
  });
  response.json({
    draft: encodeDraft(json),
    txs: plan.txs.map((tx) => view(tx, "create", "Create the vault")),
    address: plan.address,
  });
}

/** A node refusal: the transaction can never be in a block. */
const REFUSAL_MARKS = [
  "evaluation failed",
  "script failed",
  "badinputsutxo",
  "input is spent",
  "value not conserved",
  "outside validity",
  "outsidevalidityinterval",
  "missing script",
  "missingtxin",
  "utxow",
  "ppviewhash",
  "outputtoosmall",
  "malformed",
  "already in mempool",
  "mempool is full",
  "native script",
];

export function isRefusal(message: string): boolean {
  const lower = message.toLowerCase();
  return REFUSAL_MARKS.some((mark) => lower.includes(mark));
}

/**
 * A child transaction can name an input the node has not received yet, because
 * its parent is still travelling between nodes. The signed bytes stay valid, so
 * the same transaction is sent again a few seconds later.
 */
const RETRY_MARKS = ["badinputsutxo", "input is spent", "missingtxin", "unknown input"];
const SUBMIT_RETRIES = 6;
const SUBMIT_RETRY_MS = 7_000;

export function isRetryableRefusal(message: string): boolean {
  const lower = message.toLowerCase();
  return RETRY_MARKS.some((mark) => lower.includes(mark));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * A signed transaction the server accepted and is sending. The HTTP answer is
 * immediate: a proxy in front of this process cuts a slow request, and a cut
 * request looks like a lost transaction when it was never sent at all.
 */
type Queued = {
  signed: string;
  address: string | null;
  state: "sending" | "sent" | "failed";
  message: string | null;
  at: number;
};

const QUEUE_TTL_MS = 15 * 60_000;
const queuedByHash = new Map<string, Queued>();

/**
 * Sends the signed transaction. The create steps spend each other's outputs, so
 * a step that arrives before its parent is refused with an unknown input: wait
 * for the parent, then send the very same bytes again.
 */
async function submitWithRetry(
  chain: AppChain,
  signed: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  let message = "";
  for (let attempt = 0; attempt <= SUBMIT_RETRIES; attempt += 1) {
    try {
      await chain.provider.submitTx(signed);
      return { ok: true };
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
      if (!isRetryableRefusal(message) || attempt === SUBMIT_RETRIES) break;
      await sleep(SUBMIT_RETRY_MS);
    }
  }
  return { ok: false, message };
}

async function handleSubmit(
  request: Request,
  response: Response,
  chain: AppChain,
): Promise<void> {
  const body = (request.body ?? {}) as Record<string, unknown>;
  const cbor = body.cbor;
  if (typeof cbor !== "string" || !/^[0-9a-f]+$/i.test(cbor)) {
    throw new HttpError(400, "invalid_request", "cbor must be transaction hex");
  }
  // A CIP-30 signer returns a witness set, a CBOR map. A page loaded before the
  // witness-set change sends it as the transaction, and the parse fails with a
  // CBOR type error. Name the real cause so a reload fixes it.
  // CBOR major type: the top three bits of the first byte.
  if (Number.parseInt(cbor.slice(0, 2), 16) >> 5 === 5) {
    throw new HttpError(
      400,
      "stale_client",
      "This page is out of date. Reload the app, then start a new draft.",
    );
  }
  let address: string | null = null;
  if (body.address !== undefined) {
    if (typeof body.address !== "string" || !body.address.startsWith("addr_test1")) {
      throw new HttpError(400, "invalid_request", "address must be a testnet address");
    }
    address = body.address;
  }
  // CIP-30 returns a witness set, not a signed transaction. Wallets disagree:
  // some return the full transaction, others the bare witness set. The client
  // sends the unsigned transaction plus any witness sets it got.
  const witnesses = body.witnesses;
  if (witnesses !== undefined) {
    if (
      !Array.isArray(witnesses) ||
      witnesses.some((entry) => typeof entry !== "string" || !/^[0-9a-f]+$/i.test(entry))
    ) {
      throw new HttpError(400, "invalid_request", "witnesses must be hex encoded sets");
    }
  }
  const signed =
    Array.isArray(witnesses) && witnesses.length > 0
      ? await addWitnesses(cbor, ...(witnesses as string[]))
      : cbor;
  const txHash = resolveTxHash(signed);
  // `wait: false` is the parking lot for the browser: the send runs behind the
  // response, so no proxy timeout can hide whether it happened. /api/tx/status
  // reports the outcome.
  if (body.wait === false) {
    const cutoff = Date.now() - QUEUE_TTL_MS;
    for (const [hash, entry] of queuedByHash) {
      if (entry.at < cutoff) queuedByHash.delete(hash);
    }
    const entry: Queued = {
      signed,
      address,
      state: "sending",
      message: null,
      at: Date.now(),
    };
    queuedByHash.set(txHash, entry);
    void submitWithRetry(chain, signed).then((sent) => {
      if (sent.ok) {
        entry.state = "sent";
        return;
      }
      entry.state = "failed";
      entry.message = sent.message.slice(0, 300);
    });
    response.json({ txHash, confirmed: false, queued: true });
    return;
  }
  const sent = await submitWithRetry(chain, signed);
  if (!sent.ok) {
    const message = sent.message;
    // A refusal is final: the client must not poll for a transaction the node
    // will never hold. Anything else (a timeout, a provider 5xx) may still have
    // reached the network, so the client checks the hash instead.
    if (isRefusal(message)) {
      throw new HttpError(502, "chain_rejected", message.slice(0, 300));
    }
    throw new HttpError(503, "chain_unavailable", message.slice(0, 300));
  }
  if (!(await confirmTx(chain, txHash, address))) {
    throw new HttpError(
      504,
      "settlement_timeout",
      `Broadcast ${txHash} but no inclusion within 90 seconds`,
    );
  }
  response.json({ txHash, confirmed: true });
}

/** Polls one broadcast transaction until the chain indexes it. */
async function handleTxStatus(
  request: Request,
  response: Response,
  chain: AppChain,
): Promise<void> {
  const body = (request.body ?? {}) as Record<string, unknown>;
  if (typeof body.txHash !== "string" || !/^[0-9a-f]{64}$/i.test(body.txHash)) {
    throw new HttpError(400, "invalid_request", "txHash must be a 64 character hex hash");
  }
  if (body.address !== undefined && typeof body.address !== "string") {
    throw new HttpError(400, "invalid_request", "address must be a string");
  }
  const queued = queuedByHash.get(body.txHash);
  // A send this process is still retrying, or has given up on. A refusal is
  // final, so the client stops instead of waiting for a block that cannot come.
  if (queued?.state === "failed") {
    // The send is over: the node refused it, or the retries ran out while the
    // parent was still missing. Either way no block will hold it.
    response.json({
      txHash: body.txHash,
      confirmed: false,
      failed: queued.message ?? "the transaction was not accepted by the node",
    });
    return;
  }
  // One read. The client polls, because a long hold is what a proxy cuts.
  const confirmed = await isIndexed(chain, body.txHash, (body.address as string) ?? null);
  if (confirmed && queued) queuedByHash.delete(body.txHash);
  response.json({ txHash: body.txHash, confirmed, failed: null });
}

/** Two pure ADA outputs, so a wallet with no seeds can still create a vault. */
async function handleSeeds(
  request: Request,
  response: Response,
  chain: AppChain,
): Promise<void> {
  const adminAddress = request.body?.adminAddress;
  if (typeof adminAddress !== "string" || !adminAddress.startsWith("addr")) {
    throw new HttpError(400, "invalid_request", "adminAddress must be a Cardano address");
  }
  const tx = await buildSeedSplit(chain, adminAddress);
  response.json({ tx: view(tx, "seeds", "Split two ADA UTxOs for the seeds") });
}

export function registerCreateRoutes(app: Express, env: AppEnv, chain: AppChain): void {
  app.post("/api/vaults/draft", route((q, s) => handleDraft(q, s, env, chain)));
  app.post("/api/vaults/seeds", route((q, s) => handleSeeds(q, s, chain)));
  app.post("/api/vaults/create", route((q, s) => handleCreate(q, s, env, chain)));
  app.post("/api/vaults/create/settings", route((q, s) => handleSettings(q, s, env, chain)));
  app.post("/api/vaults/create/wallet", route((q, s) => handleWallet(q, s, env, chain)));
  app.post("/api/vaults/create/permissions", route((q, s) => handlePermissions(q, s, env, chain)));
  app.post("/api/vaults/create/fund", route((q, s) => handleFund(q, s, env, chain)));
  app.post("/api/tx/submit", route((q, s) => handleSubmit(q, s, chain)));
  app.post("/api/tx/status", route((q, s) => handleTxStatus(q, s, chain)));
}
