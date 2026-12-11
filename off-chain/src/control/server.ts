import type { Server } from "node:http";

import express, { type Express } from "express";

import { readPeriodState, revokeVault } from "../glasswing/vault.js";
import { buy } from "../x402/agent.js";
import type { Runtime, StoredPayment } from "./runtime.js";

/** The HTTP surface in spec/api.md. Amounts are decimal strings in USDM. */

const API_PORT = 4000;
const USDM_DECIMALS = 1_000_000;

function usdm(base: bigint): string {
  return (Number(base) / USDM_DECIMALS).toFixed(6);
}

function remaining(runtime: Runtime): bigint {
  if (runtime.frozen) return 0n;
  const state = readPeriodState(runtime.vault.datum, runtime.vault.policyHash);
  const periodEnd =
    (Math.floor(Date.now() / runtime.vault.config.intervalMs) + 1) *
    runtime.vault.config.intervalMs;
  const spent =
    state.period === periodEnd ? BigInt(state.accSpend) : 0n;
  const left = runtime.vault.config.periodMax - spent;
  return left > 0n ? left : 0n;
}

function nextPaymentId(runtime: Runtime): string {
  return `pay_${String(runtime.payments.length + 1).padStart(4, "0")}`;
}

function paymentView(runtime: Runtime, payment: StoredPayment): object {
  const merchant = runtime.merchants[payment.merchantKey];
  const explorer =
    runtime.displayNetwork === "preprod" && payment.txHash
      ? `https://preprod.cardanoscan.io/transaction/${payment.txHash}`
      : null;
  return {
    id: payment.id,
    createdAt: payment.createdAt,
    merchant: {
      name: merchant?.name ?? payment.merchantKey,
      url: merchant?.url ?? "",
    },
    amountUsdm: usdm(payment.amount),
    status: payment.status,
    reason: payment.reason,
    txHash: payment.txHash,
    explorerUrl: explorer,
    remainingUsdmAfter:
      payment.remainingAfter === null ? null : usdm(payment.remainingAfter),
  };
}

function vaultView(runtime: Runtime): object {
  const { vault } = runtime;
  const state = readPeriodState(vault.datum, vault.policyHash);
  const periodEnd =
    (Math.floor(Date.now() / vault.config.intervalMs) + 1) *
    vault.config.intervalMs;
  const spent = state.period === periodEnd ? BigInt(state.accSpend) : 0n;
  const usdmEntry = vault.utxo.output.amount.find(
    (asset) => asset.unit === runtime.asset.unit,
  );
  const adaEntry = vault.utxo.output.amount.find(
    (asset) => asset.unit === "lovelace",
  );
  const usdmBalance = runtime.frozen ? 0n : BigInt(usdmEntry?.quantity ?? "0");
  const adaBalance = runtime.frozen ? 0n : BigInt(adaEntry?.quantity ?? "0");
  return {
    address: vault.address,
    nftUnit: vault.nftUnit,
    network: runtime.displayNetwork,
    status: runtime.frozen ? "frozen" : "active",
    policy: {
      perPaymentUsdm: usdm(vault.config.perPaymentMax),
      dailyUsdm: usdm(vault.config.periodMax),
      windowHours: vault.config.intervalMs / 3_600_000,
      allowlist: runtime.merchantAllowlist,
    },
    balance: { usdm: usdm(usdmBalance), ada: usdm(adaBalance) },
    spend: {
      windowStart: new Date(periodEnd - vault.config.intervalMs).toISOString(),
      windowEnd: new Date(periodEnd).toISOString(),
      spentUsdm: usdm(spent),
      remainingUsdm: usdm(remaining(runtime)),
    },
    agent: { keyHash: runtime.ctx.keyHash, address: runtime.ctx.address },
    admin: { keyHash: runtime.ctx.keyHash },
  };
}

