import type { Server } from "node:http";

import express, { type Express, type NextFunction, type Request, type Response } from "express";

import type { AppChain } from "../app/chain.js";
import { registerCreateRoutes } from "../app/create.js";
import type { AppEnv } from "../app/env.js";
import { formatUsdm } from "../app/drafts.js";
import { sendError } from "../app/http.js";
import { listVaults } from "../app/store.js";
import { registerVaultRoutes } from "../app/vault.js";

/**
 * The control API in spec/api.md. It holds no key: it builds unsigned
 * transactions, broadcasts signed ones, and reads the chain.
 */

function providerLabel(env: AppEnv): string {
  if (env.provider.kind === "hosted") return "blockfrost";
  return env.network === "devnet" ? "devnet" : "blockfrost-compatible";
}

export function createApp(env: AppEnv, chain: AppChain): Express {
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
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", (_request, response) => {
    response.json({
      ok: true,
      network: env.network,
      provider: providerLabel(env),
      asset: {
        policy: env.asset.policy,
        name: env.asset.label,
        unit: env.asset.unit,
      },
      vaultCount: listVaults().length,
      fee: {
        bps: env.fee.bps,
        feeAddress: env.fee.address,
        sweepMinUsdm: formatUsdm(env.fee.sweepMin),
      },
    });
  });

  registerCreateRoutes(app, env, chain);
  registerVaultRoutes(app, env, chain);

  app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
    sendError(response, error);
  });

  return app;
}

export function startControlServer(env: AppEnv, chain: AppChain): Server {
  return createApp(env, chain).listen(env.port, "127.0.0.1", () => {
    console.log(`[control] API http://127.0.0.1:${env.port} (${env.network})`);
  });
}
