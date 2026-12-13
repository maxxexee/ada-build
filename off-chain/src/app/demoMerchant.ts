import type { Express } from "express";

import { mountMerchant } from "../x402/merchant.js";
import type { AppChain } from "./chain.js";
import { DEMO_NETWORK, DEMO_AMOUNT, DEMO_X402_NETWORK, demoDraft, hasDemoDraft, hasDemoKey } from "./demoVault.js";
import type { AppEnv } from "./env.js";

/**
 * The shop the judge vault can pay. It runs in this process, on this origin, so
 * a demo needs no second deployment and no CORS round trip. It sells one small
 * preprod report at the price the judge vault's caps allow.
 */

export const MERCHANT_PATH = "/merchant/premium/report";

/** A small preprod market note, served as the paid report. */
const DEMO_RESOURCE = {
  title: "Glasswing preprod market report",
  body: JSON.stringify({
    report: "preprod-usdm-liquidity",
    network: "preprod",
    summary: "Synthetic liquidity note for the Glasswing demo.",
    usdm: { pooled: 42000, borrowed: 27500, utilisation: 0.65 },
    ada: { priceUsd: 0.42, change24h: -1.8 },
    caveat: "Demo data. Not market advice.",
  }),
};

/**
 * Mount the paid report when this instance holds the demo key and draft. A
 * normal instance gets no route, so it cannot settle or pay anything.
 */
export function mountDemoMerchant(
  app: Express,
  env: AppEnv,
  chain: AppChain,
): void {
  if (env.network !== DEMO_NETWORK || !hasDemoDraft() || !hasDemoKey()) return;
  const { draft } = demoDraft(env);
  const payTo = draft.config.allowlist[0];
  if (!payTo) return;
  mountMerchant(
    app,
    {
      provider: chain.provider,
      network: DEMO_X402_NETWORK,
      payTo,
      asset: draft.config.assetPolicy + draft.config.assetName,
      price: DEMO_AMOUNT,
      resource: DEMO_RESOURCE,
    },
    MERCHANT_PATH,
  );
}
