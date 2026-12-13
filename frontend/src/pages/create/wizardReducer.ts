import { EMPTY_POLICY, type PolicyForm } from "./PolicyStep.js";
import { CREATE_STEPS, type PendingStep, type StepStatus } from "./steps.js";

export type Stage = "policy" | "agent" | "sign";

export type WizardState = {
  stage: Stage;
  form: PolicyForm;
  phrase: string;
  draft: string | null;
  progress: StepStatus[];
  activity: string | null;
  failure: string | null;
  pending: PendingStep | null;
  failedAt: number | null;
  busy: boolean;
  needsSeeds: boolean;
  /** A seed split that is sent and not yet indexed. */
  seedTx: string | null;
  startedAt: number;
  vaultAddress: string | null;
};

export type WizardAction =
  | { type: "stage"; stage: Stage }
  | { type: "form"; form: PolicyForm }
  | { type: "phrase"; phrase: string }
  | { type: "start" }
  | { type: "resume" }
  | { type: "time"; at: number }
  | { type: "activity"; text: string | null }
  | { type: "draft"; draft: string }
  | { type: "step"; index: number; status: StepStatus }
  | { type: "vault"; address: string }
  | { type: "failure"; index: number | null; message: string; pending: PendingStep | null; seeds?: boolean }
  | { type: "seeds" }
  | { type: "seedTx"; hash: string | null }
  | { type: "idle" }
  | { type: "reset" };

function waiting(): StepStatus[] {
  return CREATE_STEPS.map(() => "waiting");
}

export const INITIAL_WIZARD: WizardState = {
  stage: "policy",
  form: EMPTY_POLICY,
  phrase: "",
  draft: null,
  progress: waiting(),
  activity: null,
  failure: null,
  pending: null,
  failedAt: null,
  busy: false,
  needsSeeds: false,
  seedTx: null,
  startedAt: 0,
  vaultAddress: null,
};

export function wizardReducer(state: WizardState, action: WizardAction): WizardState {
  switch (action.type) {
    case "stage":
      return { ...state, stage: action.stage };
    case "form":
      return { ...state, form: action.form };
    case "phrase":
      return { ...state, phrase: action.phrase };
    case "start":
      return {
        ...state,
        progress: waiting(),
        activity: "Preparing the draft",
        failedAt: null,
        failure: null,
        pending: null,
        busy: true,
        needsSeeds: false,
        vaultAddress: null,
      };
    case "resume":
      return {
        ...state,
        activity: "Checking the transaction",
        failedAt: null,
        failure: null,
        busy: true,
      };
    case "time":
      return { ...state, startedAt: action.at };
    case "activity":
      return { ...state, activity: action.text };
    case "draft":
      // A draft means the seeds exist, so a sent split is no longer pending.
      return { ...state, draft: action.draft, seedTx: null };
    case "seedTx":
      return { ...state, seedTx: action.hash };
    case "step":
      return {
        ...state,
        progress: state.progress.map((value, at) =>
          at === action.index ? action.status : value,
        ),
      };
    case "vault":
      return { ...state, vaultAddress: action.address };
    case "failure":
      return {
        ...state,
        failure: action.message,
        failedAt: action.index,
        pending: action.pending,
        needsSeeds: action.seeds ?? false,
        activity: null,
        busy: false,
      };
    case "seeds":
      return {
        ...state,
        activity: "Waiting for your wallet signature",
        failure: null,
        needsSeeds: false,
        busy: true,
      };
    case "idle":
      return { ...state, busy: false, activity: null, pending: null };
    case "reset":
      return {
        ...INITIAL_WIZARD,
        form: state.form,
        phrase: state.phrase,
        stage: "agent",
      };
  }
}
