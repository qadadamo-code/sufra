/**
 * Loyalty cards (pure): card numbers with a Luhn check digit, rotating signed QR payloads (anti-screenshot), Apple /
 * Google Wallet pass models (signing happens server-side, gated on owner keys), stamp cards ("buy 9 get the 10th"),
 * Egyptian phone normalisation and masking for the cashier lookup. Spec §3.
 */
import { sha256 } from "@/lib/sha256";
import type { CardSettings, LoyaltyCard, StampCardDef, StampState, TierDef } from "@/data/loyaltyTypes";
import { addDays, hash32 } from "./time";

/* ───────────── numbers ───────────── */

export function luhnDigit(digits: string): number {
  let sum = 0;
  let dbl = true;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (dbl) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    dbl = !dbl;
  }
  return (10 - (sum % 10)) % 10;
}

/** "SUF 1234 5678 9012" style: prefix + 11 digits from the customer id + Luhn digit. Deterministic. */
export function cardNumber(customerId: string, prefix = "SUF"): string {
  const a = hash32(`card:${customerId}`).toString().padStart(10, "0");
  const b = (hash32(`card2:${customerId}`) % 10).toString();
  const body = (a + b).slice(0, 11);
  return `${prefix}${body}${luhnDigit(body)}`;
}

export function validCardNumber(n: string): boolean {
  const m = /^([A-Z]{2,4})(\d{11})(\d)$/.exec(n.replace(/\s/g, "").toUpperCase());
  return !!m && luhnDigit(m[2]) === Number(m[3]);
}

export const formatCardNumber = (n: string) => n.replace(/^([A-Z]+)(\d{4})(\d{4})(\d{4})$/, "$1 $2 $3 $4");

/* ───────────── rotating QR ───────────── */

export const qrWindow = (now: Date, rotationSeconds: number) => (rotationSeconds > 0 ? Math.floor(now.getTime() / (rotationSeconds * 1000)) : 0);
const sig = (secret: string, number: string, window: number) => sha256(`${secret}|${number}|${window}`).slice(0, 10);

/** `SUFRA1.<card number>.<window>.<sig>` — changes every `rotationSeconds` (0 = static code). */
export function qrPayload(number: string, now: Date, secret: string, rotationSeconds: number): string {
  const w = qrWindow(now, rotationSeconds);
  return `SUFRA1.${number}.${w}.${sig(secret, number, w)}`;
}

export type QrCheck = { ok: true; number: string } | { ok: false; reason: "format" | "signature" | "expired" };

export function verifyQr(payload: string, now: Date, secret: string, rotationSeconds: number, tolerance = 1): QrCheck {
  const m = /^SUFRA1\.([A-Z0-9]+)\.(\d+)\.([0-9a-f]{10})$/.exec(payload.trim());
  if (!m) return { ok: false, reason: "format" };
  const [, number, ws, s] = m;
  const w = Number(ws);
  if (sig(secret, number, w) !== s) return { ok: false, reason: "signature" };
  if (rotationSeconds > 0 && Math.abs(qrWindow(now, rotationSeconds) - w) > tolerance) return { ok: false, reason: "expired" };
  if (rotationSeconds === 0 && w !== 0) return { ok: false, reason: "expired" };
  return { ok: true, number };
}

/* ───────────── phones ───────────── */

/** Egyptian mobile → "01XXXXXXXXX" (accepts +20 / 0020 / 20 / Arabic-Indic digits / spaces). null when invalid. */
export function normalizePhone(raw: string): string | null {
  let s = raw.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[^\d+]/g, "");
  if (s.startsWith("+20")) s = "0" + s.slice(3);
  else if (s.startsWith("0020")) s = "0" + s.slice(4);
  else if (s.startsWith("20") && s.length === 12) s = "0" + s.slice(2);
  else if (s.length === 10 && s.startsWith("1")) s = "0" + s;
  return /^01[0125]\d{8}$/.test(s) ? s : null;
}

export const maskPhone = (phone: string, keep = 4) => (phone.length <= keep ? phone : "•".repeat(Math.max(0, phone.length - keep)) + phone.slice(-keep));

/* ───────────── wallet passes ───────────── */

export interface PassFields {
  card: Pick<LoyaltyCard, "number">;
  memberName: string;
  points: number;
  tier: Pick<TierDef, "name" | "color">;
  restaurantName: string;
  qr: string;
}

