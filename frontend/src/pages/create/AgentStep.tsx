import { useMemo, useState, type ReactNode } from "react";

import { loadAgent, newAgentPhrase, type Agent } from "../../agent/key.js";
import { shortAddress } from "../../lib/format.js";
import { Notice } from "../../ui/Notice.js";

type AgentStepProps = {
  phrase: string;
  adminAddress: string;
  onChange: (phrase: string) => void;
  onNext: () => void;
  onBack: () => void;
};

function PhraseWords({ phrase }: { phrase: string }) {
  const words = phrase.split(/\s+/).filter(Boolean);
  return (
    <div className="words">
      {words.map((word, index) => (
        <span className="word" key={`${word}-${index}`}>
          <em>{index + 1}</em>
          {word}
        </span>
      ))}
    </div>
  );
}

function KeyFacts({ identity }: { identity: Agent | null }) {
  return (
    <dl className="rules compact">
      <div>
        <dt>Agent address</dt>
        <dd className="mono" title={identity?.address}>
          {identity ? shortAddress(identity.address, 16, 8) : "invalid phrase"}
        </dd>
      </div>
      <div>
        <dt>Agent key hash</dt>
        <dd className="mono">
          {identity ? shortAddress(identity.keyHash, 12, 8) : "…"}
        </dd>
      </div>
    </dl>
  );
}

function PhraseReveal({
  phrase,
  identity,
  onChange,
  footer,
}: {
  phrase: string;
  identity: Agent | null;
  onChange: (phrase: string) => void;
  footer: ReactNode;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(phrase);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <>
      <Notice kind="info" title="Write this down before continuing">
        It is shown once and stored nowhere. You will paste it on the vault page
        when the agent pays.
      </Notice>
      <PhraseWords phrase={phrase} />
      <div className="card-actions">
        <button type="button" className="link" onClick={() => void copy()}>
          {copied ? "copied" : "copy phrase"}
        </button>
        <button type="button" className="link" onClick={() => onChange(newAgentPhrase())}>
          generate another
        </button>
      </div>
      <KeyFacts identity={identity} />
      {footer}
    </>
  );
}

export function AgentStep({ phrase, adminAddress, onChange, onNext, onBack }: AgentStepProps) {
  const [saved, setSaved] = useState(false);

  const identity = useMemo(() => {
    if (phrase.trim() === "") return null;
    try {
      return loadAgent(phrase);
    } catch {
      return null;
    }
  }, [phrase]);

  const clash = identity !== null && identity.address === adminAddress;

  return (
    <section className="card">
      <h2 className="card-title">Agent key</h2>
      <p className="muted">
        The agent signs payments in this browser. The server never sees this
        phrase, and the key cannot withdraw, raise a limit or close the vault.
      </p>

      {phrase === "" ? (
        <div className="empty">
          <p>Generate a 24 word phrase for the agent.</p>
          <button type="button" className="btn primary" onClick={() => onChange(newAgentPhrase())}>
            Generate agent key
          </button>
        </div>
      ) : (
        <PhraseReveal
          phrase={phrase}
          identity={identity}
          onChange={onChange}
          footer={
            <>
              {clash ? (
                <Notice kind="error">
                  This is the admin wallet's phrase. The agent must be a different key.
                </Notice>
              ) : null}
              <label className="check">
                <input
                  type="checkbox"
                  checked={saved}
                  onChange={(event) => setSaved(event.target.checked)}
                />
                I saved the phrase somewhere safe
              </label>
            </>
          }
        />
      )}

      <div className="card-actions">
        <button type="button" className="btn" onClick={onBack}>
          Back
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={!saved || identity === null || clash}
          onClick={onNext}
        >
          Sign the four transactions
        </button>
      </div>
    </section>
  );
}
