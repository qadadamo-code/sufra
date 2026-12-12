/**
 * Core of the automated WhatsApp messages (moved from waAutomations.ts, which re-exports it).
 * Automated WhatsApp messages (spec 4.10, 4.11) and the sender number strategy (spec 4.13, 4.14). Pure: the caller
 * passes events + settings + consent and gets back what to send (or why not), and from which number.
 */
/* No imports on purpose: the server bundle (api/_lib/voice-jobs.ts) runs this same code unattended. */
export type NumberMode = "central" | "own" | "both";
/** the slice of settings.conversations the automations read (ConversationSettings from @/data/voiceTypes is assignable to it) */
export interface AutoCfg {
  numberMode: NumberMode;
  automations: { bookingConfirm: boolean; orderReady: boolean; driverOnWay: boolean; reviewAsk: boolean; reviewDelayMin: number; reviewMinTotal: number; supplierNotify: boolean };
}

export type AutoEvent =
  | { kind: "booking_confirmed"; key: string; phone: string; name: string; party: number; startsAt: string; branch: string }
  | { kind: "order_ready"; key: string; phone: string; name: string; number: number; mode: "takeaway" | "dine_in" | "delivery" }
  | { kind: "driver_on_way"; key: string; phone: string; name: string; number: number; driver: string; etaMin: number | null; link?: string }
  | { kind: "review_ask"; key: string; phone: string; name: string; number: number; total: number; closedAt: string; complained: boolean }
  | { kind: "supplier_po"; key: string; phone: string; supplier: string; poNumber: string; deliveryDate: string | null; lines: number }
  | { kind: "supplier_payment"; key: string; phone: string; supplier: string; amount: number; ref: string }
  | { kind: "market_order"; key: string; phone: string; supplier: string; orderNo: string; status: string };

export type SkipReason = "disabled" | "no_consent" | "opted_out" | "duplicate" | "quiet_hours" | "too_early" | "below_min" | "complained" | "no_phone";

export interface AutoDecision {
  event: AutoEvent;
  send: boolean;
  reason: SkipReason | null;
  /** service (inside 24h / utility) vs marketing — decides consent rules and Meta price category */
  category: "utility" | "marketing";
  text: string;
  /** earliest send time (ISO) for delayed ones (review ask) */
  sendAt: string | null;
}

/** wall-clock parts in the restaurant's time zone (the server runs in UTC); no tz = the device's zone */
function parts(iso: string, tz?: string): { h: number; m: number; ymd: string } {
  const d = new Date(iso);
  if (!tz) return { h: d.getHours(), m: d.getMinutes(), ymd: d.toDateString() };
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(d).map((x) => [x.type, x.value]));
    return { h: Number(p.hour) % 24, m: Number(p.minute), ymd: `${p.year}-${p.month}-${p.day}` };
  } catch {
    return { h: d.getUTCHours(), m: d.getUTCMinutes(), ymd: d.toISOString().slice(0, 10) };
  }
}
const fmtTime = (iso: string, tz?: string) => {
  const { h: H, m } = parts(iso, tz);
  const h = H % 12 || 12;
  return `${h}${m ? ":" + String(m).padStart(2, "0") : ""} ${H >= 12 ? "م" : "ص"}`;
};
const fmtDay = (iso: string, now: Date, tz?: string) => {
  if (parts(iso, tz).ymd === parts(now.toISOString(), tz).ymd) return "النهارده";
  try {
    return new Date(iso).toLocaleDateString("ar-EG", { weekday: "long", day: "numeric", month: "long", ...(tz ? { timeZone: tz } : {}) });
  } catch {
    return new Date(iso).toLocaleDateString("ar-EG", { weekday: "long", day: "numeric", month: "long" });
  }
};

export function textFor(e: AutoEvent, now: Date, tz?: string): string {
  switch (e.kind) {
    case "booking_confirmed":
      return `أهلًا ${e.name} 👋 حجزك اتأكد لـ ${e.party} أفراد ${fmtDay(e.startsAt, now, tz)} الساعة ${fmtTime(e.startsAt, tz)} في ${e.branch}. لو حابب تغيّر رد علينا هنا.`;
    case "order_ready":
      return e.mode === "takeaway" ? `${e.name}، طلبك رقم ${e.number} جاهز للاستلام 🛍️ مستنينك!` : `${e.name}، طلبك رقم ${e.number} جاهز 🍽️`;
    case "driver_on_way":
      return `طلبك رقم ${e.number} خرج مع ${e.driver} 🛵${e.etaMin ? ` وهيوصلك خلال حوالي ${e.etaMin} دقيقة` : ""}.${e.link ? ` تتبّع: ${e.link}` : ""}`;
    case "review_ask":
      return `${e.name}، نتمنى الأكل يكون عجبك 🙏 قيّمنا من ١ لـ ٥ برد على الرسالة دي.`;
    case "supplier_po":
      return `السلام عليكم ${e.supplier}، أمر توريد رقم ${e.poNumber} (${e.lines} صنف)${e.deliveryDate ? ` مطلوب ${e.deliveryDate}` : ""}. برجاء التأكيد.`;
    case "supplier_payment":
      return `${e.supplier}: تم تحويل ${e.amount} جنيه — مرجع ${e.ref}. شكرًا لتعاونكم.`;
    case "market_order":
      return `${e.supplier}: طلب السوق ${e.orderNo} بقى «${e.status}».`;
  }
}

