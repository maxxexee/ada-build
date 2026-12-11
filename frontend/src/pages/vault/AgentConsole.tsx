import type { VaultView } from "../../api/types.js";
import { atomic, shortAddress } from "../../lib/format.js";
import { Notice } from "../../ui/Notice.js";
import { transactionUrl, type Quote } from "./agentRun.js";
import { useAgentRun, type Delivered } from "./useAgentRun.js";

type AgentConsoleProps = {
  view: VaultView;
  asset: string;
  onSettled: () => void;
};

function KeyInput({
  phrase,
  onPhrase,
  onUnlock,
}: {
  phrase: string;
  onPhrase: (value: string) => void;
  onUnlock: () => void;
}) {
  return (
    <div className="agent-key">
      <textarea
        aria-label="Agent recovery phrase"
        placeholder="Paste the 24 word agent phrase"
        value={phrase}
        onChange={(event) => onPhrase(event.target.value)}
        rows={2}
        spellCheck={false}
      />
      <button type="button" className="btn" onClick={onUnlock} disabled={phrase.trim() === ""}>
        Unlock agent
      </button>
    </div>
  );
}

function QuoteCard({
  quote,
  asset,
  capNote,
  agentReady,
  busy,
  onPay,
}: {
  quote: Quote;
  asset: string;
  capNote: string | null;
  agentReady: boolean;
  busy: boolean;
  onPay: () => void;
}) {
  return (
    <div className="quote">
      <div className="row">
        <span className="label">resource</span>
        <span>{quote.required.resource.description || quote.required.resource.url}</span>
      </div>
      <div className="row">
        <span className="label">price</span>
        <span className="mono">
          {atomic(quote.accepted.amount)} {asset}
        </span>
      </div>
      <div className="row">
        <span className="label">pay to</span>
        <span className="mono" title={quote.accepted.payTo}>
          {shortAddress(quote.accepted.payTo, 12, 6)}
        </span>
      </div>
      {capNote ? <p className="hint">{capNote}</p> : null}
      <button type="button" className="btn primary" onClick={onPay} disabled={!agentReady || busy}>
        {busy ? "settling" : agentReady ? "Pay from vault" : "Unlock the agent first"}
      </button>
    </div>
  );
}

function DeliveredCard({
  delivered,
  explorerUrl,
}: {
  delivered: Delivered;
  explorerUrl: string | null;
}) {
  const href = transactionUrl(explorerUrl, delivered.txHash);
  return (
    <div className="delivered">
      <span className="label">resource served</span>
      <pre className="resource">{delivered.body}</pre>
      <div className="row">
        <span className="mono" title={delivered.txHash}>
          {shortAddress(delivered.txHash, 12, 8)}
        </span>
        {href ? (
          <a className="link" href={href} target="_blank" rel="noreferrer">
            tx
          </a>
        ) : null}
      </div>
    </div>
  );
}

function DisabledPanel() {
  return (
    <section className="card agent-card">
      <h2 className="card-title">Agent run</h2>
      <p className="muted">
        Spending is off. The vault is closed, or this instance did not create it,
        so it has no policy parameters to build a spend with.
      </p>
    </section>
  );
}

export function AgentConsole({ view, asset, onSettled }: AgentConsoleProps) {
  const run = useAgentRun(view, onSettled);
  if (!view.capabilities.spend) return <DisabledPanel />;

  const capNote = view.policy
    ? Number(atomic(run.quote?.accepted.amount ?? "0")) >
      Number(view.policy.perPaymentUsdm)
      ? `Above the ${atomic(view.policy.perPaymentUsdm)} per payment cap. The API will refuse it.`
      : `Inside the ${atomic(view.policy.perPaymentUsdm)} per payment cap.`
    : null;

  return (
    <section className="card agent-card">
      <h2 className="card-title">Agent run</h2>
      <p className="muted">
        The agent key stays in this tab. The server builds the payment; this
        browser signs it; the merchant settles it.
      </p>

      {run.agent ? (
        <div className="row agent-unlocked">
          <span className="mono" title={run.agent.address}>
            {shortAddress(run.agent.address, 12, 6)}
          </span>
          <button type="button" className="link" onClick={() => run.setAgent(null)}>
            lock
          </button>
        </div>
      ) : (
        <KeyInput phrase={run.phrase} onPhrase={run.setPhrase} onUnlock={run.unlock} />
      )}

      <label className="field">
        <span className="field-label">Merchant URL</span>
        <input
          placeholder="http://127.0.0.1:4021/premium/report"
          value={run.url}
          onChange={(event) => run.setUrl(event.target.value)}
          spellCheck={false}
        />
      </label>
      <button
        type="button"
        className="btn"
        onClick={() => void run.ask()}
        disabled={!run.url.trim().startsWith("http") || run.busy !== null}
      >
        {run.busy === "quote" ? "asking" : "Request price"}
      </button>

      {run.quote ? (
        <QuoteCard
          quote={run.quote}
          asset={asset}
          capNote={capNote}
          agentReady={run.agent !== null}
          busy={run.busy === "pay"}
          onPay={() => void run.pay()}
        />
      ) : null}

      {run.rejection ? (
        <Notice kind="error" title="The payment did not go through">
          {run.rejection}
        </Notice>
      ) : null}

      {run.delivered ? (
        <DeliveredCard delivered={run.delivered} explorerUrl={view.explorerUrl} />
      ) : null}
      {run.error ? <Notice kind="error">{run.error}</Notice> : null}
    </section>
  );
}
