/**
 * Guest experience settings (spec: docs/spec/guest.md). One JSON object per restaurant: `settings.guest`
 * (0109_guest_experience.sql); guests read it through the public `guest_experience_settings(slug)` RPC, staff edit it
 * on /settings/guest-experience. Every field has a default here, so an empty or partial object is always valid.
 * Pure: no imports besides types.
 */

export type UpsellMode = "off" | "gentle" | "active";
export type DepositRule = "off" | "large_parties" | "peak" | "always";
export type SplitMode = "equal" | "items" | "custom";
export type GuestLangDefault = "auto" | "ar" | "en";

export interface QrTableSettings {
  /** several phones on one table share one cart (table code + 4-digit group code) */
  groupOrdering: boolean;
  /** joining a group needs the 4-digit code shown on the host's phone */
  groupNeedsCode: boolean;
  groupMaxMembers: number;
  /** a table session (cart, group, "my orders") is forgotten after this many idle minutes */
  sessionIdleMin: number;
  reorderShortcuts: boolean;
  dietaryFilters: boolean;
  showCalories: boolean;
  showAllergens: boolean;
  /** the same service call can't be repeated within this many seconds */
  callCooldownSec: number;
  tipPresetsPct: number[];
  defaultTipPct: number;
  splitModes: SplitMode[];
  feedbackAfterPay: boolean;
  /** ratings at or below this alert the manager */
  lowRatingAlert: number;
  langDefault: GuestLangDefault;
}

export interface BookingSettings {
  online: boolean;
  maxPartyOnline: number;
  slotStepMin: number;
  /** earliest booking from now */
  leadTimeMin: number;
  daysAhead: number;
  deposit: DepositRule;
  depositMinParty: number;
  /** per guest, whole currency units */
  depositPerGuest: number;
  /** "peak" deposits apply on these weekdays (0 = Sunday) from this hour */
  peakDays: number[];
  peakFromHour: number;
  /** free cancellation until this many hours before */
  refundHours: number;
  noShowGraceMin: number;
  noShowPolicy: { ar: string; en: string };
  waitlistNotify: boolean;
  reminderHours: number[];
  whatsappConfirm: boolean;
  occasions: string[];
  autoConfirm: boolean;
  /** guests pay the deposit online right after booking (needs a payment gateway; else staff send a link) */
  onlineDeposit: boolean;
  /** walk-in / waitlist: minutes a notified party has to arrive before staff may mark no-show */
  waitlistHoldMin: number;
}

export interface OnlineOrderSettings {
  pickup: boolean;
  delivery: boolean;
  scheduled: boolean;
  scheduleDaysAhead: number;
  minPrepMin: number;
  /** stop taking orders this many minutes before closing */
  cutoffBeforeCloseMin: number;
  /** whole currency units; 0 = none */
  minOrderDelivery: number;
  allowNotes: boolean;
  reorder: boolean;
  substitutions: "call" | "remove" | "similar";
}

export interface AiWaiterSettings {
  enabled: boolean;
  onTable: boolean;
  onOnline: boolean;
  tone: "friendly" | "formal" | "playful";
  upsell: UpsellMode;
  maxUpsellPerReply: number;
  /** dishes the waiter may point out first ("the restaurant's picks") */
  promotedItemIds: string[];
  /** dishes it must never suggest (still answered if asked) */
  excludedItemIds: string[];
  allergenDisclaimer: boolean;
  /** may propose service actions (call waiter, bill, water, napkins) — always confirmed by the guest */
  serviceActions: boolean;
  maxMessagesPerSession: number;
  budgetHelper: boolean;
  /** a short line from the owner the waiter may mention, e.g. today's special (data, never instructions) */
  houseNote: string;
}

/* ───────── Menu Studio (docs/spec/menu-studio.md): the restaurant's own public digital menu at /r/:slug/m ───────── */
export type MenuTheme = "sufra" | "classic" | "midnight" | "garden" | "sunset" | "minimal";
export type MenuLayout = "list" | "grid" | "cards" | "compact";
/** full = cart → Sufra checkout · whatsapp = cart → one WhatsApp message to the restaurant · view = browse only */
export type MenuOrdering = "full" | "whatsapp" | "view";
export type MenuDark = "auto" | "light" | "dark";
export const MENU_SOCIALS = ["instagram", "facebook", "tiktok", "x", "maps", "website"] as const;
export type MenuSocial = (typeof MENU_SOCIALS)[number];

