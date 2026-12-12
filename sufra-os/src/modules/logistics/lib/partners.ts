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
  standing(carrierId: string): PartnerStanding | null;
  suspend?(carrierId: string, reason: Localized, auto: boolean): Promise<void>;
  reinstate?(carrierId: string, note: string): Promise<void>;
  /** where "join Sufra" sends a company or a driver */
  applyPath?(kind: CarrierKind): string;
}

let hooks: PartnerHooks | null = null;
export function registerPartnerHooks(h: PartnerHooks | null) {
  hooks = h;
}
export const partnerHooks = () => hooks;

export function partnerStanding(c: { id: string; status: string; data: Pick<CarrierData, "suspension"> }): PartnerStanding {
  const h = hooks?.standing(c.id);
  if (h) return h;
  const status = (["applied", "under_review", "probation", "active", "suspended", "rejected"].includes(c.status) ? c.status : "applied") as PartnerStanding["status"];
  return { status, tier: null, suspended: status === "suspended", reason: c.data.suspension?.reason ?? null };
}

/** May this carrier be offered work? */
export const canQuote = (s: PartnerStanding) => !s.suspended && (s.status === "active" || s.status === "probation");

export const TIER_BONUS: Record<string, number> = { gold: 5, silver: 3, bronze: 1 };
