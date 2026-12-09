/**
 * ورق تنبيه المطبخ (Saqr 2026-12-04, kitchen printers mode): a cancelled line, a cancelled order, lines added to an order
 * already in the kitchen, and an edited line each print a slip on the printers of the lines' categories.
 */
import { modPrint } from "@/lib/modCount";
import type { OrderItem } from "@/data/types";
import type { KitchenAlert, KitchenLine } from "./KitchenTicket";

/** the reason a sent line is voided with when the cashier edits it (it comes back as a new line, printed as «تعديل») */
export const EDIT_REASON = "تعديل";

export const lineOf = (l: OrderItem): KitchenLine => ({ qty: l.qty, name: l.name.ar || l.name.en, modifiers: modPrint(l.modifiers, l.qty, (m) => m.name.ar || m.name.en), notes: l.notes, toGo: l.toGo });

const firstSent = (all: OrderItem[]) => all.reduce<string | null>((a, i) => (i.firedAt && (!a || i.firedAt < a) ? i.firedAt : a), null);

/**
 * the alert on a ticket of lines just sent: an edit when a line of the same printer was voided for an edit a moment
 * before, an addition when the order already had lines in the kitchen, else none (a first ticket)
 */
export function sendAlert(all: OrderItem[], fresh: OrderItem[], firedAt: string, samePrinter: (i: OrderItem) => boolean): KitchenAlert | null {
  const ids = new Set(fresh.map((l) => l.id.split("~")[0]));
  const at = Date.parse(firedAt);
  const prior = all.filter((i) => !ids.has(i.id) && i.firedAt && Date.parse(i.firedAt) < at - 1000);
  if (!prior.length) return null;
  const sentAt = firstSent(prior);
  const removed = prior.filter((i) => i.status === "void" && i.voidReason === EDIT_REASON && Math.abs(Date.parse(i.updatedAt) - at) < 90_000 && samePrinter(i));
  if (removed.length) return { kind: "edit", sentAt, removed: removed.map(lineOf) };
  return { kind: "add", sentAt };
}

/** a slip for lines cancelled after they went to the kitchen (the whole order when nothing of it is left) */
export function voidAlert(all: OrderItem[], voided: OrderItem[], orderVoid: boolean, approvedBy: string | null): KitchenAlert {
  const left = all.some((i) => i.firedAt && i.status !== "void");
  return { kind: orderVoid || !left ? "voidAll" : "void", sentAt: firstSent(all), reason: voided.find((i) => i.voidReason)?.voidReason ?? null, approvedBy };
}

/** voided lines that need a slip: sent to the kitchen, not part of an edit */
export const needsVoidSlip = (i: OrderItem) => i.status === "void" && !!i.firedAt && i.voidReason !== EDIT_REASON;