/** Apple Wallet `pass.json` (storeCard). Signed into a .pkpass by the server with the Pass Type ID certificate. */
export function applePassJson(f: PassFields, s: Pick<CardSettings, "cardColor" | "codeFormat">, env: { passTypeId: string; teamId: string }) {
  return {
    formatVersion: 1,
    passTypeIdentifier: env.passTypeId,
    teamIdentifier: env.teamId,
    serialNumber: f.card.number,
    organizationName: f.restaurantName,
    description: `${f.restaurantName} loyalty`,
    backgroundColor: s.cardColor,
    foregroundColor: "#ffffff",
    labelColor: "#f5e6c8",
    storeCard: {
      headerFields: [{ key: "tier", label: "المستوى", value: f.tier.name.ar }],
      primaryFields: [{ key: "points", label: "النقاط", value: f.points, changeMessage: "رصيدك بقى %@ نقطة" }],
      secondaryFields: [{ key: "name", label: "الاسم", value: f.memberName }],
      backFields: [{ key: "number", label: "رقم الكارت", value: formatCardNumber(f.card.number) }],
    },
    barcodes: [{ format: s.codeFormat === "code128" ? "PKBarcodeFormatCode128" : s.codeFormat === "pdf417" ? "PKBarcodeFormatPDF417" : "PKBarcodeFormatQR", message: s.codeFormat === "qr" ? f.qr : f.card.number, messageEncoding: "iso-8859-1" }],
  };
}

/** Google Wallet LoyaltyObject (saved through a signed JWT "Save to Google Wallet" link). */
export function googleLoyaltyObject(f: PassFields, env: { issuerId: string; classSuffix: string }) {
  return {
    id: `${env.issuerId}.${f.card.number}`,
    classId: `${env.issuerId}.${env.classSuffix}`,
    state: "ACTIVE",
    accountId: f.card.number,
    accountName: f.memberName,
    loyaltyPoints: { label: "Points", balance: { int: f.points } },
    secondaryLoyaltyPoints: { label: "Tier", balance: { string: f.tier.name.en } },
    barcode: { type: "QR_CODE", value: f.qr, alternateText: formatCardNumber(f.card.number) },
    hexBackgroundColor: f.tier.color,
  };
}

/* ───────────── stamp cards ───────────── */

export interface StampLine {
  itemId: string;
  categoryId: string | null;
  qty: number;
}

export interface StampResult {
  state: StampState;
  added: number;
  rewards: number;
  expired: boolean;
}

/** Stamps that a visit adds to one card. Caps per visit, expires stale cards, rolls the extra over after a reward. */
export function addStamps(card: StampCardDef, current: StampState | null, lines: StampLine[], at: string): StampResult {
  let st: StampState = current ?? { cardId: card.id, stamps: 0, firstStampAt: null, rewardsIssued: 0, rewardsUsed: 0 };
  let expired = false;
  if (st.firstStampAt && card.expiryDays > 0 && Date.parse(addDays(st.firstStampAt, card.expiryDays)) <= Date.parse(at) && st.stamps > 0) {
    st = { ...st, stamps: 0, firstStampAt: null };
    expired = true;
  }
  if (!card.active || card.required <= 0) return { state: st, added: 0, rewards: 0, expired };
  const qualifying = lines.reduce((a, l) => a + (card.itemIds.includes(l.itemId) || (!!l.categoryId && card.categoryIds.includes(l.categoryId)) ? Math.max(0, l.qty) : 0), 0);
  const added = card.maxPerVisit > 0 ? Math.min(qualifying, card.maxPerVisit) : qualifying;
  if (!added) return { state: st, added: 0, rewards: 0, expired };
  const total = st.stamps + added;
  const rewards = Math.floor(total / card.required);
  const left = total % card.required;
  return {
    state: { ...st, stamps: left, firstStampAt: left === 0 ? null : rewards > 0 ? at : st.firstStampAt ?? at, rewardsIssued: st.rewardsIssued + rewards },
    added,
    rewards,
    expired,
  };
}

/** Rewards waiting to be used on this card. */
export const stampRewardsOpen = (s: StampState) => s.rewardsIssued - s.rewardsUsed;

/** Use one earned free item. */
export function useStampReward(s: StampState): StampState {
  if (stampRewardsOpen(s) <= 0) throw new Error("no_reward");
  return { ...s, rewardsUsed: s.rewardsUsed + 1 };
}

/* ───────────── card lifecycle ───────────── */

export function blockCard(c: LoyaltyCard): LoyaltyCard {
  if (c.status !== "active") throw new Error("not_active");
  return { ...c, status: "blocked" };
}

export function replaceCard(c: LoyaltyCard, newId: string, at: string, prefix: string): { old: LoyaltyCard; fresh: LoyaltyCard } {
  if (c.status === "replaced") throw new Error("already_replaced");
  const fresh: LoyaltyCard = { ...c, id: newId, number: cardNumber(`${c.customerId}:${newId}`, prefix), status: "active", issuedAt: at, replacedBy: null, walletApple: "none", walletGoogle: "none" };
  return { old: { ...c, status: "replaced", replacedBy: newId }, fresh };
}
