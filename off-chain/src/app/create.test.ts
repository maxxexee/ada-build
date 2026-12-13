import { describe, expect, it } from "vitest";

import { isRefusal, isRetryableRefusal } from "./create.js";

/**
 * A refusal is final: the transaction can never be in a block. Anything else
 * may still have reached the network, so the client polls the hash instead.
 * Getting this wrong is what made the wizard poll a dead hash for three
 * minutes after the node rejected a create step.
 */
describe("isRefusal", () => {
  it("treats a script rejection as final", () => {
    expect(
      isRefusal("spend: script evaluation failed: Spend[2] failed: Error evaluated script"),
    ).toBe(true);
  });

  it("treats an unknown input as final", () => {
    expect(isRefusal("BadInputsUTxO")).toBe(true);
    expect(isRefusal("The input is spent, BadInputsUTxO")).toBe(true);
  });

  it("does not treat a network failure as final", () => {
    expect(isRefusal("fetch failed")).toBe(false);
    expect(isRefusal("socket hang up")).toBe(false);
    expect(isRefusal("429 Too Many Requests")).toBe(false);
  });
});

/**
 * The create steps spend each other's outputs. A step that reaches the node
 * before its parent is refused with an unknown input and becomes valid once the
 * parent lands, so the same signed bytes are sent again.
 */
describe("isRetryableRefusal", () => {
  it("retries an unknown input", () => {
    expect(isRetryableRefusal("BadInputsUTxO")).toBe(true);
    expect(isRetryableRefusal("The input is spent, BadInputsUTxO")).toBe(true);
  });

  it("does not retry a script failure", () => {
    expect(isRetryableRefusal("spend: script evaluation failed: Spend[2] failed")).toBe(false);
  });
});
