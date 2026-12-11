import { EMPTY_POLICY, type PolicyForm } from "./PolicyStep.js";
import { CREATE_STEPS, type StepStatus } from "./steps.js";

export type Stage = "policy" | "agent" | "sign";

export type WizardState = {
  stage: Stage;
  form: PolicyForm;
  phrase: string;
  draft: string | null;
  progress: StepStatus[];
  failedAt: number | null;
  failure: string | null;
  busy: boolean;
  vaultAddress: string | null;
};

export type WizardAction =
  | { type: "stage"; stage: Stage }
  | { type: "form"; form: PolicyForm }
  | { type: "phrase"; phrase: string }
  | { type: "start" }
  | { type: "draft"; draft: string }
  | { type: "step"; index: number; status: StepStatus }
  | { type: "vault"; address: string }
  | { type: "failure"; index: number | null; message: string }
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
  failedAt: null,
  failure: null,
  busy: false,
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
        failedAt: null,
        failure: null,
        busy: true,
        vaultAddress: null,
      };
    case "draft":
      return { ...state, draft: action.draft };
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
        busy: false,
      };
    case "idle":
      return { ...state, busy: false };
    case "reset":
      return {
        ...INITIAL_WIZARD,
        form: state.form,
        phrase: state.phrase,
        stage: "agent",
      };
  }
}
