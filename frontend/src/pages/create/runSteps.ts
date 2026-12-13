import { api, ApiError } from "../../api/client.js";
import type { TxEnvelope } from "../../api/types.js";
import { describeError } from "../../lib/errors.js";
import { submissionOf, waitForTx } from "../../lib/tx.js";
import {
  CREATE_STEPS,
  SETTLE_ATTEMPTS,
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

const LAST_INDEX = CREATE_STEPS.length - 1;
/** The server holds a submit open until the transaction is indexed. */
const SERVER_WAIT_SECONDS = 90;

/**
 * A network error or a 504 arrives after the server may already have broadcast
 * the transaction. Those are the only failures worth checking on chain.
 *
 * A 502 with `chain_rejected` is the node's own refusal: that transaction will
 * never be in a block, so polling for it only wastes three minutes.
 */
function isAmbiguous(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  if (error.code === "chain_rejected") return false;
  return (
    error.status === 0 ||
    error.status === 502 ||
    error.status === 503 ||
    error.status === 504 ||
    error.code === "bad_response"
  );
}

function failed(
  address: string | null,
  message: string,
  pending: PendingStep | null = null,
): RunResult {
  return { address, failedAt: 0, message, pending };
}

/**
 * Build, sign and send the create.
 *
 * The API answers with every transaction the vault needs: the settings script
 * first, then the vault NFT with its three spenders and the deposit. Each is
 * signed in turn and waits for a block before the next, so a failure names the
 * transaction that stopped and nothing after it is sent.
 */
export async function runCreateSteps(input: RunInput): Promise<RunResult> {
  input.onStep(0, "active");
  input.onActivity("Building the transactions");

  let txs: TxEnvelope[];
  let address = input.address;
  try {
    const plan = await api.createVault(input.draft);
    input.onDraft(plan.draft);
    if (plan.address) input.onAddress(plan.address);
    address = plan.address;
    txs = plan.txs;
  } catch (error) {
    input.onStep(0, "error");
    return failed(address, describeError(error));
  }

  if (txs.length === 0) {
    // The chain already holds the vault: an earlier attempt sent it and the
    // response never arrived. Nothing to sign.
    input.onStep(0, "done");
    return { address, failedAt: null, message: null, pending: null };
  }

  for (let index = 0; index < txs.length; index += 1) {
    const tx = txs[index]!;
    const label =
      txs.length === 1 ? "Transaction" : `Signature ${index + 1} of ${txs.length}`;

    input.onActivity(`${label}: approve it in your wallet`);
    let signed: string;
    try {
      signed = await input.sign(tx.cbor);
    } catch (error) {
      input.onStep(0, "error");
      return failed(address, describeError(error));
    }

    input.onActivity(`${label}: sent, waiting for a block (up to ${SERVER_WAIT_SECONDS} seconds)`);
    try {
      const submission = submissionOf(tx.cbor, signed);
      // The server answers at once and sends behind the response, so no proxy
      // timeout can hide whether the transaction went out.
      await api.submit(submission.cbor, input.admin, false, submission.witnesses);
    } catch (error) {
      if (!isAmbiguous(error)) {
        const refused =
          error instanceof ApiError && error.code === "chain_rejected"
            ? "The chain refused this transaction. Nothing was sent. "
            : "";
        input.onStep(0, "error");
        return failed(address, refused + describeError(error));
      }
      input.onActivity(`${label}: checking whether the transaction landed`);
      const landed = await waitForTx(tx.hash, input.admin, { attempts: 15 }).catch(
        () => false,
      );
      if (!landed) {
        return failed(address, describeError(error), { index: 0, hash: tx.hash });
      }
    }

    let landed = false;
    try {
      landed = await waitForTx(tx.hash, input.admin, {
        attempts: SETTLE_ATTEMPTS,
        onAttempt: (attempt) =>
          input.onActivity(`${label}: waiting for a block (${attempt + 1})`),
      });
    } catch (error) {
      return failed(address, describeError(error), { index: 0, hash: tx.hash });
    }
    if (!landed) {
      return failed(
        address,
        `${label} is sent but not in a block yet. Nothing is rebuilt; check again.`,
        { index: 0, hash: tx.hash },
      );
    }
  }

  input.onStep(LAST_INDEX, "done");
  return { address, failedAt: null, message: null, pending: null };
}
