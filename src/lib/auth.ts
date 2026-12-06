import crypto from "node:crypto";

export const DEFAULT_USER_ID = "default-user";
export const SESSION_COOKIE_NAME = "calorie_session";

const MAX_UNLOCK_ATTEMPTS = 10;
const UNLOCK_WINDOW_MS = 15 * 60 * 1000;

interface RateLimitEntry {
  timestamps: number[];
}

const unlockFailures = new Map<string, RateLimitEntry>();

/**
 * Centralized user scoping abstraction.
 * Currently resolves to the single local user while preserving `users` and `user_id`
 * foreign keys across every table so multi-user session/JWT auth can drop in later
 * without schema rewrites.
 */
export async function getCurrentUserId(_req?: Request): Promise<string> {
  void _req;
  return DEFAULT_USER_ID;
}

function parseCookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      const raw = part.slice(idx + 1).trim();
      try {
        return decodeURIComponent(raw);
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * Compares two secrets via fixed-length SHA-256 digests so timingSafeEqual
 * never reveals the byte length of APP_PASSCODE.
 */
export function timingSafeMatch(a: string, b: string): boolean {
  const hashA = crypto.createHash("sha256").update(a, "utf8").digest();
  const hashB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function computeSessionToken(passcode: string): string {
  return crypto
    .createHmac("sha256", passcode)
    .update("macropulse-session-v1")
    .digest("hex");
}

export function isPasscodeEnabled(): boolean {
  return Boolean(process.env.APP_PASSCODE && process.env.APP_PASSCODE.trim().length > 0);
}

export function verifyPasscodeSecret(candidate: string): boolean {
  const expected = process.env.APP_PASSCODE?.trim();
  if (!expected) return true;
  return timingSafeMatch(candidate, expected);
}

/**
 * Optional self-hosting passcode gate. Always inspects request headers so Next.js
 * treats calling GET handlers as request-time dynamic routes.
 */
export function verifyOptionalPasscode(req: Request): boolean {
  const headerVal = req.headers.get("x-app-passcode")?.trim();
  const cookieHeader = req.headers.get("cookie");
  const expected = process.env.APP_PASSCODE?.trim();
  if (!expected) return true;

  if (headerVal && timingSafeMatch(headerVal, expected)) {
    return true;
  }

  const sessionToken = parseCookieValue(cookieHeader, SESSION_COOKIE_NAME)?.trim();
  if (sessionToken && timingSafeMatch(sessionToken, computeSessionToken(expected))) {
    return true;
  }

  return false;
}

export function getClientRateLimitKey(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = req.headers.get("x-real-ip")?.trim();
  return realIp || "local";
}

export function checkUnlockRateLimit(
  key: string,
  now = Date.now()
): { allowed: boolean; retryAfterSec: number } {
  const entry = unlockFailures.get(key);
  if (!entry) return { allowed: true, retryAfterSec: 0 };

  const cutoff = now - UNLOCK_WINDOW_MS;
  entry.timestamps = entry.timestamps.filter((t) => t > cutoff);
  if (entry.timestamps.length === 0) {
    unlockFailures.delete(key);
    return { allowed: true, retryAfterSec: 0 };
  }

  if (entry.timestamps.length >= MAX_UNLOCK_ATTEMPTS) {
    const oldest = entry.timestamps[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldest + UNLOCK_WINDOW_MS - now) / 1000));
    return { allowed: false, retryAfterSec };
  }

  return { allowed: true, retryAfterSec: 0 };
}

export function recordUnlockFailure(key: string, now = Date.now()): void {
  const entry = unlockFailures.get(key) ?? { timestamps: [] };
  const cutoff = now - UNLOCK_WINDOW_MS;
  entry.timestamps = entry.timestamps.filter((t) => t > cutoff);
  entry.timestamps.push(now);
  unlockFailures.set(key, entry);
}

export function clearUnlockFailures(key: string): void {
  unlockFailures.delete(key);
}

export function resetUnlockRateLimitForTests(): void {
  unlockFailures.clear();
}
