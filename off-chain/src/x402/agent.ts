import {
  buildPayment,
  markWalletSpent,
  readPeriodState,
  refreshVault,
  waitForAddressTx,
  type ChainContext,
  type Vault,
} from "../glasswing/vault.js";
import {
  decodeHeader,
  encodeHeader,
  type PaymentPayload,
  type PaymentRequired,
  type SettlementResponse,
} from "./wire.js";

/**
 * An agent that pays for an x402 resource from the policy vault. It builds and
 * signs the vault spend, hands the signed transaction to the merchant, and
 * waits for the merchant's settlement. The local policy check is a fast fail;
 * the ledger is the authority.
 */

export type BuyOptions = {
  network: string;
  /** Skip the local cap check to prove the chain still rejects the payment. */
  skipLocalCheck?: boolean;
};

export type BuyResult = {
  status: number;
  body: unknown;
  vault: Vault;
  txHash: string | null;
};

export async function buy(
  ctx: ChainContext,
  vault: Vault,
  url: string,
  options: BuyOptions,
): Promise<BuyResult> {
  const challenge = await fetch(url);
  if (challenge.status !== 402) {
    return {
      status: challenge.status,
      body: await challenge.json(),
      vault,
      txHash: null,
    };
  }
  const header = challenge.headers.get("PAYMENT-REQUIRED");
  if (!header) throw new Error("402 response without PAYMENT-REQUIRED");

  const required = decodeHeader<PaymentRequired>(header);
  const accepted = required.accepts.find((a) => a.network === options.network);
  if (!accepted) throw new Error(`No payment option for ${options.network}`);

  const nonce = accepted.extra?.challengeNonce;
  if (!nonce) throw new Error("402 challenge carries no nonce");

  const amount = BigInt(accepted.amount);
  if (!options.skipLocalCheck) {
    const state = readPeriodState(vault.datum, vault.policyHash);
    if (amount > vault.config.perPaymentMax) {
      throw new Error("per_payment_cap");
    }
    if (BigInt(state.accSpend) + amount > vault.config.periodMax) {
      throw new Error("daily_cap");
    }
  }

  const built = await buildPayment(ctx, vault, {
    payTo: accepted.payTo,
    amount,
  });
  const payload: PaymentPayload = {
    x402Version: 2,
    resource: required.resource,
    accepted,
    payload: {
      transaction: Buffer.from(built.tx, "hex").toString("base64"),
      nonce,
    },
  };

  const paid = await fetch(url, {
    headers: { "PAYMENT-SIGNATURE": encodeHeader(payload) },
  });
  const text = await paid.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text };
  }
  console.log(`[x402.merchant] status ${paid.status} ${text.slice(0, 160)}`);
  const receiptHeader = paid.headers.get("PAYMENT-RESPONSE");
  let txHash: string | null = null;
  if (receiptHeader) {
    try {
      const receipt = decodeHeader<SettlementResponse>(receiptHeader);
      txHash = receipt.transaction || null;
    } catch {
      txHash = null;
    }
  }
  if (paid.status !== 200) {
    return { status: paid.status, body, vault, txHash };
  }

  markWalletSpent(ctx, built.selectedInputs);
  const indexed = await waitForAddressTx(ctx.provider, ctx.address, built.txHash);
  if (!indexed) {
    console.warn(`[x402] wallet change not indexed for ${built.txHash}`);
  }
  await ctx.reloadWallet();
  const refreshed = await refreshVault(
    ctx,
    vault,
    built.txHash,
    built.datum,
  );
  return { status: 200, body, vault: refreshed, txHash };
}