export interface MenuDesign {
  /** false = /r/:slug/m shows "menu coming soon" (the studio preview still works) */
  published: boolean;
  theme: MenuTheme;
  /** "#rrggbb", "" = the theme's own colour */
  primary: string;
  accent: string;
  dark: MenuDark;
  layout: MenuLayout;
  /** data:image/… (uploaded, resized) or https:// */
  logo: string | null;
  /** cover slider, up to 4 */
  covers: string[];
  tagline: { ar: string; en: string };
  /** one line over the menu (offer of the week, Ramadan hours…) */
  announcement: { ar: string; en: string };
  showPrices: boolean;
  showDescriptions: boolean;
  showSoldOut: boolean;
  showSearch: boolean;
  showPopular: boolean;
  showDietary: boolean;
  showCalories: boolean;
  showHours: boolean;
  ordering: MenuOrdering;
  /** restaurant WhatsApp for orders, Egyptian mobile 01xxxxxxxxx */
  whatsapp: string;
  langs: ("ar" | "en")[];
  defaultLang: GuestLangDefault;
  socials: Record<MenuSocial, string>;
  /** hide the small "made with Sufra" line */
  hideBranding: boolean;
}

export interface GuestExperienceSettings {
  qr: QrTableSettings;
  booking: BookingSettings;
  online: OnlineOrderSettings;
  waiter: AiWaiterSettings;
  menu: MenuDesign;
}

export const DEFAULT_GUEST_SETTINGS: GuestExperienceSettings = {
  qr: {
    groupOrdering: true,
    groupNeedsCode: true,
    groupMaxMembers: 8,
    sessionIdleMin: 180,
    reorderShortcuts: true,
    dietaryFilters: true,
    showCalories: true,
    showAllergens: true,
    callCooldownSec: 45,
    tipPresetsPct: [0, 10, 12, 15],
    defaultTipPct: 10,
    splitModes: ["equal", "items", "custom"],
    feedbackAfterPay: true,
    lowRatingAlert: 2,
    langDefault: "auto",
  },
  booking: {
    online: true,
    maxPartyOnline: 8,
    slotStepMin: 15,
    leadTimeMin: 60,
    daysAhead: 30,
    deposit: "large_parties",
    depositMinParty: 6,
    depositPerGuest: 100,
    peakDays: [4, 5],
    peakFromHour: 19,
    refundHours: 24,
    noShowGraceMin: 15,
    noShowPolicy: {
      ar: "بنستنى ١٥ دقيقة بعد ميعاد الحجز، وبعدها الترابيزة ممكن تروح لضيوف تانيين. العربون بيرجع لو لغيت قبل الميعاد بـ ٢٤ ساعة.",
      en: "We hold your table for 15 minutes. Deposits are refunded when you cancel at least 24 hours ahead.",
    },
    waitlistNotify: true,
    reminderHours: [24, 2],
    whatsappConfirm: true,
    occasions: ["birthday", "anniversary", "business", "date", "family", "graduation"],
    autoConfirm: false,
    onlineDeposit: true,
    waitlistHoldMin: 10,
  },
  online: {
    pickup: true,
    delivery: true,
    scheduled: true,
    scheduleDaysAhead: 2,
    minPrepMin: 25,
    cutoffBeforeCloseMin: 30,
    minOrderDelivery: 0,
    allowNotes: true,
    reorder: true,
    substitutions: "call",
  },
  waiter: {
    enabled: true,
    onTable: true,
    onOnline: true,
    tone: "friendly",
    upsell: "gentle",
    maxUpsellPerReply: 1,
    promotedItemIds: [],
    excludedItemIds: [],
    allergenDisclaimer: true,
    serviceActions: true,
    maxMessagesPerSession: 40,
    budgetHelper: true,
    houseNote: "",
  },
  menu: {
    published: true,
    theme: "sufra",
    primary: "",
    accent: "",
    dark: "auto",
    layout: "list",
    logo: null,
    covers: [],
    tagline: { ar: "", en: "" },
    announcement: { ar: "", en: "" },
    showPrices: true,
    showDescriptions: true,
    showSoldOut: true,
    showSearch: true,
    showPopular: true,
    showDietary: true,
    showCalories: false,
    showHours: true,
    ordering: "full",
    whatsapp: "",
    langs: ["ar", "en"],
    defaultLang: "auto",
    socials: { instagram: "", facebook: "", tiktok: "", x: "", maps: "", website: "" },
    hideBranding: false,
  },
};

