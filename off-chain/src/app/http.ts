import type { NextFunction, Request, Response } from "express";

/** A failure the API can describe to a client, with its contract code. */

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export function sendError(response: Response, error: unknown): void {
  if (error instanceof HttpError) {
    response
      .status(error.status)
      .json({ error: error.code, message: error.message });
    return;
  }
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[api] ${message}`);
  response
    .status(500)
    .json({ error: "internal_error", message: "The request could not be completed" });
}

type Handler = (request: Request, response: Response) => Promise<unknown>;

/** Wrap an async route so a thrown failure becomes a contract-shaped reply. */
export function route(handler: Handler) {
  return (request: Request, response: Response, next: NextFunction): void => {
    handler(request, response).catch((error: unknown) => {
      next(error);
    });
  };
}
