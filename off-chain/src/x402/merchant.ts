import { randomBytes } from "node:crypto";
import { once } from "node:events";
import type { Server } from "node:http";

import express, { type Express } from "express";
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

export type MerchantConfig = {
  provider: ChainProvider;
  network: string;
  payTo: string;
  /** x402 asset form: policyId.assetNameHex. */
  asset: string;
  price: bigint;
  resource: { title: string; body: string };
  port: number;
};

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

const SETTLEMENT_TIMEOUT_MS = 90_000;
const POLL_MS = 2_000;
const CHALLENGE_TTL_MS = 10 * 60 * 1000;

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
  config: MerchantConfig,
  txHash: string,
): Promise<boolean> {
  const utxos = await provider.fetchAddressUTxOs(config.payTo);
  const unit = toMeshUnit(config.asset);
  return utxos.some(
    (utxo) =>
      utxo.input.txHash === txHash &&
      utxo.output.amount.some(
        (asset) =>
          asset.unit === unit && BigInt(asset.quantity) >= config.price,
      ),
  );
}

export function createMerchant(config: MerchantConfig): Merchant {
  const baseRequirement: PaymentRequirement = {
    scheme: "exact",
    network: config.network,
    amount: config.price.toString(),
    asset: config.asset,
    payTo: config.payTo,
    maxTimeoutSeconds: 600,
    extra: {
      assetTransferMethod: "default",
      confirmationPolicy: { l1Confirmations: 0 },
    },
  };
  const resourceUrl = `http://127.0.0.1:${config.port}/premium/report`;
  const required: PaymentRequired = {
    x402Version: 2,
    error: "PAYMENT-SIGNATURE header is required",
    resource: {
      url: resourceUrl,
      description: config.resource.title,
      mimeType: "application/json",
    },
    accepts: [baseRequirement],
  };

  // One merchant process holds its own challenges. A nonce is valid for ten
  // minutes, once, on the resource it was issued for.
  type Challenge = { resourceUrl: string; expiresAt: number; used: boolean };
  const challenges = new Map<string, Challenge>();
  const settledTx = new Set<string>();

  function pruneChallenges(): void {
    const now = Date.now();
    for (const [nonce, challenge] of challenges) {
      if (challenge.expiresAt <= now) challenges.delete(nonce);
    }
  }

  function issueChallenge(): PaymentRequired {
    pruneChallenges();
    const nonce = randomBytes(16).toString("hex");
    challenges.set(nonce, {
      resourceUrl,
      expiresAt: Date.now() + CHALLENGE_TTL_MS,
      used: false,
    });
    return {
      ...required,
      accepts: [
        {
          ...baseRequirement,
          extra: { ...baseRequirement.extra, challengeNonce: nonce },
        },
      ],
    };
  }

  const app = express();
        // A browser buys from this endpoint cross-origin, so it has to read the
        // payment headers and send the signature.
        app.use((request, response, next) => {
          response.set("Access-Control-Allow-Origin", "*");
          response.set(
            "Access-Control-Allow-Headers",
            "Content-Type, PAYMENT-SIGNATURE",
          );
          response.set(
            "Access-Control-Expose-Headers",
            "PAYMENT-REQUIRED, PAYMENT-RESPONSE",
          );
          response.set("Access-Control-Allow-Methods", "GET, OPTIONS");
          if (request.method === "OPTIONS") {
            response.sendStatus(204);
            return;
          }
          next();
        });


  app.get("/health", (_request, response) => {
    response.json({ ok: true, network: config.network });
  });

  app.get("/premium/report", async (request, response) => {
    const header = request.header("PAYMENT-SIGNATURE");
    if (!header) {
      response
        .status(402)
        .set("PAYMENT-REQUIRED", encodeHeader(issueChallenge()))
        .json({ error: "payment_required" });
      return;
    }

    try {
      const payload = decodeHeader<PaymentPayload>(header);
      const accepted = payload.accepted;
      if (
        accepted.network !== config.network ||
        accepted.payTo !== config.payTo ||
        accepted.asset !== config.asset ||
        accepted.amount !== config.price.toString()
      ) {
        throw new Error("requirements_mismatch");
      }

      // Consume the challenge before any await, so two requests that carry the
      // same nonce cannot both reach submission.
      const nonce = payload.payload.nonce;
      const issued = challenges.get(nonce);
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

      const cbor = Buffer.from(payload.payload.transaction, "base64").toString(
        "hex",
      );
      const txHash = resolveTxHash(cbor);
      // The signed transaction is public once broadcast and its paid output
      // stays on chain, so a second challenge must not accept it again.
      if (settledTx.has(txHash)) throw new Error("transaction_already_settled");

      await config.provider.submitTx(cbor);
      await waitForTx(config.provider, txHash);
      if (!(await paidOutputExists(config.provider, config, txHash))) {
        throw new Error("payment_output_missing");
      }

      const receipt: SettlementResponse = {
        success: true,
        network: config.network,
        transaction: txHash,
        extra: { status: "confirmed" },
      };
      settledTx.add(txHash);
      response
        .set("PAYMENT-RESPONSE", encodeHeader(receipt))
        .json(config.resource);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      console.error(`[merchant] rejected: ${reason}`);
      response
        .status(402)
        .set(
          "PAYMENT-RESPONSE",
          encodeHeader({
            success: false,
            network: config.network,
            transaction: "",
            errorReason: reason,
          }),
        )
        .json({ error: reason });
    }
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