const SETTING: Record<AutoEvent["kind"], keyof AutoCfg["automations"]> = {
  booking_confirmed: "bookingConfirm",
  order_ready: "orderReady",
  driver_on_way: "driverOnWay",
  review_ask: "reviewAsk",
  supplier_po: "supplierNotify",
  supplier_payment: "supplierNotify",
  market_order: "supplierNotify",
};

export interface AutoCtx {
  now: Date;
  cfg: AutoCfg;
  /** consent status for the phone ("opted_in" | "opted_out" | undefined) */
  consent: (phone: string) => "opted_in" | "opted_out" | undefined;
  /** keys already sent (dedupe) */
  sent: ReadonlySet<string>;
  /** inside quiet hours for marketing-like sends */
  quiet?: boolean;
  /** IANA zone for times in the text (server side) */
  timeZone?: string;
}

export function decide(e: AutoEvent, c: AutoCtx): AutoDecision {
  const category: AutoDecision["category"] = e.kind === "review_ask" ? "marketing" : "utility";
  const base = { event: e, category, text: textFor(e, c.now, c.timeZone), sendAt: null as string | null };
  const no = (reason: SkipReason): AutoDecision => ({ ...base, send: false, reason });
  if (!c.cfg.automations[SETTING[e.kind]]) return no("disabled");
  if (!e.phone) return no("no_phone");
  if (c.sent.has(`${e.kind}:${e.key}`)) return no("duplicate");
  const consent = c.consent(e.phone);
  if (consent === "opted_out") return no("opted_out");
  // suppliers are business contacts: no customer opt-in needed (never marketing)
  const supplier = e.kind.startsWith("supplier") || e.kind === "market_order";
  if (!supplier && category === "marketing" && consent !== "opted_in") return no("no_consent");
  if (e.kind === "review_ask") {
    if (e.complained) return no("complained");
    if (e.total < c.cfg.automations.reviewMinTotal) return no("below_min");
    const at = Date.parse(e.closedAt) + c.cfg.automations.reviewDelayMin * 60_000;
    if (at > c.now.getTime()) return { ...base, send: false, reason: "too_early", sendAt: new Date(at).toISOString() };
    if (c.quiet) return no("quiet_hours");
  }
  return { ...base, send: true, reason: null };
}

export const SKIP_LABEL: Record<SkipReason, { ar: string; en: string }> = {
  disabled: { ar: "مقفولة من الإعدادات", en: "Disabled in settings" },
  no_consent: { ar: "مفيش موافقة", en: "No opt-in" },
  opted_out: { ar: "الزبون لغى الاشتراك", en: "Opted out" },
  duplicate: { ar: "اتبعتت قبل كده", en: "Already sent" },
  quiet_hours: { ar: "ساعات هادية", en: "Quiet hours" },
  too_early: { ar: "مستنية ميعادها", en: "Scheduled" },
  below_min: { ar: "أقل من الحد", en: "Below minimum" },
  complained: { ar: "فيه شكوى مفتوحة", en: "Open complaint" },
  no_phone: { ar: "مفيش رقم", en: "No phone" },
};

/* ───────── numbers: central Sufra number vs the restaurant's own ───────── */

export interface WaEnvStatus {
  /** /api/whatsapp-send GET: platform default number configured */
  platformDefault: boolean;
  /** tenant WABA connected (own number) */
  ownConnected: boolean;
  webhook: { verifyToken: boolean; appSecret: boolean };
  storage: "supabase" | "none";
}

export type Sender = "central" | "own" | "click_to_chat";

/**
 * Which number sends (spec 4.13). both (default): the restaurant's own number when connected, central otherwise;
 * marketplace/supplier messages prefer central. Nothing connected → click-to-chat (demo / wa.me).
 */
export function routeSender(mode: NumberMode, env: WaEnvStatus, kind: "service" | "marketing" | "supplier"): Sender {
  const own = env.ownConnected;
  const central = env.platformDefault;
  if (mode === "own") return own ? "own" : "click_to_chat";
  if (mode === "central") return central ? "central" : "click_to_chat";
  if (kind === "supplier") return central ? "central" : own ? "own" : "click_to_chat";
  return own ? "own" : central ? "central" : "click_to_chat";
}

