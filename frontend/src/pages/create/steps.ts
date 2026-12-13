import type { CreateStepName } from "../../api/types.js";

export type StepStatus = "waiting" | "active" | "done" | "error";

/** A broadcast transaction the wizard has not seen in a block yet. */
export type PendingStep = { index: number; hash: string };

export type CreateStep = {
  name: CreateStepName;
  title: string;
  detail: string;
};

/**
 * The create is one request and one or two signatures. The API decides the
 * count: the settings script is its own transaction because the five Plutus
 * scripts do not fit in one 16 384 byte transaction.
 */
export const CREATE_STEPS: CreateStep[] = [
  {
    name: "create",
    title: "Create the vault",
    detail:
      "The settings script, the vault NFT, the three spenders and your deposit. Sign each transaction the API builds.",
  },
];

export const CONFIRM_DELAY_MS = 5_000;
export const CONFIRM_ATTEMPTS = 12;
/** Three minutes of polling at four seconds, enough for a slow preprod block. */
export const SETTLE_ATTEMPTS = 45;
