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
    <div className="field">
      <span className="field-label">Agent phrase</span>
      <textarea
        aria-label="Agent recovery phrase"
        placeholder="Paste the 24 word agent phrase"
        value={phrase}
        onChange={(event) => onPhrase(event.target.value)}
        rows={2}
        spellCheck={false}
      />
      <div className="row">
        <span className="hint">Stays in this tab. Never sent to the API.</span>
        <button
          type="button"
          className="btn sm"
          onClick={onUnlock}
          disabled={phrase.trim() === ""}
        >
          Unlock agent
        </button>
      </div>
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
        <span className="label">Resource</span>
        <span style={{ textAlign: "right" }}>
          {quote.required.resource.description || quote.required.resource.url}
        </span>
      </div>
      <div className="row">
        <span className="label">Price</span>
        <span className="mono">
          {atomic(quote.accepted.amount)} {asset}
        </span>
      </div>
      <div className="row">
        <span className="label">Pay to</span>
        <span className="mono" title={quote.accepted.payTo}>
          {shortAddress(quote.accepted.payTo, 12, 6)}
        </span>
      </div>
      <div className="trace-line">
        <span className="trace-mark">402</span>
        <div className="trace-body">
          <div className="trace-title">Payment required</div>
          <div className="trace-text">
            {quote.accepted.scheme} on {quote.accepted.network}
          </div>
        </div>
      </div>
      {capNote ? <p className="hint">{capNote}</p> : null}
      <button
        type="button"
        className="btn primary block"
        onClick={onPay}
        disabled={!agentReady || busy}
      >
        {busy ? (
          <>
            <span className="spinner" /> settling
          </>
        ) : agentReady ? (
          "Pay from vault"
        ) : (
          "Unlock the agent first"
        )}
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
    <div className="agent-trace">
      <div className="trace-line ok">
        <span className="trace-mark">OK</span>
        <div className="trace-body">
          <div className="trace-title">Settled and served</div>
          <div className="trace-text">HTTP 200 with the resource below</div>
        </div>
      </div>
      <pre className="resource">{delivered.body}</pre>
      <div className="row">
        <span className="mono" title={delivered.txHash}>
          {shortAddress(delivered.txHash, 14, 8)}
        </span>
        {href ? (
          <a className="link" href={href} target="_blank" rel="noreferrer">
            tx ↗
          </a>
        ) : null}
      </div>
    </div>
  );
}

function DisabledPanel() {
  return (
    <section className="card" id="agent-run">
      <h2 className="card-title">Agent run</h2>
      <p className="card-sub">
        Spending is off. The vault is closed, or this instance cannot derive its
        policy parameters, because it did not create the vault or created it
        before the settlement fee.
      </p>
    </section>
  );
}

function RunOutcome({
  rejection,
  delivered,
  error,
  explorerUrl,
}: {
  rejection: string | null;
  delivered: Delivered | null;
  error: string | null;
  explorerUrl: string | null;
}) {
  return (
    <>
      {rejection ? (
        <div className="trace-line bad">
          <span className="trace-mark">X</span>
          <div className="trace-body">
            <div className="trace-title">Refused</div>
            <div className="trace-text">{rejection}</div>
          </div>
        </div>
      ) : null}
      {delivered ? <DeliveredCard delivered={delivered} explorerUrl={explorerUrl} /> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}
    </>
  );
}

export function AgentConsole({ view, asset, onSettled }: AgentConsoleProps) {
  const run = useAgentRun(view, onSettled);
  if (!view.capabilities.spend) return <DisabledPanel />;

  const capNote = view.policy
    ? Number(atomic(run.quote?.accepted.amount ?? "0")) >
      Number(view.policy.perPaymentUsdm)
      ? `Above the ${atomic(view.policy.perPaymentUsdm)} per payment cap. The API will refuse it before building anything.`
      : `Inside the ${atomic(view.policy.perPaymentUsdm)} per payment cap.`
    : null;

  return (
    <section className="card" id="agent-run">
      <div className="card-head">
        <h2 className="card-title">Agent run</h2>
        <span className="tag">x402</span>
      </div>
      <p className="card-sub">
        The server builds the payment, this browser signs it with the agent key,
        the merchant settles it.
      </p>

      {run.agent ? (
        <div className="row">
          <span className="chip">
            <span className="status-dot" />
            <span className="mono" title={run.agent.address}>
              {shortAddress(run.agent.address, 10, 6)}
            </span>
          </span>
          <button type="button" className="link" onClick={() => run.setAgent(null)}>
            lock
          </button>
        </div>
      ) : (
        <KeyInput phrase={run.phrase} onPhrase={run.setPhrase} onUnlock={run.unlock} />
      )}

      <label className="field">
        <span className="field-label">Merchant endpoint</span>
        <input
          placeholder="http://127.0.0.1:4021/premium/report"
          value={run.url}
          onChange={(event) => run.setUrl(event.target.value)}
          spellCheck={false}
        />
      </label>

      <button
        type="button"
        className="btn block"
        onClick={() => void run.ask()}
        disabled={!run.url.trim().startsWith("http") || run.busy !== null}
      >
        {run.busy === "quote" ? "Asking the merchant…" : "Request the 402 price"}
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

      <RunOutcome
        rejection={run.rejection}
        delivered={run.delivered}
        error={run.error}
        explorerUrl={view.explorerUrl}
      />
    </section>
  );
}
