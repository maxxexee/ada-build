import { useEffect, useState } from "react";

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
  address: "addr_test1wq4py5npcn5evj8yehul65lc5hhppdcsvygqdv9ztp5mxgscd2u6c",
  network: "preprod",
  status: "active",
  nftUnit: "2a125261c4e99648e4cdf9fd53f8a5ee10b710611006b0a25869b322474c41535357494e47",
  explorerUrl:
    "https://preprod.cardanoscan.io/address/addr_test1wq4py5npcn5evj8yehul65lc5hhppdcsvygqdv9ztp5mxgscd2u6c",
  admin: { keyHash: "a6939bd4738e993da60d7ff555525e4e7b87751207364412159e8cee" },
  agent: { keyHash: "5b0a85a5896be9a9ae5972fd0a20b23bd1c3b268d1ef3164f11e21e5" },
  policy: {
    perPaymentUsdm: "2.000000",
    dailyUsdm: "10.000000",
    windowHours: 24,
    allowlist: [
      {
        name: "Treasury",
        address: "addr_test1qznf8x75ww8fj0dxp4ll242jte88hpm4zgrnv3qjzk0gemjzgwkrj3z3s59hh98pe6k8xwp33kh9nfhdswalrp97mnzq30k53h",
      },
    ],
    settlementFee: null,
  },
  balance: { usdm: "20.000000", ada: "33.500000" },
  spend: {
    windowStart: new Date(NOW).toISOString(),
    windowEnd: new Date(NOW + 24 * HOUR).toISOString(),
    spentUsdm: "0.000000",
    remainingUsdm: "10.000000",
    accruedFeeUsdm: "0.000000",
    sweepAtUsdm: "2.000000",
  },
  capabilities: { spend: false, revoke: false, configure: false },
};

const DEMO_PAYMENTS: PaymentRow[] = [
  {
    id: "f25053cf1ba5326909971c4b8df2811e09df360ce9ecf9eb4205cfd46c5a8eff",
    createdAt: "2026-12-12T13:04:36.549Z",
    direction: "in",
    merchantName: "Admin funding",
    counterparty:
      "addr_test1qznf8x75ww8fj0dxp4ll242jte88hpm4zgrnv3qjzk0gemjzgwkrj3z3s59hh98pe6k8xwp33kh9nfhdswalrp97mnzq30k53h",
    amountUsdm: "20.000000",
    status: "settled",
    reason: "Vault deposit",
    txHash: "f25053cf1ba5326909971c4b8df2811e09df360ce9ecf9eb4205cfd46c5a8eff",
    explorerUrl:
      "https://preprod.cardanoscan.io/transaction/f25053cf1ba5326909971c4b8df2811e09df360ce9ecf9eb4205cfd46c5a8eff",
  },
];

type DemoPay = {
  state: "idle" | "busy" | "done" | "error";
  txHash?: string;
  explorerUrl?: string;
  message?: string;
};

