/**
 * Guest booking deposits (docs/spec/guest.md B5/B6).
 *  - The page asks /api/pay-intent for a "deposit" intent with purposeRef "booking:<id>"; the server works out the
 *    amount from the restaurant's rule (0126_guest_deposits.sql) — this file never sends an amount.
 *  - No gateway (501), payments off (VITE_PAY_API=off) or local demo mode → "the restaurant will send you a payment
 *    link" (staff use the existing pay-by-link flow).
 *  - Refund / forfeit follows the no-show policy (depositOutcome mirrors the SQL trigger); refunds go through
 *    /api/pay-refund from the Payments page.
 */
import { PAY_API } from "@/modules/guest/pay/server";

export type L2 = { ar: string; en: string };
export type DepositStart =
  | { kind: "redirect"; url: string; intentId: string }
  | { kind: "staff_link" }
  | { kind: "paid" }
  | { kind: "none" }
  | { kind: "error"; text: L2 | null };

export const bookingRef = (reservationId: string) => `booking:${reservationId}`;

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export async function startBookingDeposit(
  x: { restaurantId: string; reservationId: string; returnUrl: string; lang: "ar" | "en"; cloud: boolean },
  fetchFn: FetchFn = (u, i) => fetch(u, i),
  api: string | null = PAY_API,
): Promise<DepositStart> {
  if (!x.cloud || !api) return { kind: "staff_link" };
  let res: Response;
  try {
    // deliberately no staff token: this is the guest paying their own booking
    res = await fetchFn(`${api}/pay-intent`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ restaurantId: x.restaurantId, kind: "deposit", purposeRef: bookingRef(x.reservationId), returnUrl: x.returnUrl, lang: x.lang }),
    });
  } catch {
    return { kind: "error", text: null };
  }
  const body = (await res.json().catch(() => ({}))) as { id?: string; redirectUrl?: string | null; error?: string; message?: L2 };
  if (res.status === 501) return { kind: "staff_link" };
  if (res.status === 409) return body.error === "deposit_already_paid" ? { kind: "paid" } : { kind: "none" };
  if (res.ok && body.id && body.redirectUrl && /^https:\/\//.test(body.redirectUrl)) return { kind: "redirect", url: body.redirectUrl, intentId: body.id };
  return { kind: "error", text: body.message ?? null };
}

/** after the gateway sends the guest back: what the server knows (webhooks are the proof, this is just a read) */
export async function depositStatus(intentId: string, fetchFn: FetchFn = (u, i) => fetch(u, i), api: string | null = PAY_API): Promise<"succeeded" | "pending" | "failed" | null> {
  if (!api || !/^pi_[a-z0-9_]{6,64}$/i.test(intentId)) return null;
  try {
    const res = await fetchFn(`${api}/pay-intent?id=${encodeURIComponent(intentId)}`, { method: "GET" });
    if (!res.ok) return null;
    const pi = (await res.json()) as { status?: string; kind?: string };
    if (pi.kind && pi.kind !== "deposit") return null;
    return pi.status === "succeeded" ? "succeeded" : pi.status === "failed" || pi.status === "cancelled" || pi.status === "expired" ? "failed" : "pending";
  } catch {
    return null;
  }
}

export type DepositOutcome = "refund_due" | "forfeited" | null;

/** the no-show policy for a paid deposit (same as guest_deposit_outcome_trg in 0126_guest_deposits.sql) */
export function depositOutcome(x: { paid: boolean; status: string; startsAt: string; at: Date; refundHours: number }): DepositOutcome {
  if (!x.paid) return null;
  if (x.status === "no_show") return "forfeited";
  if (x.status !== "cancelled") return null;
  return x.at.getTime() <= Date.parse(x.startsAt) - x.refundHours * 3_600_000 ? "refund_due" : "forfeited";
}
