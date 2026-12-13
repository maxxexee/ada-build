import { api, ApiError } from "../../api/client.js";
import type { CreateStepName, CreateStepResult } from "../../api/types.js";
import { describeError } from "../../lib/errors.js";
import { submissionOf } from "../../lib/tx.js";
import {
  CONFIRM_ATTEMPTS,
  CONFIRM_DELAY_MS,
  CREATE_STEPS,
  PENDING_ATTEMPTS,
  type PendingStep,
  type StepStatus,
} from "./steps.js";

export type RunResult = {
  address: string | null;
  failedAt: number | null;
  message: string | null;
  pending: PendingStep | null;
};

type RunInput = {
  draft: string;
  from: number;
  admin: string;
  address: string | null;
  sign: (cbor: string) => Promise<string>;
  onStep: (index: number, status: StepStatus) => void;
  onActivity: (text: string) => void;
  onDraft: (draft: string) => void;
  onAddress: (address: string) => void;
};

type StepOutcome =
  | { kind: "landed"; draft: string; address: string | null; hash: string }
  | { kind: "failed"; message: string; pending: PendingStep | null };

const LAST_INDEX = CREATE_STEPS.length - 1;
/** The server holds a submit open until the transaction is indexed. */
const SERVER_WAIT_SECONDS = 90;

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
 * True once the chain indexes the transaction. Each call can wait 90 seconds
 * on the server side, so callers pass one attempt unless they can be slow.
 */
export async function checkPending(hash: string, admin: string): Promise<boolean> {
  for (let attempt = 0; attempt < PENDING_ATTEMPTS; attempt += 1) {
    const status = await api.txStatus(hash, admin);
    if (status.confirmed) return true;
  }
  return false;
}

/**
 * A network error or a 504 arrives after the server may already have broadcast
 * the transaction. Those are the only failures worth checking on chain.
 */
function isAmbiguous(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 0 || error.status === 504);
}

async function runStep(
  input: RunInput,
  index: number,
  draft: string,
  address: string | null,
): Promise<StepOutcome> {
  const label = `Step ${index + 1} of ${CREATE_STEPS.length}`;
  input.onStep(index, "active");
  input.onActivity(`${label}: building the transaction`);

  let built: CreateStepResult;
  try {
    built = await buildWithRetry(CREATE_STEPS[index]!.name, draft);
  } catch (error) {
    return { kind: "failed", message: describeError(error), pending: null };
  }
  input.onDraft(built.draft);
  const nextAddress = built.address ?? address;
  if (built.address) input.onAddress(built.address);

  input.onActivity(`${label}: approve it in your wallet`);
  let signed: string;
  try {
    signed = await input.sign(built.tx.cbor);
  } catch (error) {
    return { kind: "failed", message: describeError(error), pending: null };
  }

  const submission = submissionOf(built.tx.cbor, signed);
  input.onActivity(`${label}: sent, waiting for a block (up to ${SERVER_WAIT_SECONDS} seconds)`);
  try {
    // The server holds the request until the transaction is indexed. `wait:false`
    // only takes effect on an instance that runs with fast create enabled.
    await api.submit(submission.cbor, input.admin, false, submission.witnesses);
  } catch (error) {
    if (!isAmbiguous(error)) {
      return { kind: "failed", message: describeError(error), pending: null };
    }
    input.onActivity(`${label}: checking whether the transaction landed`);
    if (await checkPending(built.tx.hash, input.admin).catch(() => false)) {
      return { kind: "landed", draft: built.draft, address: nextAddress, hash: built.tx.hash };
    }
    return {
      kind: "failed",
      message: describeError(error),
      pending: { index, hash: built.tx.hash },
    };
  }
  return { kind: "landed", draft: built.draft, address: nextAddress, hash: built.tx.hash };
}

/**
 * Build, sign and send the remaining create steps in order.
 *
 * A step that is sent but not yet in a block is returned as `pending`, so a
 * retry checks that transaction instead of rebuilding a step the chain may
 * already hold.
 */
export async function runCreateSteps(input: RunInput): Promise<RunResult> {
  let draft = input.draft;
  let address = input.address;
  let index = input.from;
  let lastHash = "";

  while (index < CREATE_STEPS.length) {
    const outcome = await runStep(input, index, draft, address);
    if (outcome.kind === "failed") {
      input.onStep(index, "error");
      return { address, failedAt: index, message: outcome.message, pending: outcome.pending };
    }
    draft = outcome.draft;
    address = outcome.address;
    lastHash = outcome.hash;
    input.onStep(index, "done");
    index += 1;
  }

  input.onActivity("All four transactions are sent. Waiting for the last block");
  if (!(await checkPending(lastHash, input.admin).catch(() => false))) {
    return {
      address,
      failedAt: null,
      pending: { index: LAST_INDEX, hash: lastHash },
      message:
        "All four transactions are sent. The last one is not in a block yet. Check again; nothing is rebuilt.",
    };
  }
  return { address, failedAt: null, message: null, pending: null };
}
