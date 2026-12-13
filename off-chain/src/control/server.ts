import { existsSync } from "node:fs";
import type { Server } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import express, { type Express, type NextFunction, type Request, type Response } from "express";

import type { AppChain } from "../app/chain.js";
import { registerCreateRoutes } from "../app/create.js";
import { registerDemoRoutes } from "../app/demo.js";
import { mountDemoMerchant } from "../app/demoMerchant.js";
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

/**
 * The marketing site and the dashboard build sit beside this package in the
 * repository. Resolving from this module, not the working directory, keeps one
 * process serving both wherever it is started from.
 */
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");

function staticDir(relative: string): string | null {
  const path = join(REPO_ROOT, relative);
  return existsSync(path) ? path : null;
}

/** Static files are optional: the API must start before the site is built. */
function mountStatic(app: Express): void {
  const site = staticDir("site");
  if (site) {
    // The address reads /signin, not /signin.html. The file and its old
    // address still work for links already in the wild.
    app.get(["/signin", "/signin/"], (_req, res) => res.sendFile(join(site, "signin.html")));
    app.use(express.static(site, { index: "index.html" }));
  }

  const dashboard = staticDir("frontend/dist");
  if (dashboard) app.use("/app", express.static(dashboard, { index: "index.html" }));

  if (!site || !dashboard) {
    console.warn(
      `[control] static site missing: site=${site ?? "none"} dashboard=${dashboard ?? "none"}`,
    );
  }
}

/**
 * One minute window for the API request budget. Build endpoints call the chain
 * provider, so an open loop drains a metered port. Health checks stay far below
 * the limit at any sensible probe interval.
 */
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 120;
const RATE_MAX_ENTRIES = 10_000;

type RateEntry = { count: number; resetAt: number };

function pruneExpired(hits: Map<string, RateEntry>, now: number): void {
  for (const [key, entry] of hits) {
    if (now >= entry.resetAt) hits.delete(key);
  }
}

/** Per client address request budget. Resets lazily, never grows unbounded. */
function rateLimit(hits: Map<string, RateEntry>) {
  return (request: Request, response: Response, next: NextFunction): void => {
    const now = Date.now();
    const key = request.ip ?? request.socket.remoteAddress ?? "unknown";
    const entry = hits.get(key);
    if (entry === undefined || now >= entry.resetAt) {
      if (hits.size >= RATE_MAX_ENTRIES) pruneExpired(hits, now);
      hits.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
      next();
      return;
    }
    entry.count += 1;
    if (entry.count > RATE_MAX_REQUESTS) {
      const retrySeconds = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      response.set("Retry-After", String(retrySeconds));
      response.status(429).json({ error: "rate_limited" });
      return;
    }
    next();
  };
}

/** CORS is off by default: the dashboard and the API share one origin. */
function applyCors(env: AppEnv, request: Request, response: Response): void {
  const origin = request.header("origin");
  if (env.allowedOrigin !== null && origin === env.allowedOrigin) {
    response.set("Access-Control-Allow-Origin", env.allowedOrigin);
    response.set("Vary", "Origin");
  }
  response.set("Access-Control-Allow-Headers", "Content-Type");
  response.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
}

export function createApp(env: AppEnv, chain: AppChain): Express {
  const app = express();
  // One proxy hop in front of the container, which appends the client address.
  app.set("trust proxy", 1);
  app.use((request, response, next) => {
    applyCors(env, request, response);
    if (request.method === "OPTIONS") {
      response.sendStatus(204);
      return;
    }
    next();
  });
  app.use("/api", rateLimit(new Map()));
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
  registerDemoRoutes(app, env, chain);
  mountDemoMerchant(app, env, chain);
  mountStatic(app);

  app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
    sendError(response, error);
  });

  return app;
}

export function startControlServer(env: AppEnv, chain: AppChain): Server {
  return createApp(env, chain).listen(env.port, env.host, () => {
    console.log(`[control] API http://${env.host}:${env.port} (${env.network})`);
  });
}