export function createControlApp(runtime: Runtime): Express {
  const app = express();
  app.use((request, response, next) => {
    response.set("Access-Control-Allow-Origin", "*");
    response.set("Access-Control-Allow-Headers", "Content-Type");
    response.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    if (request.method === "OPTIONS") {
      response.sendStatus(204);
      return;
    }
    next();
  });
  app.use(express.json());

  app.get("/api/health", (_request, response) => {
    response.json({
      ok: true,
      network: runtime.displayNetwork,
      vaultReady: true,
    });
  });

  app.get("/api/vault", (_request, response) => {
    response.json(vaultView(runtime));
  });

  app.get("/api/payments", (request, response) => {
    const limit = Math.min(Number(request.query.limit ?? 20), 100);
    response.json({
      payments: runtime.payments
        .slice(-limit)
        .reverse()
        .map((payment) => paymentView(runtime, payment)),
    });
  });

  app.post("/api/demo/purchase", async (request, response) => {
    const key = String(request.body?.merchant ?? "premium-feed");
    const merchant = runtime.merchants[key];
    if (!merchant || key === "over-cap") {
      response
        .status(400)
        .json({ error: "invalid_request", message: "Unknown merchant" });
      return;
    }
    if (runtime.frozen) {
      response.status(409).json({
        error: "vault_frozen",
        message: "The vault has been revoked",
      });
      return;
    }

    const payment: StoredPayment = {
      id: nextPaymentId(runtime),
      createdAt: new Date().toISOString(),
      merchantKey: key,
      amount: merchant.price,
      status: "pending",
      reason: null,
      txHash: null,
      remainingAfter: null,
    };
    runtime.payments.push(payment);

    try {
      const result = await buy(runtime.ctx, runtime.vault, merchant.url, {
        network: runtime.networkTag,
      });
      if (result.status !== 200) {
        payment.status = "rejected_chain";
        payment.reason =
          key === "unlisted-feed"
            ? "merchant_not_allowed"
            : "chain_rejected";
        payment.remainingAfter = remaining(runtime);
        response.json({ payment: paymentView(runtime, payment), resource: null });
        return;
      }
      runtime.vault = result.vault;
      payment.status = "settled";
      payment.txHash = result.txHash;
      payment.remainingAfter = remaining(runtime);
      response.json({
        payment: paymentView(runtime, payment),
        resource: result.body,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const policyFailure = message.includes("script evaluation failed");
      payment.status = policyFailure ? "rejected_chain" : "rejected_policy";
      payment.reason =
        key === "unlisted-feed"
          ? "merchant_not_allowed"
          : key === "over-cap"
            ? "per_payment_cap"
            : "policy_guard";
      payment.remainingAfter = remaining(runtime);
      console.log(`[control] rejected ${key}: ${message.slice(0, 120)}`);
      response.json({ payment: paymentView(runtime, payment), resource: null });
    }
  });

  app.post("/api/demo/over-cap", async (_request, response) => {
    const merchant = runtime.merchants["over-cap"];
    if (!merchant) {
      response
        .status(500)
        .json({ error: "invalid_request", message: "Over-cap merchant missing" });
      return;
    }
    if (runtime.frozen) {
      response.status(409).json({
        error: "vault_frozen",
        message: "The vault has been revoked",
      });
      return;
    }
    const payment: StoredPayment = {
      id: nextPaymentId(runtime),
      createdAt: new Date().toISOString(),
      merchantKey: merchant.key,
      amount: merchant.price,
      status: "pending",
      reason: null,
      txHash: null,
      remainingAfter: null,
    };
    runtime.payments.push(payment);
    try {
      const result = await buy(runtime.ctx, runtime.vault, merchant.url, {
        network: runtime.networkTag,
        skipLocalCheck: true,
      });
      if (result.status === 200) {
        runtime.vault = result.vault;
        payment.status = "settled";
        payment.txHash = result.txHash;
      } else {
        payment.status = "rejected_chain";
        payment.reason = "per_payment_cap";
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      payment.status = message.includes("script evaluation failed")
        ? "rejected_chain"
        : "rejected_policy";
      payment.reason = "per_payment_cap";
    }
    payment.remainingAfter = remaining(runtime);
    response.json({ payment: paymentView(runtime, payment), resource: null });
  });

  app.post("/api/vault/revoke", async (_request, response) => {
    if (runtime.frozen) {
      response
        .status(409)
        .json({ error: "vault_frozen", message: "Already revoked" });
      return;
    }
    const txHash = await revokeVault(runtime.ctx, runtime.vault);
    runtime.frozen = true;
    response.json({ txHash, status: "frozen" });
  });

  return app;
}

export function startControlServer(runtime: Runtime): Server {
  return createControlApp(runtime).listen(API_PORT, () => {
    console.log(`[control] API http://127.0.0.1:${API_PORT}`);
  });
}
