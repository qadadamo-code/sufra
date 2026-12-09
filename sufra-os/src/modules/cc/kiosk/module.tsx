import { lazy } from "react";
import { MonitorSmartphone } from "lucide-react";
import { defineModule } from "../../types";

/** الكشك (Saqr 2026-12-03): the customer orders by himself on a touch screen. Settings live in اعدادات التشغيل > الكشك. */
export default defineModule({
  id: "cc-kiosk",
  status: "ready",
  icon: MonitorSmartphone,
  title: { ar: "الكشك", en: "Kiosk" },
  description: { ar: "شاشة تاتش الزبون بيطلب منها بنفسه", en: "A touch screen where customers order by themselves" },
  routes: [{ path: "/kiosk", element: lazy(() => import("./KioskPage")), layout: "bare", title: { ar: "الكشك", en: "Kiosk" } }],
  keywords: ["كشك", "kiosk", "خدمة ذاتية"],
});
