import { useReducer, useRef } from "react";

import { loadAgent } from "../../agent/key.js";
import { api, ApiError } from "../../api/client.js";
import type { DraftInput } from "../../api/types.js";
import { describeError } from "../../lib/errors.js";
import { submissionOf, waitForTx } from "../../lib/tx.js";
import { navigate } from "../../router.js";
import { runCreateSteps } from "./runSteps.js";
import { CREATE_STEPS, SETTLE_ATTEMPTS, type PendingStep } from "./steps.js";
import { INITIAL_WIZARD, wizardReducer } from "./wizardReducer.js";

const LAST_INDEX = CREATE_STEPS.length - 1;

export function useCreateWizard(
  admin: string | null,
  sign: (cbor: string) => Promise<string>,
) {
  const [state, dispatch] = useReducer(wizardReducer, INITIAL_WIZARD);
  // The runner reports through dispatches, so the latest draft and vault
  // address are kept here for a resume that starts from a timeout, not a click.
  const latest = useRef<{ draft: string; address: string | null }>({
    draft: "",
    address: null,
  });

  function draftInput(agentAddress: string): DraftInput | null {
    if (!admin) return null;
    return {
      adminAddress: admin,
      agentAddress,
      config: {
        perPaymentUsdm: state.form.perPayment,
        dailyUsdm: state.form.daily,
        windowHours: Number(state.form.windowHours),
        allowlist: state.form.allowlist
          .filter((entry) => entry.address.trim() !== "")
          .map((entry) => ({
            address: entry.address.trim(),
            name: entry.name.trim(),
          })),
      },
      depositUsdm: state.form.deposit,
    };
  }

  function finish(address: string | null) {
    dispatch({ type: "idle" });
    if (address) {
      const target = address;
      window.setTimeout(() => navigate(`/vault/${target}`), 700);
    }
  }

  async function start() {
    if (!admin) return;
    dispatch({ type: "time", at: Date.now() });
    dispatch({ type: "start" });
    // Show the four steps at once, so the draft call is not a silent wait.
    dispatch({ type: "stage", stage: "sign" });
    try {
      const input = draftInput(loadAgent(state.phrase).address);
      if (!input) throw new Error("Connect your admin wallet first.");
      const created = await api.draft(input);
      dispatch({ type: "draft", draft: created.draft });
      await run(created.draft, 0, null);
    } catch (error) {
      const seeds = error instanceof ApiError && error.code === "insufficient_seeds";
      dispatch({
        type: "failure",
        index: null,
        message: describeError(error),
        pending: null,
        seeds,
      });
    }
  }

  /**
   * One extra signature: two pure ADA UTxOs, then the draft runs again. A split
   * that is already sent is checked, never sent twice.
   */
  async function prepareSeeds() {
    if (!admin) return;
    if (state.seedTx) {
      await settleSeeds(state.seedTx);
      return;
    }
    dispatch({ type: "seeds" });
    let hash = "";
    try {
      const split = await api.seeds(admin);
      const signed = await sign(split.tx.cbor);
      const submission = submissionOf(split.tx.cbor, signed);
      await api.submit(submission.cbor, admin, false, submission.witnesses);
      hash = split.tx.hash;
      dispatch({ type: "seedTx", hash });
    } catch (error) {
      dispatch({
        type: "failure",
        index: null,
        message: describeError(error),
        pending: null,
        seeds: true,
      });
      return;
    }
    await settleSeeds(hash);
  }

  async function settleSeeds(hash: string) {
    let landed = false;
    try {
      landed = await waitForTx(hash, admin ?? "", {
        attempts: SETTLE_ATTEMPTS,
        onAttempt: (attempt) =>
          dispatch({ type: "activity", text: `Waiting for the split to land (${attempt + 1})` }),
      });
    } catch (error) {
      dispatch({
        type: "failure",
        index: null,
        message: describeError(error),
        pending: null,
        seeds: true,
      });
      return;
    }
    if (!landed) {
      dispatch({
        type: "failure",
        index: null,
        message: "The split is sent but still not in a block. Check the split again in a minute.",
        pending: null,
        seeds: true,
      });
      return;
    }
    // The split is on chain; the next draft decides whether it was enough.
    dispatch({ type: "seedTx", hash: null });
    await start();
  }

  async function run(draft: string, from: number, address: string | null) {
    if (!admin) return;
    latest.current = { draft, address };
    dispatch({ type: "stage", stage: "sign" });
    const result = await runCreateSteps({
      draft,
      from,
      admin,
      address,
      sign,
      onStep: (index, status) => dispatch({ type: "step", index, status }),
      onActivity: (text) => dispatch({ type: "activity", text }),
      onDraft: (next) => {
        latest.current.draft = next;
        dispatch({ type: "draft", draft: next });
      },
      onAddress: (next) => {
        latest.current.address = next;
        dispatch({ type: "vault", address: next });
      },
    });
    if (result.message) {
      dispatch({
        type: "failure",
        index: result.failedAt,
        message: result.message,
        pending: result.pending,
      });
      // A sent transaction is not a failure the user should have to chase.
      if (result.pending) {
        void settlePending(result.pending, latest.current.draft, latest.current.address);
      }
      return;
    }
    finish(result.address);
  }

  /** Builds the step again, for a transaction the chain let die. */
  function rebuild() {
    const { draft, failedAt, pending, vaultAddress } = state;
    if (!admin || !draft) return;
    dispatch({ type: "time", at: Date.now() });
    dispatch({ type: "resume" });
    void run(draft, pending?.index ?? failedAt ?? 0, vaultAddress);
  }

  function retry() {
    const { draft, failedAt, pending, vaultAddress } = state;
    if (!admin || !draft) return;
    dispatch({ type: "time", at: Date.now() });
    if (!pending) {
      dispatch({ type: "resume" });
      void run(draft, failedAt ?? 0, vaultAddress);
      return;
    }
    void settlePending(pending, draft, vaultAddress);
  }

  async function settlePending(
    pending: PendingStep,
    draft: string,
    vaultAddress: string | null,
  ) {
    dispatch({ type: "resume" });
    dispatch({ type: "activity", text: `Step ${pending.index + 1} of 4: checking the sent transaction` });
    let landed = false;
    try {
      landed = await waitForTx(pending.hash, admin ?? "", {
        attempts: SETTLE_ATTEMPTS,
        onAttempt: (attempt) =>
          dispatch({ type: "activity", text: `Checking the sent transaction (${attempt + 1})` }),
      });
    } catch (error) {
      dispatch({
        type: "failure",
        index: pending.index,
        message: describeError(error),
        pending,
      });
      return;
    }
    if (!landed) {
      dispatch({
        type: "failure",
        index: pending.index,
        message: `Step ${pending.index + 1} is sent but still not in a block. Check again in a minute, or start a new draft.`,
        pending,
      });
      return;
    }
    dispatch({ type: "step", index: pending.index, status: "done" });
    if (pending.index >= LAST_INDEX) {
      finish(vaultAddress);
      return;
    }
    await run(draft, pending.index + 1, vaultAddress);
  }

  return {
    ...state,
    setStage: (stage: "policy" | "agent") => dispatch({ type: "stage", stage }),
    setForm: (form: typeof state.form) => dispatch({ type: "form", form }),
    setPhrase: (phrase: string) => dispatch({ type: "phrase", phrase }),
    start: () => void start(),
    prepareSeeds: () => void prepareSeeds(),
    retry,
    rebuild,
    restart: () => dispatch({ type: "reset" }),
  };
}
