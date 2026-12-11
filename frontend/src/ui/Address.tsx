import { useState } from "react";

import { shortAddress } from "../lib/format.js";

type AddressProps = {
  value: string;
  href?: string | null;
  head?: number;
  tail?: number;
};

/** A truncated address with copy, and an explorer link when the API knows one. */
export function Address({ value, href, head, tail }: AddressProps) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <span className="address">
      <code title={value}>{shortAddress(value, head, tail)}</code>
      <button type="button" className="link" onClick={() => void copy()}>
        {copied ? "copied" : "copy"}
      </button>
      {href ? (
        <a className="link" href={href} target="_blank" rel="noreferrer">
          explorer
        </a>
      ) : null}
    </span>
  );
}
