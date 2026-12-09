import { lazy } from "react";
import { UtensilsCrossed } from "lucide-react";
import { defineModule } from "../../types";

/** شاشة الويتر: في الخدمة شبه الذاتية والكاملة. */
export default defineModule({
  id: "cc-waiter",
  status: "ready",
  icon: UtensilsCrossed,
  title: { ar: "شاشة الويتر", en: "Waiter" },
  description: { ar: "نداءات الباس، مكان الزبون، شيك كل ترابيزة ووقت التجهيز", en: "Pass calls, tables, checks and ETA" },
  // بتظهر حسب الشاشات المعلّمة على الدور، مش حسب مستوى الصلاحيات
  hall: ["semi", "full"],
  nav: { path: "/waiter", group: "service", order: 10, mobile: true },
  routes: [{ path: "/waiter", element: lazy(() => import("./WaiterPage")) }],
  keywords: ["ويتر", "جرسون", "waiter", "ترابيزة"],
});
