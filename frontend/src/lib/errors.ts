import { ApiError } from "../api/client.js";

/** One place for turning failures into words a treasury operator can act on. */
export function describeError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "stale_draft") {
      return `${error.message}. Start the wizard again to pick fresh seeds.`;
    }
    if (error.code === "settlement_timeout") {
      return "The transaction was sent, but it is not in a block yet. Check again; the wizard reads the sent transaction before it builds a new one.";
    }
    if (error.code === "previous_step_unconfirmed") {
      return `${error.message}. The previous block is still indexing. Retry in a moment.`;
    }
    return error.message;
  }
  if (error instanceof Error) return error.message;
  return String(error);
}
