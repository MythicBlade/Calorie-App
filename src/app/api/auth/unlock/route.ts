import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJsonBody } from "@/lib/api-utils";
import {
  SESSION_COOKIE_NAME,
  checkUnlockRateLimit,
  clearUnlockFailures,
  computeSessionToken,
  getClientRateLimitKey,
  isPasscodeEnabled,
  recordUnlockFailure,
  verifyPasscodeSecret,
} from "@/lib/auth";

const UnlockBodySchema = z.object({
  passcode: z.string().min(1).max(256),
});

function isHttpsRequest(req: Request): boolean {
  const proto = req.headers.get("x-forwarded-proto");
  if (proto) return proto.split(",")[0].trim().toLowerCase() === "https";
  return req.url.startsWith("https://");
}

function buildCookieHeader(
  value: string,
  maxAgeSec: number,
  secure: boolean
): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSec}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export async function POST(req: Request) {
  try {
    const rateKey = getClientRateLimitKey(req);
    const limit = checkUnlockRateLimit(rateKey);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many unlock attempts. Try again later." },
        {
          status: 429,
          headers: { "Retry-After": String(limit.retryAfterSec) },
        }
      );
    }

    const body = await readJsonBody(req, 16 * 1024);
    const parsed = UnlockBodySchema.parse(body);

    if (!isPasscodeEnabled()) {
      return NextResponse.json({ ok: true, passcodeEnabled: false });
    }

    const secure = isHttpsRequest(req);
    if (!verifyPasscodeSecret(parsed.passcode.trim())) {
      recordUnlockFailure(rateKey);
      const res = NextResponse.json(
        { error: "Incorrect passcode." },
        { status: 401 }
      );
      res.headers.set("Set-Cookie", buildCookieHeader("", 0, secure));
      return res;
    }

    clearUnlockFailures(rateKey);
    const expected = process.env.APP_PASSCODE!.trim();
    const token = computeSessionToken(expected);
    const res = NextResponse.json({ ok: true, passcodeEnabled: true });
    res.headers.set("Set-Cookie", buildCookieHeader(token, 2_592_000, secure));
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: Request) {
  const secure = isHttpsRequest(req);
  const res = NextResponse.json({ ok: true });
  res.headers.set("Set-Cookie", buildCookieHeader("", 0, secure));
  return res;
}