/** What the owner still has to set up, as «needs owner setup: ENV» lines (spec 4.14). */
export function waReadiness(mode: NumberMode, env: WaEnvStatus | null): string[] {
  const need: string[] = [];
  if (!env) return ["WHATSAPP_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_VERIFY_TOKEN", "WHATSAPP_APP_SECRET"];
  if ((mode === "central" || mode === "both") && !env.platformDefault) need.push("WHATSAPP_TOKEN", "WHATSAPP_PHONE_NUMBER_ID");
  if ((mode === "own" || mode === "both") && !env.ownConnected) need.push("WABA (Meta Embedded Signup) → messaging_wa_credentials");
  if (!env.webhook.verifyToken) need.push("WHATSAPP_VERIFY_TOKEN");
  if (!env.webhook.appSecret) need.push("WHATSAPP_APP_SECRET");
  if (env.storage === "none") need.push("SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY");
  return [...new Set(need)];
}

/* ───────── events from rows (the Automations preview and the unattended server schedule share this) ───────── */

type L10n = { ar: string; en: string } | string;
export interface AutoRows {
  reservations: { id: string; phone: string; name: string; party: number; startsAt: string; branchId: string | null; status: string; createdAt?: string }[];
  orders: { id: string; number: number; mode: "dine_in" | "takeaway" | "delivery"; status: string; customerId: string | null; deliveryStatus?: string | null; driverId?: string | null; openedAt: string; closedAt?: string | null; total?: number }[];
  customers: { id: string; phone: string; name: string }[];
  branches: { id: string; name: L10n }[];
  members: { id: string; name: string }[];
}

const nameAr = (n: L10n | undefined) => (typeof n === "string" ? n : n?.ar || n?.en || "");

/**
 * Candidate events: bookings confirmed (upcoming; created since `since` when the row says), and orders opened in the
 * last 24 h that are ready (not dine-in), out with a driver, or closed with a customer (review ask).
 */
export function collectEvents(rows: AutoRows, now: Date, opts: { since?: number; driverWord?: string; limit?: number } = {}): AutoEvent[] {
  const day = now.getTime() - 86_400_000;
  const since = opts.since ?? day;
  const cust = new Map(rows.customers.map((c) => [c.id, c]));
  const evs: AutoEvent[] = [];
  for (const r of rows.reservations) {
    if (r.status !== "confirmed" || Date.parse(r.startsAt) < now.getTime()) continue;
    if (r.createdAt && Date.parse(r.createdAt) < since) continue;
    evs.push({ kind: "booking_confirmed", key: r.id, phone: r.phone, name: r.name, party: r.party, startsAt: r.startsAt, branch: nameAr(rows.branches.find((b) => b.id === r.branchId)?.name) });
  }
  for (const o of rows.orders) {
    if (Date.parse(o.openedAt) < day) continue;
    const c = o.customerId ? cust.get(o.customerId) : undefined;
    const phone = c?.phone ?? "";
    const name = c?.name ?? "";
    if (o.status === "ready" && o.mode !== "dine_in") evs.push({ kind: "order_ready", key: o.id, phone, name, number: o.number, mode: o.mode });
    if (o.mode === "delivery" && o.deliveryStatus === "picked_up") evs.push({ kind: "driver_on_way", key: o.id, phone, name, number: o.number, driver: rows.members.find((m) => m.id === o.driverId)?.name ?? opts.driverWord ?? "المندوب", etaMin: null });
    if (o.status === "closed" && o.customerId && o.closedAt) evs.push({ kind: "review_ask", key: o.id, phone, name, number: o.number, total: o.total ?? 0, closedAt: o.closedAt, complained: false });
  }
  return evs.slice(0, opts.limit ?? 200);
}

/** latest consent per phone */
export function consentLookup(consents: readonly { phone: string; status: string; createdAt: string }[]): (phone: string) => "opted_in" | "opted_out" | undefined {
  const last = new Map<string, { status: string; createdAt: string }>();
  for (const c of consents) {
    const prev = last.get(c.phone);
    if (!prev || c.createdAt > prev.createdAt) last.set(c.phone, c);
  }
  return (phone) => {
    const s = last.get(phone)?.status;
    return s === "opted_in" || s === "opted_out" ? s : undefined;
  };
}

/** idempotency key of an event (one send per event, ever) */
export const eventKey = (e: AutoEvent) => `${e.kind}:${e.key}`;

/** reasons that may change by the next run: never recorded, so the event is looked at again */
const TRANSIENT: ReadonlySet<SkipReason> = new Set<SkipReason>(["disabled", "quiet_hours", "too_early", "duplicate"]);

/** Split decisions into: send now, record as skipped (final), or leave for a later run. */
export function runActions(ds: readonly AutoDecision[], maxSends = 50): { send: AutoDecision[]; skip: AutoDecision[]; later: AutoDecision[] } {
  const send: AutoDecision[] = [];
  const skip: AutoDecision[] = [];
  const later: AutoDecision[] = [];
  const seen = new Set<string>();
  for (const d of ds) {
    const k = eventKey(d.event);
    if (seen.has(k)) continue;
    seen.add(k);
    if (d.send) (send.length < maxSends ? send : later).push(d);
    else if (d.reason && TRANSIENT.has(d.reason)) later.push(d);
    else skip.push(d);
  }
  return { send, skip, later };
}
