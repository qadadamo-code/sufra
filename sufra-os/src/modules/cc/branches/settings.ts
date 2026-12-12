/**
 * إعدادات الفروع والصالة: the defaults every restaurant starts with (docs/spec/branches-hall.md, "Settings").
 * Stored as one branchDocs row (kind "settings"); a saved doc may be partial or older, `mergeSettings` fills the rest.
 */
import type { BranchesSettings } from "@/data/branchTypes";
import { major } from "@/lib/money";

export const DEFAULT_SETTINGS: BranchesSettings = {
  org: {
    multiBrand: true,
    defaultCurrency: "EGP",
    defaultVatMode: "exclusive",
    defaultVatBp: 1400,
    defaultServiceBp: 1200,
    branchCodePrefix: "BR",
    requireGeo: true,
    requireTaxIds: true,
    ramadanAuto: true,
    timezone: "Africa/Cairo",
    receiptFooterInherit: true,
  },
  rules: {
    allowBranchOverrides: true,
    overrideNeedsApproval: false,
    showLockedToBranch: true,
    effectiveDating: true,
    keepHistoryDays: 365,
    priceAdjustMaxBp: 2000,
    notifyOnOverride: true,
    complianceAlerts: true,
    pushRequiresAck: true,
    ackDeadlineHours: 24,
  },
  staff: {
    multiBranch: true,
    loanNeedsBothManagers: true,
    loanNeedsHq: false,
    maxLoanDays: 14,
    minRestHours: 10,
    maxWeeklyHours: 48,
    crossBranchOverlapBlock: true,
    headcountAlerts: true,
    labourTargetBp: 2500,
    transferNoticeDays: 7,
  },
  sourcing: {
    routing: "nearest",
    roadFactor: 1.3,
    preferInternal: true,
    transferApprovalAbove: major(5000),
    transferPricing: "cost",
    transferMarkupBp: 0,
    partialReceiveAllowed: true,
    varianceAlertBp: 300,
    budgetHardStop: false,
    budgetWarnBp: 8000,
    overstockDays: 10,
    shortDays: 2,
  },
  hq: {
    refreshSec: 30,
    kitchenLateMin: 20,
    cashAlertBp: 9000,
    staffGapAlert: 2,
    voidAlertBp: 200,
    discountAlertBp: 800,
    waitingAlert: 6,
    anomalyZ: 2,
    healthWeights: { sales: 30, service: 25, cost: 20, quality: 15, compliance: 10 },
    leagueMetric: "sales",
    compareDays: 7,
  },
  hall: {
    turnTargetMin: 75,
    stateAlertMin: { free: 0, seated: 5, ordered: 25, eating: 50, bill: 8, paid: 6, dirty: 7, reserved: 15, blocked: 0 },
    autoDirtyOnPaid: true,
    waitlistNotify: "whatsapp",
    waitlistHoldMin: 10,
    quoteBufferMin: 5,
    maxCoversPerWaiter: 24,
    seatPreferSection: true,
    allowMergeAcrossZones: false,
    autoSeat: false,
    gridCm: 10,
  },
};

type Section = keyof BranchesSettings;
/** a saved (maybe partial, maybe older) settings blob on top of the defaults, one level deep per section */
export function mergeSettings(saved: unknown): BranchesSettings {
  const s = (saved && typeof saved === "object" ? saved : {}) as Partial<Record<Section, Record<string, unknown>>>;
  const out = structuredClone(DEFAULT_SETTINGS) as unknown as Record<Section, Record<string, unknown>>;
  for (const k of Object.keys(out) as Section[]) {
    const v = s[k];
    if (v && typeof v === "object") for (const [kk, vv] of Object.entries(v)) if (kk in out[k] && vv !== undefined && vv !== null) out[k][kk] = typeof vv === "object" && !Array.isArray(vv) ? { ...(out[k][kk] as object), ...(vv as object) } : vv;
  }
  return out as unknown as BranchesSettings;
}

/** how many settings each headline exposes (the spec promises ≥ 10 per headline) */
export const settingsCount = (s: BranchesSettings = DEFAULT_SETTINGS) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, Object.keys(v).length])) as Record<Section, number>;
