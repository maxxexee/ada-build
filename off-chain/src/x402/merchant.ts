import { randomBytes } from "node:crypto";
import { once } from "node:events";
import type { Server } from "node:http";

import express, { type Express, type Request, type Response } from "express";
import { resolveTxHash } from "@meshsdk/core";

import type { ChainProvider } from "../node.js";
import {
  decodeHeader,
  encodeHeader,
  toMeshUnit,
  type PaymentPayload,
  type PaymentRequired,
  type PaymentRequirement,
  type SettlementResponse,
} from "./wire.js";

/**
 * A paid resource server that settles Cardano payments itself. The stock
 * facilitator rejects transactions with script inputs and withdrawals, which
 * every policy-vault payment has, so the merchant verifies and broadcasts the
 * signed transaction directly. Nothing is served before inclusion. Each 402
 * carries a single-use nonce bound to this resource; a transaction is settled
 * once, so neither a nonce nor a broadcast transaction can buy twice.
 */

/** What a merchant sells: a priced resource and the address that gets paid. */
export type MerchantSale = {
  provider: ChainProvider;
  network: string;
  payTo: string;
  /** x402 asset form: policyId.assetNameHex. */
  asset: string;
  price: bigint;
  resource: { title: string; body: string };
};

export type MerchantConfig = MerchantSale & { port: number };

export type Merchant = {
  app: Express;
  server: Server;
  url: string;
  close: () => Promise<void>;
};

type TxInfoLike = {
  inputs?: Array<{
    tx_hash?: string;
    output_index?: number;
    txHash?: string;
    outputIndex?: number;
  }>;
};

/** Nonces this mount issued, and transactions it already settled. */
type Ledger = {
  challenges: Map<string, Challenge>;
  settled: Set<string>;
};

/** A nonce is valid for ten minutes, once, on the URL it was issued for. */
type Challenge = { resourceUrl: string; expiresAt: number; used: boolean };

const SETTLEMENT_TIMEOUT_MS = 90_000;
const POLL_MS = 2_000;
const CHALLENGE_TTL_MS = 10 * 60 * 1000;
const ZERO_CONFIRMATIONS = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForTx(
  provider: ChainProvider,
  txHash: string,
): Promise<TxInfoLike> {
  const deadline = Date.now() + SETTLEMENT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      const info = (await provider.fetchTxInfo(txHash)) as TxInfoLike;
      if (info) return info;
    } catch {
      // Not indexed yet; keep polling until the deadline.
    }
    await sleep(POLL_MS);
  }
  throw new Error("settlement_timeout");
}

async function paidOutputExists(
  provider: ChainProvider,
  sale: Pick<MerchantSale, "payTo" | "asset" | "price">,
  txHash: string,
): Promise<boolean> {
  const utxos = await provider.fetchAddressUTxOs(sale.payTo);
  const unit = toMeshUnit(sale.asset);
  return utxos.some(
    (utxo) =>
      utxo.input.txHash === txHash &&
      utxo.output.amount.some(
        (asset) => asset.unit === unit && BigInt(asset.quantity) >= sale.price,
      ),
  );
}

function requirementOf(
  sale: MerchantSale,
  extra: PaymentRequirement["extra"],
): PaymentRequirement {
  return {
    scheme: "exact",
    network: sale.network,
    amount: sale.price.toString(),
    asset: sale.asset,
    payTo: sale.payTo,
    maxTimeoutSeconds: 600,
    extra,
  };
}

function issueChallenge(
  sale: MerchantSale,
  ledger: Ledger,
  resourceUrl: string,
): PaymentRequired {
  const now = Date.now();
  for (const [nonce, challenge] of ledger.challenges) {
    if (challenge.expiresAt <= now) ledger.challenges.delete(nonce);
  }
  const nonce = randomBytes(16).toString("hex");
  ledger.challenges.set(nonce, {
    resourceUrl,
    expiresAt: now + CHALLENGE_TTL_MS,
    used: false,
  });
  const extra = {
    assetTransferMethod: "default" as const,
    confirmationPolicy: { l1Confirmations: ZERO_CONFIRMATIONS },
    challengeNonce: nonce,
  };
  return {
    x402Version: 2,
    error: "PAYMENT-SIGNATURE header is required",
    resource: {
      url: resourceUrl,
      description: sale.resource.title,
      mimeType: "application/json",
    },
    accepts: [requirementOf(sale, extra)],
  };
}

/**
 * Check the payload against this mount's price and its open challenges, then
 * broadcast. Returns the settled transaction hash.
 */
