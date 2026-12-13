import { randomUUID } from "node:crypto";

import type { Express, Request, Response } from "express";

import { buildSpend, scriptsFor } from "../glasswing/build.js";
import { readSettingsUtxo, readVaultChain } from "../glasswing/read.js";
import {
  decodeHeader,
  encodeHeader,
  type PaymentPayload,
  type PaymentRequired,
  type PaymentRequirement,
  type SettlementResponse,
} from "../x402/wire.js";
import type { AppChain } from "./chain.js";
import { DEMO_X402_NETWORK, demoDraft, signWithDemoKey } from "./demoVault.js";
import { MERCHANT_PATH } from "./demoMerchant.js";
import { formatUsdm } from "./drafts.js";
import type { AppEnv } from "./env.js";
import { HttpError, route } from "./http.js";

/**
 * The judge page chat. A message names a paid resource; this process asks that
 * resource for its 402 price, builds and signs the vault payment, and hands the
 * signed transaction to the merchant. The merchant broadcasts it and serves the
 * file only after inclusion. Every limit is the judge vault's own policy.
 */

const MESSAGE_MAX_CHARS = 400;
const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/i;
const FETCH_TIMEOUT_MS = 15_000;
const JOB_TTL_MS = 10 * 60_000;

export type ChatQuote = {
  url: string;
  description: string;
  amountUsdm: string;
  payTo: string;
  network: string;
};

export type ChatDelivery = {
  body: string;
  txHash: string;
  explorerUrl: string | null;
};

export type ChatJob = {
  state: "running" | "bought" | "refused" | "failed";
  quote: ChatQuote | null;
  reply: string | null;
  delivery: ChatDelivery | null;
  expiresAt: number;
};

const jobs = new Map<string, ChatJob>();

/** A message without a link cannot start a purchase; answer in the chat. */
const NO_LINK_REPLY =
  "Send me the link of the report you want. I will read its 402 price and pay " +
  "from the vault if it is inside the caps.";

function extractUrl(message: string): string | null {
  const found = URL_PATTERN.exec(message);
  if (!found) return null;
  return found[0].replace(/[.,;:!?)]+$/, "");
}

/** The demo endpoint must not become a probe for this network's own services. */
function isPublicUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || host === "0.0.0.0") {
    return false;
  }
  if (host === "::1" || host.startsWith("[")) return false;
  const octets = host.split(".").map(Number);
  if (octets.length === 4 && octets.every(Number.isInteger)) {
    const [a, b] = octets;
    if (a === 10 || a === 127) return false;
    if (a === 192 && b === 168) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 169 && b === 254) return false;
  }
  return true;
}

/**
 * This process buys from its own merchant over loopback. The public host sits
 * behind a proxy that answers the server's own call with an empty 520, so the
 * call never leaves the machine. A stranger's link is fetched as given.
 */
function fetchTarget(url: string, env: AppEnv): string {
  const parsed = new URL(url);
  if (parsed.pathname !== MERCHANT_PATH) return url;
  return `http://127.0.0.1:${env.port}${MERCHANT_PATH}`;
}

function toQuote(
  required: PaymentRequired,
  accepted: PaymentRequirement,
): ChatQuote {
  return {
    url: required.resource.url,
    description: required.resource.description || required.resource.url,
    amountUsdm: formatUsdm(BigInt(accepted.amount)),
    payTo: accepted.payTo,
    network: accepted.network,
  };
}

async function readChallenge(
  url: string,
  network: string,
): Promise<{ required: PaymentRequired; accepted: PaymentRequirement }> {
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (response.status !== 402) {
    throw new Error(
      `That link answered ${response.status}. A paid resource answers 402 with a price.`,
    );
  }
  const header = response.headers.get("PAYMENT-REQUIRED");
  if (!header) {
    throw new Error("The 402 carried no PAYMENT-REQUIRED header.");
  }
  const required = decodeHeader<PaymentRequired>(header);
  const accepted = required.accepts.find((a) => a.network === network);
  if (!accepted) {
    throw new Error(`The merchant does not accept ${network}.`);
  }
  const nonce = accepted.extra?.challengeNonce;
  if (typeof nonce !== "string") {
    throw new Error("The 402 challenge carries no nonce.");
  }
  return { required, accepted };
}

function failure(job: ChatJob, error: unknown): void {
  job.state = "failed";
  job.reply = error instanceof Error ? error.message : String(error);
}

/**
 * Give the signed payment to the merchant. It broadcasts the transaction, waits
 * for it to land, and only then serves the resource, so a 200 here is paid.
 */
