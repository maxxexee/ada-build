import assert from "node:assert/strict";

import { MeshWallet } from "@meshsdk/core";

import type { AppChain } from "./chain.js";
import type { AppEnv } from "./env.js";
import { createApp } from "../control/server.js";
import { createChainContext, mintTestAsset, topUp } from "../glasswing/vault.js";
import { createMerchant } from "../x402/merchant.js";
import {
  decodeHeader,
  encodeHeader,
  type PaymentPayload,
  type PaymentRequired,
  type PaymentRequirement,
} from "../x402/wire.js";

/**
 * Drives the control API the way the frontend does: a wallet signs every
 * transaction, the server only builds and broadcasts. Proves the four create
 * steps, a real x402 purchase through a merchant, both policy refusals, activity
 * from chain, and revoke. Run with `npm run e2e:api` against a local devnet.
 */

const API_PORT = 4100;
const MERCHANT_PORT = 4021;
const API = `http://127.0.0.1:${API_PORT}`;

type Reply<T> = { status: number; body: T };
type DraftBody = { draft: string };
type StepBody = DraftBody & { tx: { cbor: string }; address?: string };
type ViewBody = {
  status: string;
  policy: { perPaymentUsdm: string } | null;
  balance: { usdm: string };
  spend: {
    spentUsdm: string;
    remainingUsdm: string;
    accruedFeeUsdm: string;
  } | null;
  capabilities: { spend: boolean };
};
type SpendBody = {
  tx: { cbor: string };
  nonce: string;
  fee: { bps: number; chargedUsdm: string; sweptUsdm: string };
};
type PaymentsBody = {
  payments: { direction: string; amountUsdm: string; txHash: string }[];
};
type ErrorBody = { error: string };

