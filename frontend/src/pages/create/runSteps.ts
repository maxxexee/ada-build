import { api, ApiError } from "../../api/client.js";
import type { CreateStepName, CreateStepResult } from "../../api/types.js";
import { describeError } from "../../lib/errors.js";
import { submissionOf } from "../../lib/tx.js";
import { CONFIRM_ATTEMPTS, CONFIRM_DELAY_MS, CREATE_STEPS, type StepStatus } from "./steps.js";

export type RunResult = {
  address: string | null;
  failedAt: number | null;
  message: string | null;
};

type RunInput = {
  draft: string;
  from: number;
  admin: string;
  sign: (cbor: string) => Promise<string>;
  onStep: (index: number, status: StepStatus) => void;
  onDraft: (draft: string) => void;
  onAddress: (address: string) => void;
};

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

/** `previous_step_unconfirmed` means the last block is not indexed yet. */
async function buildWithRetry(
  name: CreateStepName,
  draft: string,
): Promise<CreateStepResult> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await api.createStep(name, draft);
    } catch (error) {
      const retryable =
        error instanceof ApiError &&
        error.code === "previous_step_unconfirmed" &&
        attempt < CONFIRM_ATTEMPTS;
      if (!retryable) throw error;
      await delay(CONFIRM_DELAY_MS);
    }
  }
}

/**
 * The last transaction spends what the one before it made, so its inclusion is
 * proof that the whole chain landed. Waits for it once, at the end.
 */
async function waitForInclusion(txHash: string, admin: string): Promise<void> {
  const status = await api.txStatus(txHash, admin);
  if (!status.confirmed) {
    throw new ApiError(
      504,
      "settlement_timeout",
      "All four transactions are sent; the last one has not reached a block yet. The vault appears on the overview once it lands.",
    );
  }
}

/**
 * Build, sign and broadcast the remaining create steps in order.
 *
 * Each step is built against the one before it before the chain indexes it, so
 * the four transactions go out back to back instead of waiting on four blocks.
 */
export async function runCreateSteps(input: RunInput): Promise<RunResult> {
  let current = input.draft;
  let index = input.from;
  let address: string | null = null;
  let lastTx = "";
  try {
    for (; index < CREATE_STEPS.length; index += 1) {
      input.onStep(index, "active");
      const built = await buildWithRetry(CREATE_STEPS[index]!.name, current);
      current = built.draft;
      input.onDraft(current);
      if (built.address) {
        address = built.address;
        input.onAddress(address);
      }
      const signed = await input.sign(built.tx.cbor);
      const submission = submissionOf(built.tx.cbor, signed);
      await api.submit(submission.cbor, input.admin, false, submission.witnesses);
      lastTx = built.tx.hash;
      input.onStep(index, "done");
    }
  } catch (error) {
    input.onStep(index, "error");
    return { address, failedAt: index, message: describeError(error) };
  }
  // Nothing is left to sign here, so a slow block is reported, not retried.
  try {
    await waitForInclusion(lastTx, input.admin);
  } catch (error) {
    return { address, failedAt: null, message: describeError(error) };
  }
  return { address, failedAt: null, message: null };
}
