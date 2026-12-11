import { ApiError } from "../api/client.js";

/** One place for turning failures into words a treasury operator can act on. */
export function describeError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "stale_draft") {
      return `${error.message}. Start the wizard again to pick fresh seeds.`;
    }
    return error.message;
  }
  if (error instanceof Error) return error.message;
  return String(error);
}
