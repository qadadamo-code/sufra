/**
 * Partner portal sign-in (/partner).
 *   demo   (LocalAdapter, no cloud): mobile + the partner's demo access code — never offered in the cloud.
 *   otp    (Supabase + SMS_PROVIDER_KEY set for /api/partners and the Supabase phone provider): an SMS code through
 *          Supabase Auth; then `partner_claim()` links the signed-in phone to the partner rows with the same mobile
 *          (partner_users), and RLS shows that partner only its own rows.
 *   setup  (Supabase without SMS): no sign-in — "needs owner setup: SMS_PROVIDER_KEY".
 */
import type { PartnerKind, PartnerRef, PartnersState, PartnerTier, TrustDispute } from "@/data/partnerTypes";
import type { Repo } from "@/data/repo";
import { sameRef } from "./disputes";
import { getState } from "./store";
import { serverInfo } from "./docs";

export type PortalAuthMode = { kind: "demo" } | { kind: "otp" } | { kind: "setup"; need: string };

interface AuthClient {
  auth: {
    signInWithOtp(x: { phone: string; options?: { shouldCreateUser?: boolean; channel?: "sms" | "whatsapp" } }): PromiseLike<{ error: { message: string } | null }>;
    verifyOtp(x: { phone: string; token: string; type: "sms" }): PromiseLike<{ data: { session: unknown }; error: { message: string } | null }>;
    getSession(): PromiseLike<{ data: { session: { user: { phone?: string } } | null } }>;
    signOut(): PromiseLike<unknown>;
  };
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }>;
}
const clientOf = (repo: Repo) => (repo as unknown as { client?: AuthClient }).client ?? null;

export async function portalAuthMode(repo: Repo, info = serverInfo): Promise<PortalAuthMode> {
  if (repo.kind !== "supabase" || !clientOf(repo)) return { kind: "demo" };
  return (await info()).phoneOtp ? { kind: "otp" } : { kind: "setup", need: "SMS_PROVIDER_KEY" };
}

/** Egyptian mobiles: 01xxxxxxxxx / 201xxxxxxxxx / +201xxxxxxxxx → +201xxxxxxxxx; anything else → null */
export function toE164(raw: string): string | null {
  const d = raw.replace(/[^\d+]/g, "").replace(/^\+/, "").replace(/^0020/, "20");
  const local = d.startsWith("20") ? d.slice(2) : d.startsWith("0") ? d.slice(1) : d;
  return /^1[0125]\d{8}$/.test(local) ? `+20${local}` : null;
}

export class PortalAuthError extends Error {
  constructor(public code: "phone" | "send" | "code" | "no_partner" | "setup") {
    super(code);
  }
}

export async function sendCode(repo: Repo, phone: string): Promise<string> {
  const c = clientOf(repo);
  if (!c) throw new PortalAuthError("setup");
  const e164 = toE164(phone);
  if (!e164) throw new PortalAuthError("phone");
  const { error } = await c.auth.signInWithOtp({ phone: e164, options: { shouldCreateUser: true, channel: "sms" } });
  if (error) throw new PortalAuthError("send");
  return e164;
}

/** the partner orgs the signed-in phone acts for (links them on first sign-in) */
export async function claim(repo: Repo): Promise<string[]> {
  const c = clientOf(repo);
  if (!c) return [];
  const { data, error } = await c.rpc("partner_claim");
  if (error) return [];
  return Array.isArray(data) ? (data as unknown[]).map(String) : [];
}

export async function verifyCode(repo: Repo, e164: string, code: string): Promise<string[]> {
  const c = clientOf(repo);
  if (!c) throw new PortalAuthError("setup");
  if (!/^\d{6}$/.test(code.trim())) throw new PortalAuthError("code");
  const { error } = await c.auth.verifyOtp({ phone: e164, token: code.trim(), type: "sms" });
  if (error) throw new PortalAuthError("code");
  const orgs = await claim(repo);
  if (!orgs.length) throw new PortalAuthError("no_partner");
  return orgs;
}

/** confirm the SMS code only (no partner link) — the /join applicant before resuming a draft on this device */
export async function verifyPhone(repo: Repo, e164: string, code: string): Promise<void> {
  const c = clientOf(repo);
  if (!c) throw new PortalAuthError("setup");
  if (!/^\d{6}$/.test(code.trim())) throw new PortalAuthError("code");
  const { error } = await c.auth.verifyOtp({ phone: e164, token: code.trim(), type: "sms" });
  if (error) throw new PortalAuthError("code");
}

/** an existing phone session (reload): its orgs, or [] */
export async function resume(repo: Repo): Promise<string[]> {
  const c = clientOf(repo);
  if (!c) return [];
  const s = (await c.auth.getSession()).data.session;
  if (!s?.user?.phone) return [];
  return claim(repo);
}

export async function signOutPortal(repo: Repo) {
  const c = clientOf(repo);
  if (c) await c.auth.signOut();
}

/* ───────── the other side of a dispute (name instead of an id) ───────── */

export interface Counterparty {
  name: string | null;
  kind: PartnerKind | null;
  tier: PartnerTier | null;
}
const seen = new Map<string, Promise<Counterparty | null>>();

/**
 * Who is on the other side of dispute `d` for the partner `me`: from the local state when that partner row is visible
 * (demo, platform admin), else through `partner_dispute_counterparty` (display name + kind + tier only; sides only).
 * null when nothing is known — the screen then shows the reference id.
 */
export function counterparty(repo: Repo, d: Pick<TrustDispute, "id" | "openedBy" | "against">, me: PartnerRef, state: Pick<PartnersState, "partners"> = getState()): Promise<Counterparty | null> {
  const other = sameRef(d.against, me) ? d.openedBy : d.against;
  const p = state.partners.find((x) => sameRef(x.ref, other));
  if (p) return Promise.resolve({ name: p.name, kind: p.kind, tier: p.tier });
  const c = clientOf(repo);
  if (!c) return Promise.resolve(null);
  const key = `${d.id}:${me.kind}:${me.refId}`;
  let hit = seen.get(key);
  if (!hit) {
    hit = Promise.resolve(c.rpc("partner_dispute_counterparty", { p_dispute: d.id })).then(({ data, error }) => {
      if (error || !data || typeof data !== "object") return null;
      const o = data as Record<string, unknown>;
      return { name: typeof o.name === "string" ? o.name : null, kind: (typeof o.kind === "string" ? o.kind : other.kind) as PartnerKind, tier: typeof o.tier === "string" ? (o.tier as PartnerTier) : null };
    }, () => null);
    seen.set(key, hit);
  }
  return hit;
}
