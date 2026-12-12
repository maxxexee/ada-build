import type { PaymentRow, VaultView } from "../api/types.js";
import { Address } from "../ui/Address.js";
import { Notice } from "../ui/Notice.js";
import { ActivityTable } from "./vault/ActivityTable.js";
import { PolicyPanel } from "./vault/PolicyPanel.js";
import { SpendChart } from "./vault/SpendChart.js";
import { VaultStats } from "./vault/VaultStats.js";

const HOUR = 3_600_000;
const NOW = Date.now();

const DEMO_VAULT: VaultView = {
  address:
    "addr_test1vqr2k4m6n8p0q2s4t6v8w0x2y4z6a8b0c2d4e6f8g0h2j4k6l8m0n2p4q6r8s0t2u4v6w8x0y2z4a6b8c0d2e4f6g8h0",
  network: "preprod",
  status: "active",
  nftUnit: "b2549173e4aca9e9c781aa6b4cba898e94d2e20126625d87113ae17e0014df105553444d",
  explorerUrl: null,
  admin: { keyHash: "9f2c4e6a8b0d1f3a5c7e9b1d3f5a7c9e1b3d5f7a9c1e3b5d7f9a1c3e" },
  agent: { keyHash: "1a3c5e7b9d0f2a4c6e8b0d2f4a6c8e0b2d4f6a8c0e2b4d6f8a0c2e4b" },
  policy: {
    perPaymentUsdm: "2.000000",
    dailyUsdm: "25.000000",
    windowHours: 24,
    allowlist: [
      { name: "Research archive", address: "addr_test1vr8d7f6g5h4j3k2l1m0n9p8q7r6s5t4u3v2w1x0y" },
      { name: "Market data", address: "addr_test1vq2w4e6r8t0y2u4i6o8p0a2s4d6f8g0h2j4k6l8z" },
      { name: "Compute pool", address: "addr_test1vz1x3c5v7b9n1m3q5w7e9r1t3y5u7i9o1p3a5s7d" },
    ],
    settlementFee: {
      bps: 25,
      feeAddress: "addr_test1vp9s7d5f3g1h9j7k5l3m1n9b7v5c3x1z9a7s5d3f",
      sweepMinUsdm: "10.000000",
    },
  },
  balance: { usdm: "18.400000", ada: "42.500000" },
  spend: {
    windowStart: new Date(NOW - 6 * HOUR).toISOString(),
    windowEnd: new Date(NOW + 18 * HOUR).toISOString(),
    spentUsdm: "6.600000",
    remainingUsdm: "18.400000",
    accruedFeeUsdm: "0.016500",
    sweepAtUsdm: "10.000000",
  },
  capabilities: { spend: false, revoke: false, configure: false },
};

const DEMO_PAYMENTS: PaymentRow[] = [
  {
    id: "demo-1",
    createdAt: new Date(NOW - 0.75 * HOUR).toISOString(),
    direction: "out",
    merchantName: "Research archive",
    counterparty: "addr_test1vr8d7f6g5h4j3k2l1m0n9p8q7r6s5t4u3v2w1x0y",
    amountUsdm: "2.000000",
    status: "settled",
    reason: "Inside cap and allowlist",
    txHash: "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f9",
    explorerUrl: null,
  },
  {
    id: "demo-2",
    createdAt: new Date(NOW - 3 * HOUR).toISOString(),
    direction: "out",
    merchantName: "Market data",
    counterparty: "addr_test1vq2w4e6r8t0y2u4i6o8p0a2s4d6f8g0h2j4k6l8z",
    amountUsdm: "1.500000",
    status: "settled",
    reason: "Inside cap and allowlist",
    txHash: "b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f9a",
    explorerUrl: null,
  },
  {
    id: "demo-3",
    createdAt: new Date(NOW - 8 * HOUR).toISOString(),
    direction: "out",
    merchantName: "Compute pool",
    counterparty: "addr_test1vz1x3c5v7b9n1m3q5w7e9r1t3y5u7i9o1p3a5s7d",
    amountUsdm: "1.100000",
    status: "settled",
    reason: "Inside cap and allowlist",
    txHash: "c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f9a1",
    explorerUrl: null,
  },
  {
    id: "demo-4",
    createdAt: new Date(NOW - 20 * HOUR).toISOString(),
    direction: "out",
    merchantName: "Research archive",
    counterparty: "addr_test1vr8d7f6g5h4j3k2l1m0n9p8q7r6s5t4u3v2w1x0y",
    amountUsdm: "2.000000",
    status: "settled",
    reason: "Inside cap and allowlist",
    txHash: "d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f9a1b2",
    explorerUrl: null,
  },
  {
    id: "demo-5",
    createdAt: new Date(NOW - 23 * HOUR).toISOString(),
    direction: "in",
    merchantName: "Admin funding",
    counterparty: "addr_test1vp0o9i8u7y6t5r4e3w2q1a0s9d8f7g6h5j4k3l2m",
    amountUsdm: "25.000000",
    status: "settled",
    reason: "Vault deposit",
    txHash: "e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f9a1b2c3",
    explorerUrl: null,
  },
];

export function DemoVaultPage() {
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <a className="back" href="#/">
            ← Overview
          </a>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 4 }}>
            <h1>Demo vault</h1>
            <span className="tag">read only</span>
          </div>
          <div style={{ marginTop: 6 }}>
            <Address value={DEMO_VAULT.address} head={18} tail={8} />
          </div>
        </div>
        <div className="page-head-actions">
          <a className="btn sm" href="/signin.html">
            Back to sign in
          </a>
        </div>
      </header>

      <Notice kind="info" title="Read-only demo">
        This page shows sample data from a demo vault. It is not connected to a
        wallet or a chain. Nothing here can send a payment or change the vault.
      </Notice>

      <VaultStats view={DEMO_VAULT} asset="USDM" />

      <div className="split">
        <section className="card">
          <div className="card-head">
            <h2 className="card-title">Spend against limits</h2>
            <span className="hint">last 4 payments</span>
          </div>
          <SpendChart
            payments={DEMO_PAYMENTS}
            perPaymentCap={DEMO_VAULT.policy?.perPaymentUsdm ?? null}
            asset="USDM"
          />
        </section>

        <PolicyPanel
          policy={DEMO_VAULT.policy}
          asset="USDM"
          adminHash={DEMO_VAULT.admin?.keyHash ?? null}
          agentHash={DEMO_VAULT.agent?.keyHash ?? null}
        />
      </div>

      <div className="vault-layout">
        <div className="column">
          <ActivityTable payments={DEMO_PAYMENTS} asset="USDM" error={null} />
        </div>

        <aside className="column">
          <section className="card">
            <div className="card-head">
              <h2 className="card-title">Actions</h2>
              <span className="tag">disabled</span>
            </div>
            <p className="card-sub">
              The agent console and the close action are off in this demo.
              Connect an admin wallet to use them on your own vault.
            </p>
            <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
              <button type="button" className="btn sm" disabled>
                Run agent
              </button>
              <button type="button" className="btn sm" disabled>
                Close vault
              </button>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
