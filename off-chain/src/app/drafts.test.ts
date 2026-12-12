import { describe, expect, it } from "vitest";

import { paymentKeyHash, toVaultDraft, type DraftJson } from "./drafts.js";
import type { AppEnv } from "./env.js";

/**
 * The draft is client-held and round-tripped, so these pin the one field group
 * the operator owns: the settlement fee. A caller must not be able to build a
 * vault with a rate this instance never set.
 */

const ADMIN =
  "addr_test1qznf8x75ww8fj0dxp4ll242jte88hpm4zgrnv3qjzk0gemjzgwkrj3z3s59hh98pe6k8xwp33kh9nfhdswalrp97mnzq30k53h";
const AGENT =
  "addr_test1qpds4pd93947n2dwt9e06z3qkgaarsajdrg77vty7y0zrewusf76rq2086wl9dg3qzedreuqswlq2x7c2nra7fura2yqqkd8tt";
const POLICY = "e675b46e4d2242c991a8932a99db3044e80515ae14b4c4ccf6b3f4c9";
const NAME = "0014df10745553444d";

function env(overrides: Partial<AppEnv["fee"]> = {}): AppEnv {
  return {
    network: "preprod",
    networkId: 0,
    provider: { kind: "custom", url: "http://127.0.0.1:9" },
    restUrl: "http://127.0.0.1:9",
    restHeaders: {},
    asset: { policy: POLICY, nameHex: NAME, unit: POLICY + NAME, label: "USDM" },
    explorerBase: null,
    host: "127.0.0.1",
    port: 4000,
    fee: { address: null, bps: 0, sweepMin: 2_000_000n, ...overrides },
    allowedOrigin: null,
  };
}

function draft(overrides: Partial<DraftJson> = {}): DraftJson {
  return {
    v: 1,
    adminAddress: ADMIN,
    adminKeyHash: paymentKeyHash(ADMIN, "adminAddress"),
    agentAddress: AGENT,
    agentKeyHash: paymentKeyHash(AGENT, "agentAddress"),
    assetPolicy: POLICY,
    assetName: NAME,
    perPaymentMax: "2000000",
    periodMax: "10000000",
    intervalMs: 86_400_000,
    feeCapLovelace: 10_000_000,
    allowlist: [ADMIN],
    allowlistNames: [{ address: ADMIN, name: "Treasury" }],
    depositUsdm: "20000000",
    seeds: {
      settings: { txHash: "a".repeat(64), outputIndex: 0 },
      wallet: { txHash: "b".repeat(64), outputIndex: 1 },
    },
    feeBps: 0,
    sweepMin: "2000000",
    feeAddress: ADMIN,
    ...overrides,
  };
}

function codeOf(run: () => unknown): string | null {
  try {
    run();
    return null;
  } catch (error) {
    return (error as { code?: string }).code ?? "unknown";
  }
}

describe("toVaultDraft fee terms", () => {
  it("accepts a draft whose fee terms match the instance", () => {
    const built = toVaultDraft(draft(), env());
    expect(built.config.feeBps).toBe(0);
    expect(built.config.feeAddress).toBe(ADMIN);
  });

  it("rejects a draft that zeroes a fee the instance charges", () => {
    expect(codeOf(() => toVaultDraft(draft(), env({ bps: 25 })))).toBe(
      "fee_terms_mismatch",
    );
  });

  it("rejects a draft that lists the fee address while a fee is charged", () => {
    expect(
      codeOf(() => toVaultDraft(draft({ feeBps: 25 }), env({ bps: 25 }))),
    ).toBe("fee_address_allowlisted");
  });

  it("rejects a draft that moves the fee address", () => {
    expect(
      codeOf(() => toVaultDraft(draft({ feeAddress: AGENT }), env())),
    ).toBe("fee_terms_mismatch");
  });
});
