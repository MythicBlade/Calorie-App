"use client";

import { syncLocalCacheFromServer } from "./local-cache";

export class UnauthorizedError extends Error {
  constructor(message = "Passcode required or invalid.") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

export async function apiFetch<T = unknown>(
  url: string,
  init?: RequestInit,
  options?: { onUnauthorized?: () => void; fallbackError?: string }
): Promise<T> {
  const res = await fetch(url, init);
  if (res.status === 401) {
    options?.onUnauthorized?.();
    throw new UnauthorizedError();
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      (data as { error?: string }).error ||
        options?.fallbackError ||
        `Request failed (${res.status})`
    );
  }
  return data as T;
}

export async function seedDemoDataClient(
  today: string,
  onUnauthorized?: () => void
): Promise<void> {
  await apiFetch(
    "/api/demo",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ today }),
    },
    { onUnauthorized, fallbackError: "Could not load demo dataset." }
  );
  await syncLocalCacheFromServer().catch(() => {});
}
