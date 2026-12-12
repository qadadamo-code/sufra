/**
 * This device's stable random id (no fingerprinting: 16 random bytes made once, kept in localStorage) and the mapping
 * of the server's security answers into error codes the screens understand.
 *
 * The id travels as header `x-sufra-device` on every Supabase request (SupabaseAdapter). The database uses it to count
 * PIN misses per device (exponential back-off), to keep the device list owners approve or block
 * (settings.security.deviceApproval), and to tag the audit chain. It is not a secret and proves nothing by itself:
 * a blocked device that clears its storage comes back as a new, unapproved device.
 */
const KEY = "sufra-os.deviceId";
let cached: string | null = null;

export function deviceId(): string {
  if (cached) return cached;
  try {
    const v = localStorage.getItem(KEY);
    if (v && /^[A-Za-z0-9_-]{8,64}$/.test(v)) return (cached = v);
  } catch {
    /* storage blocked: an id for this tab only */
  }
  const b = crypto.getRandomValues(new Uint8Array(16));
  let s = "";
  for (const c of b) s += String.fromCharCode(c);
  cached = "d_" + btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  try {
    localStorage.setItem(KEY, cached);
  } catch {
    /* ignore */
  }
  return cached;
}

export type AuthErrorCode = "pin_locked" | "link_locked" | "pin_shared" | "device_pending" | "device_blocked" | "device_unknown" | "mfa_required" | "step_up_required" | "pin_weak" | "pin_verify_first";
const CODES: AuthErrorCode[] = ["pin_locked", "link_locked", "pin_shared", "device_pending", "device_blocked", "device_unknown", "mfa_required", "step_up_required", "pin_weak", "pin_verify_first"];

/** a PostgREST error from the security functions → Error with `code` (+ `retryAfter` seconds for locks); others unchanged */
export function authErrorOf<E>(error: E): Error & { code?: AuthErrorCode; retryAfter?: number } {
  const e = error as unknown as { message?: string; details?: string };
  const msg = String(e?.message ?? "");
  const code = CODES.find((c) => msg === c || msg.includes(c));
  if (!code) return error as unknown as Error;
  const secs = Number(e?.details);
  return Object.assign(new Error(code), { code, ...(Number.isFinite(secs) && secs > 0 ? { retryAfter: Math.ceil(secs) } : {}) });
}

/** "wait 2 minutes" / "استنى دقيقتين" from a lock error (30 s when the server gave no time) */
export function waitText(e: unknown, lang: "ar" | "en"): string {
  const s = Number((e as { retryAfter?: number })?.retryAfter) || 30;
  if (s < 60) return lang === "ar" ? `استنى ${s} ثانية` : `wait ${s} seconds`;
  const m = Math.ceil(s / 60);
  return lang === "ar" ? `استنى ${m} دقيقة` : `wait ${m} minute${m > 1 ? "s" : ""}`;
}

/** logout hygiene: drop the token copy the service worker keeps and any cached API answers (never the app shell) */
export async function clearAuthCaches(): Promise<void> {
  try {
    navigator.serviceWorker?.controller?.postMessage({ type: "sb-auth-clear" });
  } catch {
    /* no worker */
  }
  try {
    if (typeof caches === "undefined") return;
    for (const k of await caches.keys()) if (k === "sw-auth" || k.startsWith("api-")) await caches.delete(k);
  } catch {
    /* storage blocked */
  }
}
