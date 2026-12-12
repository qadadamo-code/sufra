/**
 * The acting person on this device (shared-device model, supabase/migrations/0170_security_sessions.sql).
 *
 * A PIN sign-in (or a password typed a moment ago) returns a short-lived random token from the server, bound to this
 * device's login, this device and this person. The cloud adapter sends it with every request as `x-sufra-actor`, and
 * the database decides from it who is acting for voids, comps, price cuts, refunds and drawer moves — not from the
 * account the device happens to be signed in with. Writes queued offline keep the token they were made with.
 *
 * Only the token lives here (tabs of one browser share it: one person at a time per device). Local demo mode never
 * sets one.
 */
const KEY = "sufra-os.actor";

export interface ActorToken {
  token: string;
  /** ISO time the server stops accepting it */
  expires: string;
  membershipId: string;
  restaurantId: string;
}

let mem: ActorToken | null | undefined;

function read(): ActorToken | null {
  if (mem !== undefined) return mem;
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(KEY);
    mem = raw ? (JSON.parse(raw) as ActorToken) : null;
  } catch {
    mem = null;
  }
  return mem;
}

if (typeof window !== "undefined") {
  // another tab signed someone else in (or out) on this device
  window.addEventListener("storage", (e) => {
    if (e.key === KEY) mem = undefined;
  });
}

/** the live token, if any (expired ones are dropped) */
export function currentActor(now = Date.now()): ActorToken | null {
  const a = read();
  if (!a) return null;
  if (!/^[0-9a-f]{64}$/.test(a.token) || !(Date.parse(a.expires) > now)) {
    setActor(null);
    return null;
  }
  return a;
}

export const actorToken = (): string | null => currentActor()?.token ?? null;

export function setActor(a: ActorToken | null): void {
  mem = a;
  try {
    if (typeof localStorage === "undefined") return;
    if (a) localStorage.setItem(KEY, JSON.stringify(a));
    else localStorage.removeItem(KEY);
  } catch {
    /* private mode: the token lives in memory only */
  }
}

/** pull `actor_token` / `actor_expires` out of a PIN answer; returns the rest (the membership row) */
export function takeActor<T extends Record<string, unknown>>(row: T, restaurantId: string): Omit<T, "actor_token" | "actor_expires"> {
  const { actor_token, actor_expires, ...rest } = row as T & { actor_token?: unknown; actor_expires?: unknown };
  if (typeof actor_token === "string" && typeof actor_expires === "string" && typeof rest.id === "string") {
    setActor({ token: actor_token, expires: actor_expires, membershipId: rest.id, restaurantId });
  }
  return rest;
}

/** the server refused a write because nobody (valid) is acting or the action needs an approval */
export const ACTOR_ERRORS = ["actor_required", "actor_mismatch", "step_up_required", "price_override", "reauth_required"] as const;
export function actorErrorOf(e: unknown): (typeof ACTOR_ERRORS)[number] | null {
  const msg = String((e as { message?: string })?.message ?? "");
  return (ACTOR_ERRORS as readonly string[]).includes(msg) ? (msg as (typeof ACTOR_ERRORS)[number]) : null;
}

/** the window event the cloud adapter fires when the server says nobody valid is acting (the app locks) */
export const ACTOR_REQUIRED_EVENT = "sufra:actor-required";
