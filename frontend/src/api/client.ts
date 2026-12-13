import type {
  CreatePlanResult,
  CreateStepName,
  CreateStepResult,
  DraftInput,
  Health,
  PaymentRow,
  PaymentRequirement,
  SpendBuild,
  TxEnvelope,
  VaultSummary,
  VaultView,
} from "./types.js";

/** Typed access to the control API, with its error codes preserved. */

const BASE = (import.meta.env.VITE_API_BASE ?? "").replace(/\/$/, "");

const REQUEST_TIMEOUT_MS = 45_000;
/** A create step or submit can be held open by the server while a block lands. */
const CHAIN_TIMEOUT_MS = 120_000;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function readMessage(body: unknown, status: number): { code: string; message: string } {
  if (body !== null && typeof body === "object") {
    const { error, message } = body as Record<string, unknown>;
    if (typeof error === "string" && typeof message === "string") {
      return { code: error, message };
    }
  }
  return { code: "http_error", message: `The API answered ${status}` };
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response: Response;
    try {
      response = await fetch(`${BASE}${path}`, {
        ...init,
        signal: controller.signal,
        headers: { "Content-Type": "application/json", ...init.headers },
      });
    } catch (error) {
      const timedOut = error instanceof DOMException && error.name === "AbortError";
      throw timedOut
        ? new ApiError(
            0,
            "api_timeout",
            `The control API did not answer within ${Math.round(timeoutMs / 1000)} seconds. Try again.`,
          )
        : new ApiError(
            0,
            "api_unreachable",
            "Cannot reach the control API. Check your connection and try again.",
          );
    }
    const raw = await response.text();
    let body: unknown = null;
    if (raw !== "") {
      try {
        body = JSON.parse(raw);
      } catch {
        throw new ApiError(
          response.status,
          "bad_response",
          "The API returned a non-JSON response. Check that the control API is running.",
        );
      }
    }
    if (!response.ok) {
      const { code, message } = readMessage(body, response.status);
      throw new ApiError(response.status, code, message);
    }
    return body as T;
  } finally {
    window.clearTimeout(timer);
  }
}

function post<T>(
  path: string,
  payload: unknown,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<T> {
  return request<T>(
    path,
    { method: "POST", body: JSON.stringify(payload) },
    timeoutMs,
  );
}

export const api = {
  health: () => request<Health>("/api/health"),
  vaults: (admin: string) =>
    request<{ vaults: VaultSummary[] }>(`/api/vaults?admin=${encodeURIComponent(admin)}`),
  vault: (address: string) =>
    request<VaultView>(`/api/vaults/${encodeURIComponent(address)}`),
  payments: (address: string, limit = 25) =>
    request<{ payments: PaymentRow[] }>(
      `/api/vaults/${encodeURIComponent(address)}/payments?limit=${limit}`,
    ),
  draft: (input: DraftInput) => post<{ draft: string }>("/api/vaults/draft", input),
  seeds: (adminAddress: string) =>
    post<{ tx: TxEnvelope }>("/api/vaults/seeds", { adminAddress }, CHAIN_TIMEOUT_MS),
  createStep: (step: CreateStepName, draft: string) =>
    post<CreateStepResult>(`/api/vaults/create/${step}`, { draft }, CHAIN_TIMEOUT_MS),
  createVault: (draft: string) =>
    post<CreatePlanResult>("/api/vaults/create", { draft }, CHAIN_TIMEOUT_MS),
  submit: (cbor: string, address: string | null, wait = true, witnesses?: string[]) =>
    post<{ txHash: string; confirmed: boolean }>(
      "/api/tx/submit",
      {
        cbor,
        address,
        wait,
        ...(witnesses === undefined ? {} : { witnesses }),
      },
      CHAIN_TIMEOUT_MS,
    ),
  txStatus: (txHash: string, address: string) =>
    post<{ txHash: string; confirmed: boolean; failed?: string | null }>(
      "/api/tx/status",
      { txHash, address },
      CHAIN_TIMEOUT_MS,
    ),
  spend: (address: string, merchantUrl: string, requirement: PaymentRequirement) =>
    post<SpendBuild>(`/api/vaults/${encodeURIComponent(address)}/spend`, {
      merchantUrl,
      requirement,
    }),
  revoke: (address: string, adminAddress: string) =>
    post<{ tx: TxEnvelope }>(
      `/api/vaults/${encodeURIComponent(address)}/revoke`,
      { adminAddress },
    ),
};