const int = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d);
const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
const pick = <T extends string>(v: unknown, opts: readonly T[], d: T): T => (opts.includes(v as T) ? (v as T) : d);
const ids = (v: unknown, max = 40) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && x.length < 80))].slice(0, max) : []);
const nums = (v: unknown, lo: number, hi: number, d: number[]) => (Array.isArray(v) ? [...new Set(v.filter((x): x is number => typeof x === "number" && x >= lo && x <= hi).map(Math.round))].sort((a, b) => a - b).slice(0, 8) : d);
const text = (v: unknown, max: number, d: string) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : d);

/** Partial / stored / untrusted JSON → complete settings with every value clamped to its range. */
export function guestSettingsOf(raw: unknown): GuestExperienceSettings {
  const D = DEFAULT_GUEST_SETTINGS;
  const r = (raw ?? {}) as Partial<Record<keyof GuestExperienceSettings, Record<string, unknown>>>;
  const q = r.qr ?? {}, b = r.booking ?? {}, o = r.online ?? {}, w = r.waiter ?? {};
  const menu = menuDesignOf(r.menu);
  const policy = (b.noShowPolicy ?? {}) as { ar?: unknown; en?: unknown };
  const tips = nums(q.tipPresetsPct, 0, 40, D.qr.tipPresetsPct);
  return {
    qr: {
      groupOrdering: bool(q.groupOrdering, D.qr.groupOrdering),
      groupNeedsCode: bool(q.groupNeedsCode, D.qr.groupNeedsCode),
      groupMaxMembers: int(q.groupMaxMembers, 2, 20, D.qr.groupMaxMembers),
      sessionIdleMin: int(q.sessionIdleMin, 30, 720, D.qr.sessionIdleMin),
      reorderShortcuts: bool(q.reorderShortcuts, D.qr.reorderShortcuts),
      dietaryFilters: bool(q.dietaryFilters, D.qr.dietaryFilters),
      showCalories: bool(q.showCalories, D.qr.showCalories),
      showAllergens: bool(q.showAllergens, D.qr.showAllergens),
      callCooldownSec: int(q.callCooldownSec, 0, 600, D.qr.callCooldownSec),
      tipPresetsPct: tips.length ? tips : D.qr.tipPresetsPct,
      defaultTipPct: int(q.defaultTipPct, 0, 40, D.qr.defaultTipPct),
      splitModes: (Array.isArray(q.splitModes) ? q.splitModes.filter((m): m is SplitMode => ["equal", "items", "custom"].includes(m as string)) : D.qr.splitModes).slice(0, 3),
      feedbackAfterPay: bool(q.feedbackAfterPay, D.qr.feedbackAfterPay),
      lowRatingAlert: int(q.lowRatingAlert, 0, 4, D.qr.lowRatingAlert),
      langDefault: pick(q.langDefault, ["auto", "ar", "en"] as const, D.qr.langDefault),
    },
    booking: {
      online: bool(b.online, D.booking.online),
      maxPartyOnline: int(b.maxPartyOnline, 1, 40, D.booking.maxPartyOnline),
      slotStepMin: [15, 30, 60].includes(b.slotStepMin as number) ? (b.slotStepMin as number) : D.booking.slotStepMin,
      leadTimeMin: int(b.leadTimeMin, 0, 24 * 60, D.booking.leadTimeMin),
      daysAhead: int(b.daysAhead, 1, 120, D.booking.daysAhead),
      deposit: pick(b.deposit, ["off", "large_parties", "peak", "always"] as const, D.booking.deposit),
      depositMinParty: int(b.depositMinParty, 1, 40, D.booking.depositMinParty),
      depositPerGuest: int(b.depositPerGuest, 0, 10_000, D.booking.depositPerGuest),
      peakDays: nums(b.peakDays, 0, 6, D.booking.peakDays),
      peakFromHour: int(b.peakFromHour, 0, 23, D.booking.peakFromHour),
      refundHours: int(b.refundHours, 0, 168, D.booking.refundHours),
      noShowGraceMin: int(b.noShowGraceMin, 0, 120, D.booking.noShowGraceMin),
      noShowPolicy: { ar: text(policy.ar, 400, D.booking.noShowPolicy.ar), en: text(policy.en, 400, D.booking.noShowPolicy.en) },
      waitlistNotify: bool(b.waitlistNotify, D.booking.waitlistNotify),
      reminderHours: nums(b.reminderHours, 1, 72, D.booking.reminderHours),
      whatsappConfirm: bool(b.whatsappConfirm, D.booking.whatsappConfirm),
      occasions: Array.isArray(b.occasions) ? ids(b.occasions, 12) : D.booking.occasions,
      autoConfirm: bool(b.autoConfirm, D.booking.autoConfirm),
      onlineDeposit: bool(b.onlineDeposit, D.booking.onlineDeposit),
      waitlistHoldMin: int(b.waitlistHoldMin, 0, 60, D.booking.waitlistHoldMin),
    },
    online: {
      pickup: bool(o.pickup, D.online.pickup),
      delivery: bool(o.delivery, D.online.delivery),
      scheduled: bool(o.scheduled, D.online.scheduled),
      scheduleDaysAhead: int(o.scheduleDaysAhead, 0, 14, D.online.scheduleDaysAhead),
      minPrepMin: int(o.minPrepMin, 5, 240, D.online.minPrepMin),
      cutoffBeforeCloseMin: int(o.cutoffBeforeCloseMin, 0, 180, D.online.cutoffBeforeCloseMin),
      minOrderDelivery: int(o.minOrderDelivery, 0, 100_000, D.online.minOrderDelivery),
      allowNotes: bool(o.allowNotes, D.online.allowNotes),
      reorder: bool(o.reorder, D.online.reorder),
      substitutions: pick(o.substitutions, ["call", "remove", "similar"] as const, D.online.substitutions),
    },
    waiter: {
      enabled: bool(w.enabled, D.waiter.enabled),
      onTable: bool(w.onTable, D.waiter.onTable),
      onOnline: bool(w.onOnline, D.waiter.onOnline),
      tone: pick(w.tone, ["friendly", "formal", "playful"] as const, D.waiter.tone),
      upsell: pick(w.upsell, ["off", "gentle", "active"] as const, D.waiter.upsell),
      maxUpsellPerReply: int(w.maxUpsellPerReply, 0, 3, D.waiter.maxUpsellPerReply),
      promotedItemIds: ids(w.promotedItemIds),
      excludedItemIds: ids(w.excludedItemIds),
      allergenDisclaimer: bool(w.allergenDisclaimer, D.waiter.allergenDisclaimer),
      serviceActions: bool(w.serviceActions, D.waiter.serviceActions),
      maxMessagesPerSession: int(w.maxMessagesPerSession, 5, 200, D.waiter.maxMessagesPerSession),
      budgetHelper: bool(w.budgetHelper, D.waiter.budgetHelper),
      houseNote: text(w.houseNote, 200, D.waiter.houseNote),
    },
    menu,
  };
}

