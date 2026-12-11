import { api, ApiError } from "../../api/client.js";
import type { CreateStepName, CreateStepResult } from "../../api/types.js";
import { describeError } from "../../lib/errors.js";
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

/** Build, sign and confirm the remaining create steps in order. */
export async function runCreateSteps(input: RunInput): Promise<RunResult> {
  let current = input.draft;
  let index = input.from;
  let address: string | null = null;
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
      await api.submit(signed, input.admin);
      input.onStep(index, "done");
    }
    return { address, failedAt: null, message: null };
  } catch (error) {
    input.onStep(index, "error");
    return { address, failedAt: index, message: describeError(error) };
  }
}
