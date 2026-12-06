import crypto from "node:crypto";

export const DEFAULT_USER_ID = "default-user";
export const SESSION_COOKIE_NAME = "calorie_session";

const MAX_UNLOCK_ATTEMPTS = 10;
const MAX_GLOBAL_UNLOCK_ATTEMPTS = 30;
const MAX_RATE_LIMIT_ENTRIES = 1000;
const UNLOCK_WINDOW_MS = 15 * 60 * 1000;
const PRUNE_INTERVAL_MS = 60 * 1000;
const GLOBAL_UNLOCK_KEY = "__global__";

interface RateLimitEntry {
  timestamps: number[];
}

const unlockFailures = new Map<string, RateLimitEntry>();
let lastPruneAt = 0;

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

function shouldTrustProxyHeaders(): boolean {
  const raw = process.env.TRUST_PROXY_HEADERS?.trim().toLowerCase();
  return raw === "1" || raw === "true";
}

export function getClientRateLimitKey(req: Request): string {
  if (!shouldTrustProxyHeaders()) {
    return "local";
  }

  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const hops = xff
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    if (hops.length > 0) {
      return hops[hops.length - 1];
    }
  }
  const realIp = req.headers.get("x-real-ip")?.trim();
  return realIp || "local";
}

function pruneUnlockFailures(now: number, force = false): void {
  if (
    !force &&
    unlockFailures.size < MAX_RATE_LIMIT_ENTRIES &&
    now - lastPruneAt < PRUNE_INTERVAL_MS
  ) {
    return;
  }

  lastPruneAt = now;
  const cutoff = now - UNLOCK_WINDOW_MS;
  for (const [key, entry] of unlockFailures.entries()) {
    entry.timestamps = entry.timestamps.filter((t) => t > cutoff);
    if (entry.timestamps.length === 0) {
      unlockFailures.delete(key);
    }
  }

  if (unlockFailures.size >= MAX_RATE_LIMIT_ENTRIES) {
    for (const key of unlockFailures.keys()) {
      if (unlockFailures.size < MAX_RATE_LIMIT_ENTRIES) break;
      if (key === GLOBAL_UNLOCK_KEY) continue;
      unlockFailures.delete(key);
    }
  }
}

function inspectBucketLimit(
  key: string,
  maxAttempts: number,
  now: number
): { allowed: boolean; retryAfterSec: number } {
  const entry = unlockFailures.get(key);
  if (!entry) return { allowed: true, retryAfterSec: 0 };

  const cutoff = now - UNLOCK_WINDOW_MS;
  entry.timestamps = entry.timestamps.filter((t) => t > cutoff);
  if (entry.timestamps.length === 0) {
    unlockFailures.delete(key);
    return { allowed: true, retryAfterSec: 0 };
  }

  if (entry.timestamps.length >= maxAttempts) {
    const oldest = entry.timestamps[0];
    const retryAfterSec = Math.max(
      1,
      Math.ceil((oldest + UNLOCK_WINDOW_MS - now) / 1000)
    );
    return { allowed: false, retryAfterSec };
  }

  return { allowed: true, retryAfterSec: 0 };
}

function pushBucketFailure(key: string, now: number): void {
  const entry = unlockFailures.get(key) ?? { timestamps: [] };
  const cutoff = now - UNLOCK_WINDOW_MS;
  entry.timestamps = entry.timestamps.filter((t) => t > cutoff);
  entry.timestamps.push(now);
  // Refresh Map insertion order so active keys survive eviction longest
  unlockFailures.delete(key);
  unlockFailures.set(key, entry);
}

export function checkUnlockRateLimit(
  key: string,
  now = Date.now()
): { allowed: boolean; retryAfterSec: number } {
  pruneUnlockFailures(now);

  const keyResult = inspectBucketLimit(key, MAX_UNLOCK_ATTEMPTS, now);
  if (!keyResult.allowed) return keyResult;

  if (key !== "local") {
    const globalResult = inspectBucketLimit(
      GLOBAL_UNLOCK_KEY,
      MAX_GLOBAL_UNLOCK_ATTEMPTS,
      now
    );
    if (!globalResult.allowed) return globalResult;
  }

  return { allowed: true, retryAfterSec: 0 };
}

export function recordUnlockFailure(key: string, now = Date.now()): void {
  pruneUnlockFailures(now, unlockFailures.size >= MAX_RATE_LIMIT_ENTRIES);
  pushBucketFailure(key, now);
  if (key !== "local") {
    pushBucketFailure(GLOBAL_UNLOCK_KEY, now);
  }
}

export function clearUnlockFailures(key: string): void {
  unlockFailures.delete(key);
}

export function resetUnlockRateLimitForTests(): void {
  unlockFailures.clear();
  lastPruneAt = 0;
}

export function getUnlockRateLimitSizeForTests(): number {
  return unlockFailures.size;
}
