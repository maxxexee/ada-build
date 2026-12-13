import type { Agent } from "../../agent/key.js";
import { api, ApiError } from "../../api/client.js";
import type {
  PaymentRequired,
  PaymentRequirement,
  SettlementReceipt,
  VaultView,
} from "../../api/types.js";
import { decodeBase64Json, encodeBase64Json, hexToBase64 } from "../../lib/wire.js";

/** The browser half of the x402 loop: challenge, build, sign, hand over. */

export type Quote = { required: PaymentRequired; accepted: PaymentRequirement };

export type Outcome =
  | { kind: "delivered"; body: string; txHash: string }
  | { kind: "refused"; reason: string; policy: boolean };

export function transactionUrl(explorerUrl: string | null, hash: string): string | null {
  const base = explorerUrl?.split("/address/")[0];
  return base ? `${base}/transaction/${hash}` : null;
}

function prettify(body: string): string {
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body.slice(0, 2000);
  }
}

function refusalText(body: string, status: number): string {
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    const reason = parsed.errorReason ?? parsed.error ?? parsed.message;
    if (typeof reason === "string") return reason;
  } catch {
    // Not JSON; show the raw text.
  }
  return body.slice(0, 300) || `The merchant answered ${status}`;
}

export async function requestChallenge(url: string, network: string): Promise<Quote> {
  const response = await fetch(url, { method: "GET" });
  if (response.status !== 402) {
    throw new Error(
      `The merchant answered ${response.status}. An x402 resource answers 402 with a price.`,
    );
  }
  const header = response.headers.get("PAYMENT-REQUIRED");
  if (!header) {
    throw new Error(
      "The 402 carried no PAYMENT-REQUIRED header. The merchant must expose it over CORS.",
    );
  }
  const required = decodeBase64Json<PaymentRequired>(header);
  const accepted =
    required.accepts.find((option) => option.network === `cardano:${network}`) ??
    required.accepts[0];
  if (!accepted) throw new Error("The challenge lists no payment option");
  return { required, accepted };
}

type SettleInput = {
  view: VaultView;
  url: string;
  quote: Quote;
  agent: Agent;
};

export async function settle({ view, url, quote, agent }: SettleInput): Promise<Outcome> {
  let built;
  try {
    built = await api.spend(view.address, url, quote.accepted);
  } catch (error) {
    if (error instanceof ApiError && error.status === 422) {
      return { kind: "refused", policy: true, reason: error.message };
    }
    throw error;
  }

  const signed = agent.signTx(built.tx.cbor);
  // The merchant issues the nonce with the 402 and matches it on settle. The
  // API's nonce is the vault UTxO, which names the spend but is not this one.
  const challenged = (quote.accepted.extra as { challengeNonce?: unknown } | null)
    ?.challengeNonce;
  const payload = {
    x402Version: 2,
    resource: quote.required.resource,
    accepted: quote.accepted,
    payload: {
      transaction: hexToBase64(signed),
      nonce: typeof challenged === "string" ? challenged : built.nonce,
    },
  };
  const response = await fetch(url, {
    headers: { "PAYMENT-SIGNATURE": encodeBase64Json(payload) },
  });
  const body = await response.text();
  if (response.status !== 200) {
    return { kind: "refused", policy: false, reason: refusalText(body, response.status) };
  }
  const receiptHeader = response.headers.get("PAYMENT-RESPONSE");
  const receipt = receiptHeader
    ? decodeBase64Json<SettlementReceipt>(receiptHeader)
    : null;
  return {
    kind: "delivered",
    body: prettify(body),
    txHash: receipt?.transaction ?? built.tx.hash,
  };
}
