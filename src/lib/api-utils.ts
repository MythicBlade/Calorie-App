import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { getCurrentUserId, verifyOptionalPasscode } from "./auth";

export class BadRequestError extends Error {
  constructor(message = "Bad request") {
    super(message);
    this.name = "BadRequestError";
  }
}

export class NotFoundError extends Error {
  constructor(message = "Resource not found") {
    super(message);
    this.name = "NotFoundError";
  }
}

export class ConflictError extends Error {
  constructor(message = "Conflict") {
    super(message);
    this.name = "ConflictError";
  }
}

export class PayloadTooLargeError extends Error {
  constructor(message = "Request payload too large") {
    super(message);
    this.name = "PayloadTooLargeError";
  }
}

export class UpstreamApiError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 502, code = "UPSTREAM_ERROR") {
    super(message);
    this.name = "UpstreamApiError";
    this.status = status;
    this.code = code;
  }
}

export class GeminiConfigError extends Error {
  constructor(message = "GEMINI_API_KEY is not configured on the server.") {
    super(message);
    this.name = "GeminiConfigError";
  }
}

export async function authorizeRequest(
  req: Request
): Promise<{ userId: string } | NextResponse> {
  if (!verifyOptionalPasscode(req)) {
    return NextResponse.json(
      { error: "Passcode required or invalid." },
      { status: 401 }
    );
  }
  const userId = await getCurrentUserId(req);
  return { userId };
}

export async function readJsonBody(
  req: Request,
  maxBytes = 256 * 1024,
  options?: { allowEmpty?: boolean }
): Promise<unknown> {
  const allowEmpty = Boolean(options?.allowEmpty);
  const contentLength = req.headers.get("content-length");
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new PayloadTooLargeError(
        `Request body exceeds ${Math.round(maxBytes / 1024)} KB limit.`
      );
    }
  }

  if (!req.body) {
    if (allowEmpty) return undefined;
    throw new BadRequestError("Request body is empty.");
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new PayloadTooLargeError(
            `Request body exceeds ${Math.round(maxBytes / 1024)} KB limit.`
          );
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  if (total === 0) {
    if (allowEmpty) return undefined;
    throw new BadRequestError("Request body is empty.");
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const text = new TextDecoder("utf-8", { fatal: false }).decode(combined);
  if (!text.trim()) {
    if (allowEmpty) return undefined;
    throw new BadRequestError("Request body is empty.");
  }

  try {
    return JSON.parse(text);
  } catch {
    throw new BadRequestError("Invalid JSON request body.");
  }
}

export function handleApiError(err: unknown): NextResponse {
  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        error: "Validation failed",
        details: err.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      },
      { status: 400 }
    );
  }
  if (err instanceof BadRequestError || err instanceof RangeError) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
  if (err instanceof NotFoundError) {
    return NextResponse.json({ error: err.message }, { status: 404 });
  }
  if (err instanceof ConflictError) {
    return NextResponse.json({ error: err.message }, { status: 409 });
  }
  if (err instanceof PayloadTooLargeError) {
    return NextResponse.json({ error: err.message }, { status: 413 });
  }
  if (err instanceof GeminiConfigError) {
    return NextResponse.json(
      { error: err.message, code: "GEMINI_UNCONFIGURED" },
      { status: 503 }
    );
  }
  if (err instanceof UpstreamApiError) {
    return NextResponse.json(
      { error: err.message, code: err.code },
      { status: err.status }
    );
  }

  console.error("[api-error]", err);
  return NextResponse.json(
    { error: "Internal server error" },
    { status: 500 }
  );
}
