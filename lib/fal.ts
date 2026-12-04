// Server-only helpers for fal.ai. The key never reaches the browser.
import "server-only";

export const QUEUE = "https://queue.fal.run";

export function falKey(): string | null {
  return process.env.FAL_KEY?.trim() || null;
}

export function demoMode(): boolean {
  return falKey() === null;
}

export async function falFetch(url: string, init: RequestInit = {}) {
  const key = falKey();
  if (!key) throw new Error("FAL_KEY is not set");
  const res = await fetch(url, {
    ...init,
    headers: { Authorization: `Key ${key}`, "Content-Type": "application/json", ...(init.headers || {}) },
    cache: "no-store",
  });
  const text = await res.text();
  let body: unknown = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { ok: res.ok, status: res.status, body };
}

// Only fal queue URLs may be polled through this app.
export function isQueueUrl(u: string): boolean {
  try { const x = new URL(u); return x.protocol === "https:" && x.hostname === "queue.fal.run"; } catch { return false; }
}
