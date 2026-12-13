import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { MeshWallet } from "@meshsdk/core";

import { scriptsFor } from "../glasswing/build.js";
import type { AppChain } from "./chain.js";
import { toVaultDraft, type DraftJson } from "./drafts.js";
import type { AppEnv } from "./env.js";
import { HttpError } from "./http.js";

/**
 * The judge vault on preprod. Its policy parameters live in a draft file, and
 * the only signing key this process holds is the demo key, which pays the
 * vault's own allowlisted merchant. Without the key a normal instance stays
 * inert: no demo route, no demo merchant.
 */

/** The 1.5 USDM the judge button and the demo merchant charge per report. */
export const DEMO_AMOUNT = 1_500_000n;

/** The judge vault is preprod only, so the chat and its merchant live there. */
export const DEMO_NETWORK = "preprod";
export const DEMO_X402_NETWORK = `cardano:${DEMO_NETWORK}`;

const DEMO_KEY = "GLASSWING_DEMO_KEY";

function demoDraftPath(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "../../../deployments/demo-draft.json");
}

export function hasDemoDraft(): boolean {
  return existsSync(demoDraftPath());
}

export function hasDemoKey(): boolean {
  return (process.env[DEMO_KEY] ?? "").trim() !== "";
}

export function demoDraft(env: AppEnv): {
  raw: DraftJson;
  draft: ReturnType<typeof toVaultDraft>;
  address: string;
} {
  const path = demoDraftPath();
  if (!existsSync(path)) {
    throw new HttpError(404, "demo_disabled", "This instance has no demo vault");
  }
  const raw = JSON.parse(readFileSync(path, "utf8")) as DraftJson;
  const draft = toVaultDraft(raw, env);
  return { raw, draft, address: scriptsFor(draft).address };
}

/** Missing configuration is a 404, never a silent no-op. */
export async function signWithDemoKey(env: AppEnv, cbor: string): Promise<string> {
  const phrase = (process.env[DEMO_KEY] ?? "").trim();
  if (phrase === "") {
    throw new HttpError(404, "demo_disabled", "This instance has no demo key");
  }
  const wallet = new MeshWallet({
    networkId: env.networkId,
    key: { type: "mnemonic", words: phrase.split(/\s+/) },
  });
  await wallet.init();
  return wallet.signTx(cbor, false);
}

/**
 * The builder opens the validity window at the next slot, so a submit that
 * lands a few seconds early is rejected. Retry inside the window.
 */
export async function submitWhenValid(
  chain: AppChain,
  signed: string,
): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await chain.provider.submitTx(signed);
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!message.includes("OutsideValidityIntervalUTxO") || attempt >= 3) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 15_000));
    }
  }
}