async function call<T>(path: string, body?: unknown): Promise<Reply<T>> {
  const response = await fetch(`${API}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as T };
}

async function signSubmit(
  provider: AppChain["provider"],
  wallet: MeshWallet,
  cbor: string,
  address: string,
  wait = true,
): Promise<string> {
  const signed = await wallet.signTx(cbor, true);
  const reply = await call<{ txHash: string; confirmed: boolean }>("/api/tx/submit", {
    cbor: signed,
    address,
    wait,
  });
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  assert.equal(reply.body.confirmed, wait);
  return reply.body.txHash;
}

async function createVault(
  ctx: Awaited<ReturnType<typeof createChainContext>>,
  agentAddress: string,
  merchantAddress: string,
  options: { fast?: boolean } = {},
): Promise<string> {
  const draftReply = await call<DraftBody>("/api/vaults/draft", {
    adminAddress: ctx.address,
    agentAddress,
    config: {
      perPaymentUsdm: "2.000000",
      dailyUsdm: "10.000000",
      windowHours: 24,
      allowlist: [{ address: merchantAddress, name: "Premium Feed" }],
    },
    depositUsdm: "20.000000",
  });
  assert.equal(draftReply.status, 200, JSON.stringify(draftReply.body));
  let draft = draftReply.body.draft;
  let vault = "";

  // Mirrors the server's kill switch: the pipelined path only runs when it is on.
  const fast = options.fast === true && process.env.GLASSWING_FAST_CREATE === "1";
  let lastTx = "";
  for (const purpose of ["settings", "wallet", "permissions", "fund"]) {
    const step = await call<StepBody>(`/api/vaults/create/${purpose}`, { draft });
    assert.equal(step.status, 200, `${purpose}: ${JSON.stringify(step.body)}`);
    draft = step.body.draft;
    lastTx = await signSubmit(ctx.provider, ctx.wallet, step.body.tx.cbor, ctx.address, !fast);
    console.log(`[${purpose}] signed by the admin wallet`);
    if (purpose === "wallet") vault = step.body.address ?? "";
  }
  assert.ok(vault, "the wallet step returned no vault address");
  if (fast) {
    // The four transactions were broadcast without waiting; the last one is
    // only buildable if the three before it are the ones it spends. The status
    // call is one read, so poll it like the browser does.
    let confirmed = false;
    for (let attempt = 0; attempt < 30 && !confirmed; attempt += 1) {
      const status = await call<{ confirmed: boolean }>("/api/tx/status", {
        txHash: lastTx,
        address: ctx.address,
      });
      assert.equal(status.status, 200, JSON.stringify(status.body));
      confirmed = status.body.confirmed;
      if (!confirmed) await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
    assert.equal(confirmed, true, "the last create transaction did not land");
    console.log("[fast] four transactions broadcast back to back");
  }
  console.log(`[vault] ${vault}`);
  return vault;
}

async function buyOnce(
  address: string,
  agent: MeshWallet,
  merchant: ReturnType<typeof createMerchant>,
): Promise<PaymentRequirement> {
  const challenge = await fetch(`${merchant.url}/premium/report`);
  assert.equal(challenge.status, 402);
  const required = decodeHeader<PaymentRequired>(
    challenge.headers.get("PAYMENT-REQUIRED") ?? "",
  );
  const requirement = required.accepts[0];

  const spend = await call<SpendBody>(`/api/vaults/${address}/spend`, {
    merchantUrl: `${merchant.url}/premium/report`,
    requirement,
  });
  assert.equal(spend.status, 200, JSON.stringify(spend.body));
  assert.equal(spend.body.fee.bps, 25);
  assert.equal(spend.body.fee.chargedUsdm, "0.003750");
  assert.equal(spend.body.fee.sweptUsdm, "0.003750", "the accrued fee did not sweep");
  const signed = await agent.signTx(spend.body.tx.cbor, true);
  const payload: PaymentPayload = {
    x402Version: 2,
    resource: required.resource,
    accepted: requirement,
    payload: {
      transaction: Buffer.from(signed, "hex").toString("base64"),
      nonce: spend.body.nonce,
    },
  };
  const paid = await fetch(`${merchant.url}/premium/report`, {
    headers: { "PAYMENT-SIGNATURE": encodeHeader(payload) },
  });
  assert.equal(paid.status, 200, await paid.clone().text());
  const served = (await paid.json()) as { body?: string };
  console.log(`[spend] merchant served: ${served.body ?? ""}`);
  return requirement;
}

async function assertRejections(
  address: string,
  requirement: PaymentRequirement,
  unlistedAddress: string,
): Promise<void> {
  const overCap = await call<ErrorBody>(`/api/vaults/${address}/spend`, {
    requirement: { ...requirement, amount: "4000000" },
  });
  assert.equal(overCap.status, 422, JSON.stringify(overCap.body));
  assert.equal(overCap.body.error, "per_payment_cap");

  const unlisted = await call<ErrorBody>(`/api/vaults/${address}/spend`, {
    requirement: { ...requirement, payTo: unlistedAddress },
  });
  assert.equal(unlisted.status, 422, JSON.stringify(unlisted.body));
  assert.equal(unlisted.body.error, "merchant_not_allowed");
  console.log("[rejections] per_payment_cap and merchant_not_allowed");
}

async function assertActivity(address: string): Promise<void> {
  const payments = await call<PaymentsBody>(`/api/vaults/${address}/payments?limit=10`);
  assert.equal(payments.status, 200);
  const outgoing = payments.body.payments.find(
    (row) => row.direction === "out" && row.amountUsdm === "1.500000",
  );
  assert.ok(outgoing, `activity missing the spend: ${JSON.stringify(payments.body)}`);
  assert.equal(outgoing.txHash.length, 64);
  console.log(`[activity] ${payments.body.payments.length} rows from chain`);
}

async function revoke(
  ctx: Awaited<ReturnType<typeof createChainContext>>,
  address: string,
): Promise<void> {
  const reply = await call<{ tx: { cbor: string } }>(`/api/vaults/${address}/revoke`, {
    adminAddress: ctx.address,
  });
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  await signSubmit(ctx.provider, ctx.wallet, reply.body.tx.cbor, ctx.address);

  const frozen = await call<ViewBody>(`/api/vaults/${address}`);
  assert.equal(frozen.body.status, "frozen");
  assert.equal(frozen.body.capabilities.spend, false);
  assert.equal(frozen.body.balance.usdm, "0.000000");
  console.log("[revoke] vault closed");
}

async function main(): Promise<void> {
  const ctx = await createChainContext();
  await topUp(ctx);
  const asset = await mintTestAsset(ctx, "5553444d", 100_000_000n);
  const unit = asset.policy + asset.nameHex;
  await new Promise((resolve) => setTimeout(resolve, 8_000));

  const wallet = async (): Promise<MeshWallet> => {
    const next = new MeshWallet({
      networkId: 0,
      key: { type: "mnemonic", words: MeshWallet.brew() as string[] },
    });
    await next.init();
    return next;
  };
  const agent = await wallet();
  const merchantWallet = await wallet();
  const unlisted = await wallet();
  const agentAddress = await agent.getChangeAddress();
  const merchantAddress = await merchantWallet.getChangeAddress();
  const unlistedAddress = await unlisted.getChangeAddress();

  const merchant = createMerchant({
    provider: ctx.provider,
    network: "cardano:devnet",
    payTo: merchantAddress,
    asset: `${asset.policy}.${asset.nameHex}`,
    price: 1_500_000n,
    resource: { title: "Premium report", body: "Settled inside policy." },
    port: MERCHANT_PORT,
  });

  const indexer = (process.env.INDEXER_URL ?? "").trim();
  assert.ok(indexer, "INDEXER_URL is not set; start the devnet first");
  const env: AppEnv = {
    network: "devnet",
    networkId: 0,
    provider: { kind: "custom", url: indexer },
    restUrl: indexer.replace(/\/+$/, ""),
    restHeaders: {},
    asset: { policy: asset.policy, nameHex: asset.nameHex, unit, label: "USDM" },
    explorerBase: null,
    host: "127.0.0.1",
    port: API_PORT,
    // A low threshold so the first spend sweeps, exercising the fee path.
    fee: { address: ctx.address, bps: 25, sweepMin: 3_000n },
    // The e2e drives the API from Node, which sends no Origin header.
    allowedOrigin: null,
  };
  const chain: AppChain = { provider: ctx.provider, network: ctx.network, env };
  const server = createApp(env, chain).listen(API_PORT);

  try {
    // The four steps are built on each other and broadcast back to back; the
    // wizard only waits once, for the last transaction.
    const address = await createVault(ctx, agentAddress, merchantAddress, { fast: true });
    const view = await call<ViewBody>(`/api/vaults/${address}`);
    assert.equal(view.status, 200);
    assert.equal(view.body.status, "active");
    assert.equal(view.body.balance.usdm, "20.000000");
    assert.equal(view.body.policy?.perPaymentUsdm, "2.000000");
    assert.equal(view.body.spend?.remainingUsdm, "10.000000");
    console.log(`[read] ${view.body.balance.usdm} USDM, ${view.body.spend?.remainingUsdm} left`);

    const requirement = await buyOnce(address, agent, merchant);
    const afterSpend = await call<ViewBody>(`/api/vaults/${address}`);
    // 1.5 USDM to the merchant plus the 0.00375 USDM settlement fee.
    assert.equal(afterSpend.body.balance.usdm, "18.496250");
    // The fee is excluded from the caps, so only the merchant payment counts.
    assert.equal(afterSpend.body.spend?.spentUsdm, "1.500000");
    assert.equal(afterSpend.body.spend?.remainingUsdm, "8.500000");
    assert.equal(afterSpend.body.spend?.accruedFeeUsdm, "0.000000");

    await assertRejections(address, requirement, unlistedAddress);
    await assertActivity(address);
    await revoke(ctx, address);
    console.log("\nAPI flow verified");
  } finally {
    server.close();
    await merchant.close();
  }
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
