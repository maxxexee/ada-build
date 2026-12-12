import type {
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

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...init.headers },
    });
  } catch {
    throw new ApiError(
      0,
      "api_unreachable",
      "The control API is not answering. Start it with npm run control in off-chain.",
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
}

function post<T>(path: string, payload: unknown): Promise<T> {
  return request<T>(path, { method: "POST", body: JSON.stringify(payload) });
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
  createStep: (step: CreateStepName, draft: string) =>
    post<CreateStepResult>(`/api/vaults/create/${step}`, { draft }),
  submit: (cbor: string, address: string | null, wait = true, witnesses?: string[]) =>
    post<{ txHash: string; confirmed: boolean }>("/api/tx/submit", {
      cbor,
      address,
      wait,
      ...(witnesses === undefined ? {} : { witnesses }),
    }),
  txStatus: (txHash: string, address: string) =>
    post<{ txHash: string; confirmed: boolean }>("/api/tx/status", { txHash, address }),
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
