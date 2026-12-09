/**
 * "Session ended" vs "offline" — two different problems, two different messages.
 *  • offline: the device lost the network. Work continues; changes wait and sync by themselves.
 *  • session ended: the server no longer accepts this sign-in (token expired / revoked). Waiting does not help — sign in again.
 * The data layer (or anything that sees a 401) calls `signalSessionEnded()`; sync errors that look like auth failures count too.
 */
let ended = false;
const subs = new Set<() => void>();
export const sessionEnded = () => ended;
export function signalSessionEnded(v = true) {
  if (ended === v) return;
  ended = v;
  subs.forEach((f) => f());
}
export function subscribeSession(f: () => void) {
  subs.add(f);
  return () => void subs.delete(f);
}

const AUTH_ERR = /\b(401|403)\b|jwt|token.*(expired|invalid)|expired.*token|refresh token|not authenticated|invalid.*session|session.*(expired|not found)|انتهت الجلسة/i;
export const isAuthError = (msg: string | null | undefined) => !!msg && AUTH_ERR.test(msg);

export type ConnState = "ok" | "offline" | "session-ended";
export function connState(o: { online: boolean; error: string | null; ended: boolean }): ConnState {
  if (o.ended || isAuthError(o.error)) return "session-ended";
  if (!o.online) return "offline";
  return "ok";
}
