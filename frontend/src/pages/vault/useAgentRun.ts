import { useState } from "react";

import { loadAgentFor, type Agent } from "../../agent/key.js";
import type { VaultView } from "../../api/types.js";
import { describeError } from "../../lib/errors.js";
import { requestChallenge, settle, type Quote } from "./agentRun.js";

export type Delivered = { body: string; txHash: string };

/** The agent console state machine, kept out of the markup. */
export function useAgentRun(view: VaultView, onSettled: () => void) {
  const [url, setUrl] = useState("");
  const [phrase, setPhrase] = useState("");
  const [agent, setAgent] = useState<Agent | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState<"quote" | "pay" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rejection, setRejection] = useState<string | null>(null);
  const [delivered, setDelivered] = useState<Delivered | null>(null);

  function unlock() {
    setError(null);
    try {
      setAgent(loadAgentFor(phrase, view.agent?.keyHash ?? null));
      setPhrase("");
    } catch (failure) {
      setError(describeError(failure));
    }
  }

  async function ask() {
    setBusy("quote");
    setError(null);
    setRejection(null);
    setDelivered(null);
    setQuote(null);
    try {
      setQuote(await requestChallenge(url.trim(), view.network));
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setBusy(null);
    }
  }

  async function pay() {
    if (!agent || !quote) return;
    setBusy("pay");
    setError(null);
    setRejection(null);
    try {
      const outcome = await settle({ view, url: url.trim(), quote, agent });
      if (outcome.kind === "delivered") {
        setDelivered({ body: outcome.body, txHash: outcome.txHash });
        setQuote(null);
        onSettled();
      } else if (outcome.policy) {
        setRejection(
          `Refused by the policy. ${outcome.reason}. No transaction was built.`,
        );
      } else {
        setRejection(outcome.reason);
      }
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setBusy(null);
    }
  }

  return {
    url,
    setUrl,
    phrase,
    setPhrase,
    agent,
    setAgent,
    quote,
    busy,
    error,
    rejection,
    delivered,
    unlock,
    ask,
    pay,
  };
}
