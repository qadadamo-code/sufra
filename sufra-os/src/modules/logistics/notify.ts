/**
 * Shipment notifications through the existing messaging layer (src/lib/notify): WhatsApp (Cloud API / click-to-chat /
 * BSP, per Settings → Messaging), with the same consent, dedupe and log as customer messages. A message about the
 * receiver's own delivery is transactional. Every send is also written on the shipment's timeline.
 * Another channel can take over with `registerShipmentSender` (e.g. push to the supplier app).
 */
import type { Db } from "@/data/hooks";
import type { LgxDoc, ShipmentData } from "@/data/logisticsTypes";
import { formatMoney } from "@/lib/money";
import { NOTIFY_FOR, stageMessage, type NotifyStage } from "./lib/track";

export type ShipmentSender = (db: Db, to: { phone: string; name: string; who: "restaurant" | "supplier" }, text: string, dedupeKey: string) => Promise<void>;

async function viaMessaging(db: Db, to: { phone: string; name: string }, text: string, dedupeKey: string) {
  const { serviceFor } = await import("@/lib/notify/register");
  const svc = await serviceFor(db);
  await svc.send({ to: to.phone, name: to.name, text, transactional: true, dedupeKey });
}

let sender: ShipmentSender = async (db, to, text, key) => viaMessaging(db, to, text, key);
export function registerShipmentSender(s: ShipmentSender | null) {
  sender = s ?? (async (db, to, text, key) => viaMessaging(db, to, text, key));
}

export async function notifyShipment(db: Db, row: LgxDoc, stage: NotifyStage): Promise<number> {
  const s = row.data as unknown as ShipmentData;
  const vars = {
    code: row.code, supplier: s.supplier.name ?? s.pickup.name, restaurant: s.restaurant.name ?? s.dropoff.name, eta: s.eta, otp: s.otp,
    driver: s.driver?.name, reason: s.failReason ?? undefined, amount: formatMoney(row.amount, { lang: "ar", currency: "EGP" }),
  };
  let sent = 0;
  for (const who of ["restaurant", "supplier"] as const) {
    if (!NOTIFY_FOR[who].includes(stage)) continue;
    const stop = who === "restaurant" ? s.dropoff : s.pickup;
    if (!stop.phone) continue;
    try {
      await sender(db, { phone: stop.phone, name: stop.name, who }, stageMessage(stage, who, vars, "ar"), `lgx:${row.id}:${stage}:${who}${stage === "eta_changed" ? `:${s.eta}` : ""}`);
      sent++;
    } catch {
      // a message that cannot go out never blocks the shipment; the messaging log says why
    }
  }
  return sent;
}