async function settlePayment(
  sale: MerchantSale,
  ledger: Ledger,
  payload: PaymentPayload,
): Promise<string> {
  const accepted = payload.accepted;
  if (
    accepted.network !== sale.network ||
    accepted.payTo !== sale.payTo ||
    accepted.asset !== sale.asset ||
    accepted.amount !== sale.price.toString()
  ) {
    throw new Error("requirements_mismatch");
  }

  // Consume the challenge before any await, so two requests that carry the
  // same nonce cannot both reach submission.
  const nonce = payload.payload.nonce;
  const issued = ledger.challenges.get(nonce);
  if (!issued) throw new Error("unknown_nonce");
  if (issued.used) throw new Error("nonce_already_used");
  if (issued.expiresAt <= Date.now()) throw new Error("nonce_expired");
  if (accepted.extra?.challengeNonce !== nonce) {
    throw new Error("challenge_mismatch");
  }
  if (issued.resourceUrl !== payload.resource?.url) {
    throw new Error("challenge_resource_mismatch");
  }
  issued.used = true;

  const cbor = Buffer.from(payload.payload.transaction, "base64").toString("hex");
  const txHash = resolveTxHash(cbor);
  // The signed transaction is public once broadcast and its paid output stays
  // on chain, so a second challenge must not accept it again.
  if (ledger.settled.has(txHash)) throw new Error("transaction_already_settled");

  await sale.provider.submitTx(cbor);
  await waitForTx(sale.provider, txHash);
  if (!(await paidOutputExists(sale.provider, sale, txHash))) {
    throw new Error("payment_output_missing");
  }
  ledger.settled.add(txHash);
  return txHash;
}

function reject(response: Response, sale: MerchantSale, error: unknown): void {
  const reason = error instanceof Error ? error.message : String(error);
  console.error(`[merchant] rejected: ${reason}`);
  response
    .status(402)
    .set(
      "PAYMENT-RESPONSE",
      encodeHeader({
        success: false,
        network: sale.network,
        transaction: "",
        errorReason: reason,
      }),
    )
    .json({ error: reason });
}

function serve(response: Response, sale: MerchantSale, txHash: string): void {
  const receipt: SettlementResponse = {
    success: true,
    network: sale.network,
    transaction: txHash,
    extra: { status: "confirmed" },
  };
  response.set("PAYMENT-RESPONSE", encodeHeader(receipt)).json(sale.resource);
}

/** The public address of the resource, taken from the request that asked for it. */
function resourceUrlOf(request: Request, path: string): string {
  return `${request.protocol}://${request.get("host") ?? "localhost"}${path}`;
}

/**
 * Mount the paid resource on an app this process already serves. The same
 * origin serves the dashboard, so a hosted demo needs no extra port and no
 * CORS round trip, unlike `createMerchant`.
 *
 * @param app Express app to attach the route to.
 * @param sale Price, asset and payee. The vault policy must allow `payTo`.
 * @param path Absolute path of the resource, for example `/premium/report`.
 */
export function mountMerchant(app: Express, sale: MerchantSale, path: string): void {
  const ledger: Ledger = { challenges: new Map(), settled: new Set() };

  // A browser buys from this endpoint, possibly cross-origin, so it has to read
  // the payment headers and send the signature.
  app.use(path, (request, response, next) => {
    response.set("Access-Control-Allow-Origin", "*");
    response.set("Access-Control-Allow-Headers", "Content-Type, PAYMENT-SIGNATURE");
    response.set("Access-Control-Expose-Headers", "PAYMENT-REQUIRED, PAYMENT-RESPONSE");
    response.set("Access-Control-Allow-Methods", "GET, OPTIONS");
    if (request.method === "OPTIONS") {
      response.sendStatus(204);
      return;
    }
    next();
  });

  app.get(path, async (request, response) => {
    const resourceUrl = resourceUrlOf(request, path);
    const header = request.header("PAYMENT-SIGNATURE");
    if (!header) {
      response
        .status(402)
        .set("PAYMENT-REQUIRED", encodeHeader(issueChallenge(sale, ledger, resourceUrl)))
        .json({ error: "payment_required" });
      return;
    }

    try {
      const txHash = await settlePayment(
        sale,
        ledger,
        decodeHeader<PaymentPayload>(header),
      );
      serve(response, sale, txHash);
    } catch (error) {
      reject(response, sale, error);
    }
  });
}

/** A standalone merchant on its own port, used by the x402 end to end test. */
export function createMerchant(config: MerchantConfig): Merchant {
  const app = express();
  mountMerchant(app, config, "/premium/report");

  app.get("/health", (_request, response) => {
    response.json({ ok: true, network: config.network });
  });

  const server = app.listen(config.port);
  return {
    app,
    server,
    url: `http://127.0.0.1:${config.port}`,
    close: async () => {
      server.close();
      await once(server, "close");
    },
  };
}
