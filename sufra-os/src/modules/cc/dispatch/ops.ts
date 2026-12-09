/** تحريك طلب التوصيل (Saqr 2026-12-02): المشرف بيعين المندوب، والمندوب بس اللي بيقول «استلمت» و«سلمت». */
import type { Db } from "@/data/hooks";
import type { DispatchInfo, Order } from "@/data/types";

const at = () => new Date().toISOString();
const disp = (o: Order, patch: Partial<DispatchInfo>) => ({ ...(o.dispatch ?? {}), ...patch }) as DispatchInfo;

export const assignDriver = (db: Db, o: Order, driverId: string | null) =>
  db.update("orders", o.id, { driverId, ...(o.deliveryStatus === "picked_up" || o.deliveryStatus === "delivered" ? {} : { deliveryStatus: driverId ? "assigned" : "pending" }), dispatch: disp(o, { assignedAt: driverId ? at() : null }) });

export const pickUp = (db: Db, o: Order) => db.update("orders", o.id, { deliveryStatus: "picked_up", dispatch: disp(o, { pickedUpAt: at() }) });

export const deliver = (db: Db, o: Order) => db.update("orders", o.id, { deliveryStatus: "delivered", dispatch: disp(o, { deliveredAt: at() }) });

/** لينك الخريطة للزبون: اللوكيشن لو متسجل، وإلا البحث بالعنوان */
export const navUrl = (o: Pick<Order, "delivery">) =>
  o.delivery?.lat != null && o.delivery?.lng != null
    ? `https://www.google.com/maps/dir/?api=1&destination=${o.delivery.lat},${o.delivery.lng}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([o.delivery?.address, o.delivery?.area].filter(Boolean).join(" "))}`;
export const waUrl = (phone: string) => `https://wa.me/${phone.replace(/\D/g, "").replace(/^0/, "20")}`;
