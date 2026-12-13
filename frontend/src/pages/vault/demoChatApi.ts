/** Wire access for the judge chat: start a purchase, then poll the job. */

export type ChatQuote = {
  url: string;
  description: string;
  amountUsdm: string;
  payTo: string;
  network: string;
};

export type ChatDelivery = {
  body: string;
  txHash: string;
  explorerUrl: string | null;
};

export type ChatJobReply = {
  state: "running" | "bought" | "refused" | "failed";
  quote?: ChatQuote | null;
  reply?: string | null;
  delivery?: ChatDelivery | null;
};

export type ChatStart =
  | { kind: "link"; reply: string }
  | { kind: "job"; id: string };

const POLL_MS = 2_000;
/** The merchant waits for inclusion before it serves, so the job can run long. */
const POLL_LIMIT = 90;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function startChat(message: string): Promise<ChatStart> {
  const response = await fetch("/api/demo/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message }),
  });
  const body = (await response.json()) as {
    state?: string;
    id?: string;
    reply?: string;
    message?: string;
    error?: string;
  };
  if (!response.ok) {
    throw new Error(body.message ?? body.error ?? "The API refused the message.");
  }
  if (body.state === "need_link" || body.id === undefined) {
    return { kind: "link", reply: body.reply ?? "Send me a link." };
  }
  return { kind: "job", id: body.id };
}

/**
 * Poll until the job settles. `onQuote` runs as soon as the agent has a price,
 * so the chat shows what it is about to pay before the ledger answers.
 */
export async function pollChat(
  id: string,
  onQuote: (quote: ChatQuote) => void,
): Promise<ChatJobReply | null> {
  for (let attempt = 0; attempt < POLL_LIMIT; attempt += 1) {
    await sleep(attempt === 0 ? 400 : POLL_MS);
    const response = await fetch(`/api/demo/chat/${id}`);
    if (!response.ok) return null;
    const reply = (await response.json()) as ChatJobReply;
    if (reply.state !== "running") return reply;
    if (reply.quote) onQuote(reply.quote);
  }
  return null;
}
