/**
 * الولاء على الكاشير: يربط الشيك بعضو برنامج الولاء ويحوّل اللي جاي من posBridge لخصم على الفاتورة.
 * Pure helpers + a tiny per-device attachment store (checkId → member + what will be burned).
 * The loyalty module stays the owner of points: this file only calls its public posBridge.
 */
import type { Discount, OrderItem, OrderMode } from "@/data/types";
import type { Units } from "@/lib/money";
import type { EarnLine } from "@/modules/loyalty/points";
import type { OrderChannel } from "@/modules/loyalty/points";

/** what the cashier chose for this check, kept until the bill is paid (then posCommit) or dropped */
export interface LoyaltyAttach {
  checkId: string;
  customerId: string;
  name: string;
  /** points to burn at payment (0 = only earn) */
  burnPoints: number;
  /** EGP value the burned points take off the bill (already applied as a bill discount) */
  burnValue: Units;
  rewardId: string | null;
  rewardName: string | null;
  /** the guest confirmed a large redemption with an OTP (posCommit refuses above settings.cards.otpAbove without it) */
  otpVerified?: boolean;
  at: string;
}

/** OrderItems → the loyalty engine's lines: net = (unit + options) × qty − line discount, void lines left out */
export function loyaltyLines(items: Pick<OrderItem, "itemId" | "qty" | "unitPrice" | "modifiers" | "discount" | "status">[], categoryOf: (itemId: string) => string | null): (EarnLine & { categoryId: string | null })[] {
  return items
    .filter((i) => i.status !== "void" && i.qty > 0)
    .map((i) => ({
      itemId: i.itemId,
      categoryId: categoryOf(i.itemId),
      qty: i.qty,
      net: Math.max(0, (i.unitPrice + i.modifiers.reduce((a, m) => a + m.price, 0)) * i.qty - i.discount) as Units,
    }));
}

/** the loyalty engine knows three channels: in the restaurant, delivery, online/apps */
export function loyaltyChannel(mode: OrderMode | null | undefined, aggregator = false): OrderChannel {
  if (aggregator) return "online";
  return mode === "delivery" ? "delivery" : "dine_in";
}

export const LOYALTY_REASON = "نقاط ولاء";

/** points burned → an amount bill discount, never above what is due */
export function burnDiscount(value: Units, due: Units): Discount | null {
  const v = Math.max(0, Math.min(value, due));
  return v > 0 ? { kind: "amount", value: v as Units } : null;
}

/** share of the sale that was refunded, in basis points (10000 = whole bill) */
export function refundBp(refunded: number, saleTotal: number): number {
  if (saleTotal <= 0) return 10_000;
  return Math.max(0, Math.min(10_000, Math.round((Math.abs(refunded) / saleTotal) * 10_000)));
}

/* ── per-device attachment store (localStorage; survives a reload while the bill is open) ── */
const KEY = "sufra-os.loyaltyAttach";
const read = (): Record<string, LoyaltyAttach> => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "{}") as Record<string, LoyaltyAttach>;
  } catch {
    return {};
  }
};
const write = (m: Record<string, LoyaltyAttach>) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(m));
  } catch {
    /* private mode: the attachment lives only in memory for this bill */
  }
};
export const loyaltyAttach = {
  get: (checkId: string | null | undefined): LoyaltyAttach | null => (checkId ? read()[checkId] ?? null : null),
  set(a: LoyaltyAttach) {
    const m = read();
    m[a.checkId] = a;
    // keep the last 50 only: paid bills are removed on commit, abandoned ones age out
    const keep = Object.values(m).sort((x, y) => y.at.localeCompare(x.at)).slice(0, 50);
    write(Object.fromEntries(keep.map((x) => [x.checkId, x])));
  },
  drop(checkId: string) {
    const m = read();
    delete m[checkId];
    write(m);
  },
};
