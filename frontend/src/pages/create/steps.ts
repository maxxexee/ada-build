import type { CreateStepName } from "../../api/types.js";

export type StepStatus = "waiting" | "active" | "done" | "error";

/** A broadcast transaction the wizard has not seen in a block yet. */
export type PendingStep = { index: number; hash: string };

export type CreateStep = {
  name: CreateStepName;
  title: string;
  detail: string;
};

export const CREATE_STEPS: CreateStep[] = [
  {
    name: "settings",
    title: "Launch the settings script",
    detail: "Records the agent key as the only member.",
  },
  {
    name: "wallet",
    title: "Mint the vault NFT",
    detail: "The NFT is the vault. Its address cannot be spoofed.",
  },
  {
    name: "permissions",
    title: "Install the three spenders",
    detail: "Policy, merchant allowlist and fee cap, published as reference scripts.",
  },
  {
    name: "fund",
    title: "Deposit and give the agent its fee ADA",
    detail: "Moves your ADA and the deposit into the vault, and 5 ADA to the agent.",
  },
];

export const CONFIRM_DELAY_MS = 5_000;
export const CONFIRM_ATTEMPTS = 12;
/** Three minutes of polling at four seconds, enough for a slow preprod block. */
export const SETTLE_ATTEMPTS = 45;