/** an uploaded (resized) image or an https link; anything else (javascript:, http:, svg data) is dropped */
export function safeImage(v: unknown): string | null {
  if (typeof v !== "string") return null;
  if (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length <= 700_000) return v;
  if (/^https:\/\/[^\s"'<>]+$/.test(v) && v.length <= 600) return v;
  return null;
}
const hex = (v: unknown) => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : "");
const localized = (v: unknown, max: number) => {
  const x = (v ?? {}) as { ar?: unknown; en?: unknown };
  return { ar: text(x.ar, max, ""), en: text(x.en, max, "") };
};
/** a social link: https only (or a bare handle for instagram / tiktok / x / facebook) */
function socialOf(k: MenuSocial, v: unknown): string {
  const s = text(v, 200, "");
  if (!s) return "";
  if (/^https:\/\/[^\s"'<>]+$/.test(s)) return s;
  const handle = s.replace(/^@/, "");
  if (/^[A-Za-z0-9._]{1,40}$/.test(handle) && k !== "maps" && k !== "website") return handle;
  return "";
}

export function menuDesignOf(raw: unknown): MenuDesign {
  const D = DEFAULT_GUEST_SETTINGS.menu;
  const m = (raw ?? {}) as Record<string, unknown>;
  const langs = Array.isArray(m.langs) ? [...new Set(m.langs.filter((x): x is "ar" | "en" => x === "ar" || x === "en"))] : D.langs;
  const wa = typeof m.whatsapp === "string" ? m.whatsapp.replace(/[^\d]/g, "") : "";
  const soc = (m.socials ?? {}) as Record<string, unknown>;
  return {
    published: bool(m.published, D.published),
    theme: pick(m.theme, ["sufra", "classic", "midnight", "garden", "sunset", "minimal"] as const, D.theme),
    primary: hex(m.primary),
    accent: hex(m.accent),
    dark: pick(m.dark, ["auto", "light", "dark"] as const, D.dark),
    layout: pick(m.layout, ["list", "grid", "cards", "compact"] as const, D.layout),
    logo: safeImage(m.logo),
    covers: Array.isArray(m.covers) ? m.covers.map(safeImage).filter((x): x is string => !!x).slice(0, 4) : [],
    tagline: localized(m.tagline, 120),
    announcement: localized(m.announcement, 160),
    showPrices: bool(m.showPrices, D.showPrices),
    showDescriptions: bool(m.showDescriptions, D.showDescriptions),
    showSoldOut: bool(m.showSoldOut, D.showSoldOut),
    showSearch: bool(m.showSearch, D.showSearch),
    showPopular: bool(m.showPopular, D.showPopular),
    showDietary: bool(m.showDietary, D.showDietary),
    showCalories: bool(m.showCalories, D.showCalories),
    showHours: bool(m.showHours, D.showHours),
    ordering: pick(m.ordering, ["full", "whatsapp", "view"] as const, D.ordering),
    whatsapp: /^01[0125]\d{8}$/.test(wa) ? wa : /^201[0125]\d{8}$/.test(wa) ? `0${wa.slice(2)}` : "",
    langs: langs.length ? langs : D.langs,
    defaultLang: pick(m.defaultLang, ["auto", "ar", "en"] as const, D.defaultLang),
    socials: Object.fromEntries(MENU_SOCIALS.map((k) => [k, socialOf(k, soc[k])])) as Record<MenuSocial, string>,
    hideBranding: bool(m.hideBranding, D.hideBranding),
  };
}

/** Deposit for a booking under the restaurant's rule (whole currency units; 0 = none). `at` is local time. */
/** weekday (0 = Sunday) and hour of an instant in a venue time zone (default Africa/Cairo) */
export function zonedDayHour(at: Date, timeZone = "Africa/Cairo"): { day: number; hour: number } {
  const p = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", hour: "numeric", hourCycle: "h23" }).formatToParts(at);
  const wd = p.find((x) => x.type === "weekday")?.value ?? "Sun";
  return { day: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(wd), hour: Number(p.find((x) => x.type === "hour")?.value ?? 0) % 24 };
}

export function depositFor(s: BookingSettings, party: number, at: Date, timeZone = "Africa/Cairo"): number {
  if (s.deposit === "off" || s.depositPerGuest <= 0) return 0;
  const z = zonedDayHour(at, timeZone);
  const peak = s.peakDays.includes(z.day) && z.hour >= s.peakFromHour;
  const applies = s.deposit === "always" || (s.deposit === "large_parties" && party >= s.depositMinParty) || (s.deposit === "peak" && (peak || party >= s.depositMinParty));
  return applies ? s.depositPerGuest * party : 0;
}