async function handOver(
  url: string,
  required: PaymentRequired,
  accepted: PaymentRequirement,
  signed: string,
): Promise<{ status: number; text: string; receipt: SettlementResponse | null }> {
  const payload: PaymentPayload = {
    x402Version: 2,
    resource: required.resource,
    accepted,
    payload: {
      transaction: Buffer.from(signed, "hex").toString("base64"),
      nonce: String(accepted.extra?.challengeNonce ?? ""),
    },
  };
  const response = await fetch(url, {
    headers: { "PAYMENT-SIGNATURE": encodeHeader(payload) },
  });
  const text = await response.text();
  console.log(
    `[demo.chat] merchant answered ${response.status} ${text.slice(0, 160)}`,
  );
  const receiptHeader = response.headers.get("PAYMENT-RESPONSE");
  const receipt = receiptHeader
    ? decodeHeader<SettlementResponse>(receiptHeader)
    : null;
  return { status: response.status, text, receipt };
}

/**
 * Buy the resource for the demo vault. The server checks the vault policy
 * before it signs, so a stranger or an over cap price stops here, and the chain
 * checks the same rules again.
 */
async function buy(
  url: string,
  job: ChatJob,
  env: AppEnv,
  chain: AppChain,
): Promise<void> {
  const { draft, address } = demoDraft(env);
  const target = fetchTarget(url, env);
  const { required, accepted } = await readChallenge(target, DEMO_X402_NETWORK);
  job.quote = { ...toQuote(required, accepted), url };

  const allowlist = draft.config.allowlist;
  if (!allowlist.some((entry) => entry === accepted.payTo)) {
    job.state = "refused";
    job.reply =
      "That merchant is not on this vault's allowlist. The vault pays only the " +
      "addresses its owner approved.";
    return;
  }
  const amount = BigInt(accepted.amount);
  if (amount > draft.config.perPaymentMax) {
    job.state = "refused";
    job.reply = `The price ${formatUsdm(amount)} USDM is above the per payment cap.`;
    return;
  }

  const unit = draft.config.assetPolicy + draft.config.assetName;
  const state = await readVaultChain(chain.provider, address, unit);
  if (!state) throw new Error("The judge vault is empty or closed.");
  const scripts = scriptsFor(draft);
  const settings = await readSettingsUtxo(
    chain.provider,
    scripts.settingsAddress,
    scripts.settingsUnit,
  );
  if (!settings) throw new Error("The demo settings UTxO could not be read.");

  const built = await buildSpend(chain, draft, state, settings, {
    payTo: accepted.payTo,
    amount,
  });
  const signed = await signWithDemoKey(env, built.cbor);
  const handed = await handOver(target, required, accepted, signed);
  if (handed.status !== 200) {
    job.state = "refused";
    job.reply = `The merchant refused the payment (HTTP ${handed.status}): ${handed.text.slice(0, 200)}`;
    return;
  }
  const txHash = handed.receipt?.transaction || built.txHash;
  job.state = "bought";
  job.delivery = {
    body: handed.text,
    txHash,
    explorerUrl: env.explorerBase
      ? `${env.explorerBase}/transaction/${txHash}`
      : null,
  };
}

async function runJob(
  id: string,
  url: string,
  env: AppEnv,
  chain: AppChain,
): Promise<void> {
  const job = jobs.get(id);
  if (!job) return;
  try {
    await buy(url, job, env, chain);
  } catch (error) {
    failure(job, error);
  }
  job.expiresAt = Date.now() + JOB_TTL_MS;
}

function pruneJobs(): void {
  const now = Date.now();
  for (const [id, job] of jobs) {
    if (job.expiresAt <= now) jobs.delete(id);
  }
}

/** POST starts a purchase and answers at once; the ledger wait can take a minute. */
async function handleChat(
  request: Request,
  response: Response,
  env: AppEnv,
  chain: AppChain,
): Promise<void> {
  const message = String((request.body as { message?: unknown } | null)?.message ?? "");
  if (message.trim() === "") {
    throw new HttpError(400, "invalid_request", "The message is empty");
  }
  if (message.length > MESSAGE_MAX_CHARS) {
    throw new HttpError(400, "invalid_request", "The message is too long");
  }
  const url = extractUrl(message);
  if (url === null || !isPublicUrl(url)) {
    response.json({ state: "need_link", reply: NO_LINK_REPLY });
    return;
  }

  pruneJobs();
  const id = randomUUID();
  const job: ChatJob = {
    state: "running",
    quote: null,
    reply: null,
    delivery: null,
    expiresAt: Date.now() + JOB_TTL_MS,
  };
  jobs.set(id, job);
  void runJob(id, url, env, chain);
  response.status(202).json({ state: "running", id });
}

function handleJob(request: Request, response: Response): void {
  const job = jobs.get(String(request.params.id ?? ""));
  if (!job) {
    throw new HttpError(404, "job_not_found", "This chat job is gone");
  }
  const { state, quote, reply, delivery } = job;
  response.json({ state, quote, reply, delivery });
}

export function registerDemoRoutes(
  app: Express,
  env: AppEnv,
  chain: AppChain,
): void {
  app.post("/api/demo/chat", route((q, s) => handleChat(q, s, env, chain)));
  app.get("/api/demo/chat/:id", route((q, s) => Promise.resolve(handleJob(q, s))));
}
