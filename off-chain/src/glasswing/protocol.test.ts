import { describe, expect, it } from "vitest";

import { deriveVault, settingsDatum, type OutRef, type PolicyConfig } from "./protocol.js";

/**
 * Vault derivation is the only part of the protocol that runs without a chain,
 * so it is the part that can be pinned cheaply. The invariants here are the ones
 * the product rests on: an address is a function of the keys and the seeds, the
 * agent cannot derive the admin's vault, and a cap change leaves the address
 * alone while changing the policy script.
 */

const ADMIN_HASH = "e8a19f04b7c23d91a5064f82c1d9e037b4a8c512f903d6e1a2b4c8d0";
const AGENT_HASH = "91f4c2b803d7e6a5194028f7c3b1a6e9d4028f7c3b1a6e9d4028f7c1";
const AGENT_ADDRESS = "addr_test1qpds4pd93947n2dwt9e06z3qkgaarsajdrg77vty7y0zrewusf76rq2086wl9dg3qzedreuqswlq2x7c2nra7fura2yqqkd8tt";

const SEEDS: { settings: OutRef; wallet: OutRef } = {
  settings: { txHash: "a".repeat(64), outputIndex: 0 },
  wallet: { txHash: "b".repeat(64), outputIndex: 1 },
};

const CONFIG: PolicyConfig = {
  assetPolicy: "e675b46e4d2242c991a8932a99db3044e80515ae14b4c4ccf6b3f4c9",
  assetName: "0014df10745553444d",
  perPaymentMax: 2_000_000n,
  periodMax: 10_000_000n,
  intervalMs: 86_400_000,
  allowlist: ["addr_test1qznf8x75ww8fj0dxp4ll242jte88hpm4zgrnv3qjzk0gemjzgwkrj3z3s59hh98pe6k8xwp33kh9nfhdswalrp97mnzq30k53h"],
  feeCapLovelace: 10_000_000,
  feeBps: 25,
  sweepMin: 2_000_000n,
  feeAddress: "addr_test1qznf8x75ww8fj0dxp4ll242jte88hpm4zgrnv3qjzk0gemjzgwkrj3z3s59hh98pe6k8xwp33kh9nfhdswalrp97mnzq30k53h",
};

function derive(overrides: Partial<Parameters<typeof deriveVault>[0]> = {}) {
  return deriveVault({
    adminKeyHash: ADMIN_HASH,
    agentKeyHash: AGENT_HASH,
    agentAddress: AGENT_ADDRESS,
    seeds: SEEDS,
    config: CONFIG,
    ...overrides,
  });
}

describe("vault derivation", () => {
  it("is deterministic for the same keys, seeds and config", () => {
    const first = derive();
    const second = derive();
    expect(second.address).toBe(first.address);
    expect(second.walletHash).toBe(first.walletHash);
    expect(second.policyHash).toBe(first.policyHash);
    expect(second.settingsAddress).toBe(first.settingsAddress);
  });

  it("keeps the vault address when the agent key changes", () => {
    // The agent is a settings member, not a wallet parameter, so a replacement
    // agent keeps the same address and the funds never move.
    const adminVault = derive();
    const otherAgent = derive({ agentKeyHash: "ab".repeat(28) });
    expect(otherAgent.address).toBe(adminVault.address);
    expect(otherAgent.nftUnit).toBe(adminVault.nftUnit);
    expect(settingsDatum("ab".repeat(28))).not.toEqual(settingsDatum(AGENT_HASH));
  });

  it("gives a different vault for a different admin key", () => {
    const adminVault = derive();
    const otherAdmin = derive({ adminKeyHash: "cd".repeat(28) });
    expect(otherAdmin.address).not.toBe(adminVault.address);
    expect(otherAdmin.settingsAddress).not.toBe(adminVault.settingsAddress);
  });

  it("keeps the address when only a cap changes, and moves the policy", () => {
    const before = derive();
    const after = derive({
      config: { ...CONFIG, perPaymentMax: 5_000_000n },
    });
    expect(after.address).toBe(before.address);
    expect(after.walletHash).toBe(before.walletHash);
    expect(after.policyHash).not.toBe(before.policyHash);
  });

  it("folds the agent address into the recipient allowlist script", () => {
    const before = derive();
    const after = derive({
      agentAddress: "addr_test1wrq38dyx96vvyfveqz974zyeqxap4296ca2gnq0r5y0syxgmugpfu",
    });
    expect(after.allowHash).not.toBe(before.allowHash);
  });
});
