import { shortAddress } from "../../lib/format.js";
import {
  useDemoChat,
  type ChatDelivery,
  type ChatPending,
  type ChatQuote,
  type ChatTurn,
} from "./useDemoChat.js";

const MERCHANT_PATH = "/merchant/premium/report";

function pretty(body: string): string {
  try {
    const parsed = JSON.parse(body) as { body?: unknown };
    const inner = typeof parsed.body === "string" ? JSON.parse(parsed.body) : parsed;
    return JSON.stringify(inner, null, 2);
  } catch {
    return body.slice(0, 2000);
  }
}

function QuoteLine({ quote }: { quote: ChatQuote }) {
  return (
    <div className="chat-quote">
      <div className="row">
        <span className="label">Price</span>
        <span className="mono">{quote.amountUsdm} USDM</span>
      </div>
      <div className="row">
        <span className="label">Pay to</span>
        <span className="mono" title={quote.payTo}>
          {shortAddress(quote.payTo, 10, 6)}
        </span>
      </div>
      <div className="hint">
        402 · {quote.network} · {quote.description}
      </div>
    </div>
  );
}

function Delivery({ delivery }: { delivery: ChatDelivery }) {
  // The judge page holds no vault view, so the explorer base is fixed here.
  const href =
    delivery.explorerUrl ??
    `https://preprod.cardanoscan.io/transaction/${delivery.txHash}`;
  return (
    <div className="chat-delivery">
      <pre className="resource">{pretty(delivery.body)}</pre>
      <div className="row">
        <span className="mono" title={delivery.txHash}>
          {shortAddress(delivery.txHash, 14, 8)}
        </span>
        <a className="link" href={href} target="_blank" rel="noreferrer">
          tx ↗
        </a>
      </div>
    </div>
  );
}

function Bubble({ turn }: { turn: ChatTurn }) {
  return (
    <div className={`bubble ${turn.role}${turn.tone ? ` ${turn.tone}` : ""}`}>
      <div className="bubble-text">{turn.text}</div>
      {turn.quote ? <QuoteLine quote={turn.quote} /> : null}
      {turn.delivery ? <Delivery delivery={turn.delivery} /> : null}
    </div>
  );
}

function PendingBubble({ pending }: { pending: ChatPending }) {
  return (
    <div className="bubble agent pending">
      <div className="bubble-text">
        <span className="spinner" /> {pending.text}
      </div>
      {pending.quote ? <QuoteLine quote={pending.quote} /> : null}
    </div>
  );
}

function ChatLog({
  turns,
  pending,
}: {
  turns: ChatTurn[];
  pending: ChatPending | null;
}) {
  return (
    <div className="chat-log">
      {turns.map((turn) => (
        <Bubble key={turn.id} turn={turn} />
      ))}
      {pending ? <PendingBubble pending={pending} /> : null}
    </div>
  );
}

function Composer({
  draft,
  setDraft,
  busy,
  onSend,
  onDemoMerchant,
}: {
  draft: string;
  setDraft: (value: string) => void;
  busy: boolean;
  onSend: () => void;
  onDemoMerchant: () => void;
}) {
  return (
    <>
      <form
        className="chat-input"
        onSubmit={(event) => {
          event.preventDefault();
          onSend();
        }}
      >
        <input
          aria-label="Message the agent"
          placeholder="Buy the report at /merchant/premium/report"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          disabled={busy}
          spellCheck={false}
        />
        <button type="submit" className="btn primary sm" disabled={busy || draft.trim() === ""}>
          {busy ? "Working" : "Send"}
        </button>
      </form>
      <button type="button" className="link" onClick={onDemoMerchant} disabled={busy}>
        Use the demo merchant
      </button>
    </>
  );
}

export function ChatPanel({ onBought }: { onBought: () => void }) {
  const chat = useDemoChat(onBought);
  const merchantUrl = `${window.location.origin}${MERCHANT_PATH}`;

  return (
    <section className="card" id="chat">
      <div className="card-head">
        <h2 className="card-title">Talk to the agent</h2>
        <span className="tag">x402</span>
      </div>
      <p className="card-sub">
        Ask for a paid report. The agent reads the 402 price, pays from the vault
        inside the caps, and shows the file the merchant releases.
      </p>
      <ChatLog turns={chat.turns} pending={chat.pending} />
      <Composer
        draft={chat.draft}
        setDraft={chat.setDraft}
        busy={chat.pending !== null}
        onSend={() => void chat.send()}
        onDemoMerchant={() =>
          chat.setDraft(`Please buy the report at ${merchantUrl}`)
        }
      />
    </section>
  );
}
