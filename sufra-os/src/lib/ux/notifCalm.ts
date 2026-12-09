/**
 * Calmer notifications — importance levels (after Planet CRM's lib/notifCalm.ts).
 *
 * Three levels; the difference is in the ALERT, never in delivery:
 *   • `high`   — must reach the person (approval needed, refused, a guest waiting, a void/refund, cash, security). Sticky
 *                longer, may sound/vibrate, never merged away silently.
 *   • `normal` — as before (the default for anything we do not recognise: the unknown is never demoted).
 *   • `low`    — for information only (saved, synced, someone else's change): a short quiet toast, no sound, merged freely.
 *
 * The high check runs BEFORE any calm rule, so a message that says "refused" or "urgent" never becomes quiet.
 * Pure: tested in notifCalm.test.ts.
 */

export type NotifLevel = "high" | "normal" | "low";

export interface CalmInput {
  /** an explicit level from the sender — wins over the guess */
  level?: unknown;
  tone?: string;
  title?: unknown;
  body?: unknown;
  id?: string;
}

const LEVELS: NotifLevel[] = ["high", "normal", "low"];
export const isNotifLevel = (v: unknown): v is NotifLevel => LEVELS.includes(v as NotifLevel);

/** "something is asked of you" or "it touches money, guests or safety" (Arabic, Egyptian dialect, English) */
const HIGH_TEXT = new RegExp(
  [
    "مرفوض", "رُفض", "رفض", "موافقة", "بانتظار", "محتاج", "مستني", "عاجل", "طارئ", "شكوى", "مشكلة", "إلغاء", "مرتجع", "استرجاع",
    "فشل", "خطأ", "انتهت", "انقطع", "الجلسة", "نقص", "نفد", "خلص المخزون", "تأخر", "متأخر", "بينادي", "نداء", "الدرج",
    "refused", "rejected", "approval", "waiting", "urgent", "complaint", "void", "refund", "failed", "error", "expired",
    "session", "out of stock", "late", "overdue", "calling", "drawer",
  ].join("|"),
  "i",
);
const HIGH_ID = /^(approval|call|void|refund|security|session|stock-out|late|sla)[-:.]/i;
/** news for information, not action */
const LOW_TEXT = new RegExp(["^اتحفظ", "^تم الحفظ", "^اتنسخ", "^تم النسخ", "اتزامن", "تمت المزامنة", "^saved", "^copied", "synced", "^updated$"].join("|"), "i");
const LOW_ID = /^(saved|copied|synced|info|presence)[-:.]/i;

const text = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : "");

/**
 * The level of a notification/toast:
 *   1) the explicit `level`
 *   2) error tone or high words/ids → high (before any calm rule)
 *   3) known information-only words/ids → low
 *   4) otherwise normal — the unknown is never demoted
 */
export function notifLevel(n: CalmInput | null | undefined): NotifLevel {
  if (!n) return "normal";
  if (isNotifLevel(n.level)) return n.level;
  const title = text(n.title);
  const all = `${title} ${text(n.body)}`;
  const id = String(n.id || "");
  if (n.tone === "error" || HIGH_ID.test(id) || HIGH_TEXT.test(all)) return "high";
  if (LOW_ID.test(id) || LOW_TEXT.test(title)) return "low";
  return "normal";
}

/** does it get a sound / vibration / a long stay on screen? — the quiet ones do not */
export const notifAlerts = (n: CalmInput | null | undefined) => notifLevel(n) !== "low";

/** how long a toast stays (ms) by level and tone; 0 = sticky */
export function calmDuration(level: NotifLevel, tone?: string, hasAction = false): number {
  if (level === "high") return tone === "error" ? 8000 : 6500;
  if (level === "low") return hasAction ? 4000 : 2200;
  return tone === "error" ? 6000 : hasAction ? 5000 : 3500;
}
