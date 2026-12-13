import { describe, expect, it } from "vitest";

import { isRefusal } from "./create.js";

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
