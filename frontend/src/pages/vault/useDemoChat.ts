import { useState } from "react";

import { describeError } from "../../lib/errors.js";
import {
  pollChat,
  startChat,
  type ChatDelivery,
  type ChatJobReply,
  type ChatQuote,
} from "./demoChatApi.js";

export type { ChatDelivery, ChatQuote };

export type ChatTurn = {
  id: number;
  role: "user" | "agent";
  text: string;
  tone?: "ok" | "bad";
  quote?: ChatQuote;
  delivery?: ChatDelivery;
};

/** What the agent is doing now, shown under the last message. */
export type ChatPending = { text: string; quote: ChatQuote | null };

const OPENING: Omit<ChatTurn, "id"> = {
  role: "agent",
  text:
    "I can buy a paid report from the vault. Send me a link and I will read " +
    "the 402 price first.",
};

const WAITING = "Paying from the vault. The merchant serves nothing until the ledger confirms.";

function settled(reply: ChatJobReply | null): Omit<ChatTurn, "id"> {
  if (reply === null) {
    return {
      role: "agent",
      tone: "bad",
      text: "The purchase took too long. Open the vault page to see whether it landed.",
    };
  }
  if (reply.state === "bought" && reply.delivery) {
    return {
      role: "agent",
      tone: "ok",
      text: `Bought ${reply.quote?.description ?? "the report"}.`,
      quote: reply.quote ?? undefined,
      delivery: reply.delivery,
    };
  }
  return {
    role: "agent",
    tone: "bad",
    text: reply.reply ?? "The vault refused this payment.",
    quote: reply.quote ?? undefined,
  };
}

/**
 * The judge chat: a message in, a real x402 purchase out. `onBought` runs after
 * the merchant serves, so the page can re-read the vault balance.
 */
export function useDemoChat(onBought: () => void) {
  const [turns, setTurns] = useState<ChatTurn[]>([{ ...OPENING, id: 0 }]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<ChatPending | null>(null);

  function add(turn: Omit<ChatTurn, "id">): void {
    setTurns((current) => [...current, { ...turn, id: current.length + 1 }]);
  }

  async function send(): Promise<void> {
    const text = draft.trim();
    if (text === "" || pending !== null) return;
    setDraft("");
    add({ role: "user", text });
    setPending({ text: "Asking the merchant for its 402 price.", quote: null });
    try {
      const started = await startChat(text);
      if (started.kind === "link") {
        add({ role: "agent", text: started.reply });
        return;
      }
      const reply = await pollChat(started.id, (quote) =>
        setPending({ text: WAITING, quote }),
      );
      add(settled(reply));
      if (reply?.state === "bought") onBought();
    } catch (failure) {
      add({ role: "agent", tone: "bad", text: describeError(failure) });
    } finally {
      setPending(null);
    }
  }

  return { turns, draft, setDraft, pending, send };
}
