/**
 * Automated WhatsApp messages (spec 4.10, 4.11) and the sender number strategy (spec 4.13, 4.14). Pure: the caller
 * passes events + settings + consent and gets back what to send (or why not), and from which number.
 */
import type { ConversationSettings, NumberMode } from "@/data/voiceTypes";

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

const fmtTime = (iso: string) => {
  const d = new Date(iso);
  const h = d.getHours() % 12 || 12;
  return `${h}${d.getMinutes() ? ":" + String(d.getMinutes()).padStart(2, "0") : ""} ${d.getHours() >= 12 ? "م" : "ص"}`;
};
const fmtDay = (iso: string, now: Date) => (new Date(iso).toDateString() === now.toDateString() ? "النهارده" : new Date(iso).toLocaleDateString("ar-EG", { weekday: "long", day: "numeric", month: "long" }));

export function textFor(e: AutoEvent, now: Date): string {
  switch (e.kind) {
    case "booking_confirmed":
      return `أهلًا ${e.name} 👋 حجزك اتأكد لـ ${e.party} أفراد ${fmtDay(e.startsAt, now)} الساعة ${fmtTime(e.startsAt)} في ${e.branch}. لو حابب تغيّر رد علينا هنا.`;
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

const SETTING: Record<AutoEvent["kind"], keyof ConversationSettings["automations"]> = {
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
  cfg: ConversationSettings;
  /** consent status for the phone ("opted_in" | "opted_out" | undefined) */
  consent: (phone: string) => "opted_in" | "opted_out" | undefined;
  /** keys already sent (dedupe) */
  sent: ReadonlySet<string>;
  /** inside quiet hours for marketing-like sends */
  quiet?: boolean;
}

export function decide(e: AutoEvent, c: AutoCtx): AutoDecision {
  const category: AutoDecision["category"] = e.kind === "review_ask" ? "marketing" : "utility";
  const base = { event: e, category, text: textFor(e, c.now), sendAt: null as string | null };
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
