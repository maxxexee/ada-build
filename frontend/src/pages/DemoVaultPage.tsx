import { useEffect, useState } from "react";

import type { PaymentRow, VaultView } from "../api/types.js";
import { Address } from "../ui/Address.js";
import { Notice } from "../ui/Notice.js";
import { ActivityTable } from "./vault/ActivityTable.js";
import { ChatPanel } from "./vault/ChatPanel.js";
import { PolicyPanel } from "./vault/PolicyPanel.js";
import { SpendChart } from "./vault/SpendChart.js";
import { VaultStats } from "./vault/VaultStats.js";

const HOUR = 3_600_000;
const NOW = Date.now();

const DEMO_VAULT: VaultView = {
  address: "addr_test1wpsufp9njz5666unfgsez6k0h28aadatpsk3kut7z9epzjc2f80ja",
  network: "preprod",
  status: "active",
  nftUnit: "61c484b390a9ad6b934a21916acfba8fdeb7ab0c2d1b717e1172114b474c41535357494e47",
  explorerUrl:
    "https://preprod.cardanoscan.io/address/addr_test1wpsufp9njz5666unfgsez6k0h28aadatpsk3kut7z9epzjc2f80ja",
  admin: { keyHash: "58e8fce0958d480281ec6c37fa46cd76bb53572b8b5effaa31d4384f" },
  agent: { keyHash: "5b0a85a5896be9a9ae5972fd0a20b23bd1c3b268d1ef3164f11e21e5" },
  policy: {
    perPaymentUsdm: "2.000000",
    dailyUsdm: "10.000000",
    windowHours: 24,
    allowlist: [
      {
        name: "Merchant",
        address:
          "addr_test1qqcm3ut4d7gsep9c7q4ufcfgjnpp9uf86g4nkfmrjas6j6486skvlpv7vhjkd3ds8jfshtpvrpldzdzauve3rf8650zqp29uwk",
      },
    ],
    settlementFee: {
      bps: 0,
      feeAddress:
        "addr_test1qrg8jhfn9wzn60ty7s9svcgz5cvvm7g78myafudqqm0arnh2hgpw92z8alufzskldecs88p0wfh2cppenm7de2w05yzqljfylp",
      sweepMinUsdm: "2.000000",
    },
  },
  balance: { usdm: "14.000000", ada: "25.500000" },
  spend: {
    windowStart: new Date(NOW).toISOString(),
    windowEnd: new Date(NOW + 24 * HOUR).toISOString(),
    spentUsdm: "4.500000",
    remainingUsdm: "5.500000",
    accruedFeeUsdm: "0.000000",
    sweepAtUsdm: "2.000000",
  },
  capabilities: { spend: false, revoke: false, configure: false },
};

const DEMO_PAYMENTS: PaymentRow[] = [
  {
    id: "2f499f589026943c91283799dc3a7c1a592492fc0ea7e5de4874d4768eeb2b0c",
    createdAt: "2026-12-12T17:59:40.000Z",
    direction: "out",
    merchantName: "Merchant",
    counterparty:
      "addr_test1qqcm3ut4d7gsep9c7q4ufcfgjnpp9uf86g4nkfmrjas6j6486skvlpv7vhjkd3ds8jfshtpvrpldzdzauve3rf8650zqp29uwk",
    amountUsdm: "1.500000",
    status: "settled",
    reason: null,
    txHash: "2f499f589026943c91283799dc3a7c1a592492fc0ea7e5de4874d4768eeb2b0c",
    explorerUrl:
      "https://preprod.cardanoscan.io/transaction/2f499f589026943c91283799dc3a7c1a592492fc0ea7e5de4874d4768eeb2b0c",
  },
  {
    id: "39c3fb995a42de3b2908ffc5b012671e0ab6e42c5cb04e1c17b19549541a2423",
    createdAt: "2026-12-12T18:20:00.000Z",
    direction: "in",
    merchantName: "Admin funding",
    counterparty:
      "addr_test1qpvw3l8qjkx5sq5pa3kr07jxe4mtk56h9w94ala2x82rsnmhxrdw0nhhhdawxjnwdva9jpt4a62awtpmmgvhweremk3stj734a",
    amountUsdm: "20.000000",
    status: "settled",
    reason: "Vault deposit",
    txHash: "39c3fb995a42de3b2908ffc5b012671e0ab6e42c5cb04e1c17b19549541a2423",
    explorerUrl:
      "https://preprod.cardanoscan.io/transaction/39c3fb995a42de3b2908ffc5b012671e0ab6e42c5cb04e1c17b19549541a2423",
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
  const outCount = payments.filter((row) => row.direction === "out").length;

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
          <a className="back" href="/signin">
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
          <a className="btn sm" href="/signin">
            Create your own
          </a>
        </div>
      </header>

      <Notice kind="info" title="Funded preprod vault">
        This page shows the funded judge vault on Cardano preprod. The balance,
        the caps and the activity are read from the vault address. Open the
        explorer for the same state. The chat buys a paid report over x402 and
        the button pays 1.5 USDM to an allowlisted address. Both return the real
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
            <span className="hint">
              {outCount} payment{outCount === 1 ? "" : "s"}
            </span>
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
          <ChatPanel onBought={() => void refresh()} />
          <section className="card">
            <div className="card-head">
              <h2 className="card-title">Actions</h2>
              <span className="tag">demo</span>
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
