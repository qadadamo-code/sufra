/**
 * The seam with the Partners team (onboarding, KYC, acceptance tiers, disputes desk).
 *
 * Logistics never decides who may join. It asks `partnerStanding(carrier)` for a status, a tier and whether the
 * partner is suspended, and it hands performance-based suspensions to `requestSuspension`. Until the Partners
 * module registers its hooks, the carrier row's own status is used (and a suspension is written on the row).
 *
 *   import { registerPartnerHooks } from "@/modules/logistics/lib/partners";
 *   registerPartnerHooks({
 *     standing: (carrierId) => ({ status: "active", tier: "gold", suspended: false }),
 *     suspend: async (carrierId, reason) => { … },
 *     applyPath: (kind) => `/partners/apply?type=${kind}`,
 *   });
 */
import type { CarrierData, CarrierKind, PartnerStanding } from "@/data/logisticsTypes";
import type { Localized } from "@/data/types";

export interface PartnerHooks {
  /** null = Partners does not know this carrier; logistics falls back to the row */
  standing(carrierId: string, kind?: CarrierKind): PartnerStanding | null;
  /** a driver (rider) onboarded with Partners: null = unknown → allowed */
  driverStanding?(driverId: string): PartnerStanding | null;
  /** a late penalty computed from the terms' ladder → the Partners penalty ledger (idempotent per shipment there) */
  latePenalty?(x: { shipmentId: string; carrierId: string; carrierKind: CarrierKind; minutesLate: number; freight: number; terms: import("@/data/logisticsTypes").TermsData }): void;
  /** proof of delivery captured → the escrow release hook (Market orders and shipments) */
  podConfirmed?(x: { sourceType: string; sourceId: string | null; shipmentId: string; method: "otp" | "signature" | "photo"; by: string; shortAmount: number; geo: { lat: number; lng: number } | null; photo: string | null }): void;
  /** Partners' warning policy decides: "warned" (not suspended yet), "suspended", or "unknown" (not onboarded → the row decides) */
  suspend?(carrierId: string, reason: Localized, auto: boolean, ctx?: { kind?: CarrierKind; evidence?: string; by?: string }): Promise<"suspended" | "warned" | "banned" | "unknown">;
  reinstate?(carrierId: string, note: string, ctx?: { kind?: CarrierKind; by?: string }): Promise<"reinstated" | "banned" | "unknown">;
  /** where "join Sufra" sends a company or a driver */
  applyPath?(kind: CarrierKind): string;
}

let hooks: PartnerHooks | null = null;
export function registerPartnerHooks(h: PartnerHooks | null) {
  hooks = h;
}
export const partnerHooks = () => hooks;

export function partnerStanding(c: { id: string; status: string; data: Pick<CarrierData, "suspension"> & Partial<Pick<CarrierData, "kind">> }): PartnerStanding {
  const h = hooks?.standing(c.id, (c.data as Partial<CarrierData>).kind);
  if (h) return h;
  const status = (["applied", "under_review", "probation", "active", "suspended", "rejected"].includes(c.status) ? c.status : "applied") as PartnerStanding["status"];
  return { status, tier: null, suspended: status === "suspended", reason: c.data.suspension?.reason ?? null };
}

/** May this carrier be offered work? */
export const canQuote = (s: PartnerStanding) => !s.suspended && (s.status === "active" || s.status === "probation");

/** May this driver get a job? (suspended / banned riders in Partners cannot be assigned or offered work) */
export const driverAllowed = (driverId: string) => {
  const st = hooks?.driverStanding?.(driverId) ?? null;
  return !st || canQuote(st);
};

/** dispatch priority by Partners tier (added to the rating used to rank quotes): gold first, probation last */
export const TIER_BONUS: Record<string, number> = { gold: 5, approved: 2, probation: -2, silver: 3, bronze: 1 };