export function DemoVaultPage() {
  const [pay, setPay] = useState<DemoPay>({ state: "idle" });
  const [view, setView] = useState<VaultView>(DEMO_VAULT);
  const [payments, setPayments] = useState<PaymentRow[]>(DEMO_PAYMENTS);

  async function refresh(): Promise<void> {
    const [vaultReply, rowsReply] = await Promise.all([
      fetch(`/api/vaults/${DEMO_VAULT.address}`),
      fetch(`/api/vaults/${DEMO_VAULT.address}/payments`),
    ]);
    if (vaultReply.ok) {
      const live = (await vaultReply.json()) as Partial<VaultView>;
      setView({
        ...DEMO_VAULT,
        ...live,
        admin: live.admin ?? DEMO_VAULT.admin,
        agent: live.agent ?? DEMO_VAULT.agent,
        policy: live.policy ?? DEMO_VAULT.policy,
        spend: live.spend ?? DEMO_VAULT.spend,
        balance: live.balance ?? DEMO_VAULT.balance,
      });
    }
    if (rowsReply.ok) {
      const rows = (await rowsReply.json()) as { payments?: PaymentRow[] };
      if (rows.payments) setPayments(rows.payments);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function runDemo(): Promise<void> {
    setPay({ state: "busy" });
    try {
      const reply = await fetch("/api/demo/pay", { method: "POST" });
      const body = (await reply.json()) as {
        txHash?: string;
        explorerUrl?: string;
        message?: string;
        error?: string;
      };
      if (!reply.ok) {
        setPay({
          state: "error",
          message: body.message ?? body.error ?? "The payment was refused",
        });
        return;
      }
      setPay({ state: "done", txHash: body.txHash, explorerUrl: body.explorerUrl });
      void refresh();
    } catch (error) {
      setPay({
        state: "error",
        message: error instanceof Error ? error.message : "Network error",
      });
    }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <a className="back" href="/signin.html">
            ← Sign in
          </a>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 4 }}>
            <h1>Judge vault</h1>
            <span className="tag">demo</span>
          </div>
          <div style={{ marginTop: 6 }}>
            <Address value={DEMO_VAULT.address} head={18} tail={8} />
          </div>
        </div>
        <div className="page-head-actions">
          <a
            className="btn sm"
            href={DEMO_VAULT.explorerUrl ?? "#"}
            target="_blank"
            rel="noreferrer"
          >
            Open explorer
          </a>
          <button
            className="btn sm primary"
            onClick={() => void runDemo()}
            disabled={pay.state === "busy"}
          >
            {pay.state === "busy" ? "Paying..." : "Pay 1.5 USDM"}
          </button>
          <a className="btn sm" href="/signin.html">
            Create your own
          </a>
        </div>
      </header>

      <Notice kind="info" title="Funded preprod vault">
        This page shows the funded judge vault on Cardano preprod. The balance and
        policy come from the deployment. Open the explorer for live state. The
        button pays 1.5 USDM to an allowlisted address and returns the real
        transaction. To create your own vault, sign in with a wallet.
      </Notice>

      {pay.state === "done" ? (
        <Notice kind="ok" title="Payment submitted">
          {pay.explorerUrl ? (
            <a href={pay.explorerUrl} target="_blank" rel="noreferrer">
              Open the transaction
            </a>
          ) : (
            pay.txHash
          )}
        </Notice>
      ) : null}
      {pay.state === "error" ? (
        <Notice kind="error" title="Payment refused">
          {pay.message}
        </Notice>
      ) : null}

      <VaultStats view={view} asset="USDM" />

      <div className="split">
        <section className="card">
          <div className="card-head">
            <h2 className="card-title">Spend against limits</h2>
            <span className="hint">no payments yet</span>
          </div>
          <SpendChart
            payments={payments}
            perPaymentCap={view.policy?.perPaymentUsdm ?? null}
            asset="USDM"
          />
        </section>

        <PolicyPanel
          policy={view.policy}
          asset="USDM"
          adminHash={view.admin?.keyHash ?? null}
          agentHash={view.agent?.keyHash ?? null}
        />
      </div>

      <div className="vault-layout">
        <div className="column">
          <ActivityTable payments={payments} asset="USDM" error={null} />
        </div>

        <aside className="column">
          <section className="card">
            <div className="card-head">
              <h2 className="card-title">Actions</h2>
              <span className="tag">disabled</span>
            </div>
            <p className="card-sub">
              The button in the header pays 1.5 USDM from this vault with a demo
              key. The vault caps apply to every payment. Sign in to create and
              operate your own vault.
            </p>
            <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
              <button
                type="button"
                className="btn sm primary"
                onClick={() => void runDemo()}
                disabled={pay.state === "busy"}
              >
                {pay.state === "busy" ? "Paying..." : "Pay 1.5 USDM"}
              </button>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
