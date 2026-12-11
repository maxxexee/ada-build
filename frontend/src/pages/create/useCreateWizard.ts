import { useReducer } from "react";

import { loadAgent } from "../../agent/key.js";
import { api } from "../../api/client.js";
import type { DraftInput } from "../../api/types.js";
import { describeError } from "../../lib/errors.js";
import { navigate } from "../../router.js";
import { runCreateSteps } from "./runSteps.js";
import { INITIAL_WIZARD, wizardReducer } from "./wizardReducer.js";

export function useCreateWizard(
  admin: string | null,
  sign: (cbor: string) => Promise<string>,
) {
  const [state, dispatch] = useReducer(wizardReducer, INITIAL_WIZARD);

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

  async function start() {
    if (!admin) return;
    dispatch({ type: "start" });
    try {
      const input = draftInput(loadAgent(state.phrase).address);
      if (!input) return;
      const created = await api.draft(input);
      dispatch({ type: "draft", draft: created.draft });
      await run(created.draft, 0);
    } catch (error) {
      dispatch({ type: "failure", index: null, message: describeError(error) });
    }
  }

  async function run(draft: string, from: number) {
    if (!admin) return;
    dispatch({ type: "stage", stage: "sign" });
    const result = await runCreateSteps({
      draft,
      from,
      admin,
      sign,
      onStep: (index, status) => dispatch({ type: "step", index, status }),
      onDraft: (next) => dispatch({ type: "draft", draft: next }),
      onAddress: (address) => dispatch({ type: "vault", address }),
    });
    if (result.message) {
      dispatch({ type: "failure", index: result.failedAt, message: result.message });
      return;
    }
    dispatch({ type: "idle" });
    if (result.address) {
      const target = result.address;
      window.setTimeout(() => navigate(`/vault/${target}`), 700);
    }
  }

  function retry() {
    if (state.draft && state.failedAt !== null) void run(state.draft, state.failedAt);
  }

  return {
    ...state,
    setStage: (stage: "policy" | "agent") => dispatch({ type: "stage", stage }),
    setForm: (form: typeof state.form) => dispatch({ type: "form", form }),
    setPhrase: (phrase: string) => dispatch({ type: "phrase", phrase }),
    start: () => void start(),
    retry,
    restart: () => dispatch({ type: "reset" }),
  };
}
