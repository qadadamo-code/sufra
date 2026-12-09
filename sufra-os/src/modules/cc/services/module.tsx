import { lazy } from "react";
import { Sparkles } from "lucide-react";
import { defineModule } from "../../types";

/** شاشة الخدمات: نداءات الصالة والمرافق، والمهام الدورية، والتقرير اليومي. */
export default defineModule({
  id: "cc-services",
  status: "ready",
  icon: Sparkles,
  title: { ar: "شاشة الخدمات", en: "Services" },
  description: { ar: "نداءات الترابيزات والمرافق والمهام الدورية والتقرير اليومي", en: "Hall calls, periodic tasks and daily report" },
  // بتظهر حسب الشاشات المعلّمة على الدور، مش حسب مستوى الصلاحيات
  hall: ["semi", "full"],
  nav: { path: "/services", group: "service", order: 12, mobile: true },
  routes: [{ path: "/services", element: lazy(() => import("./ServicesPage")) }],
  keywords: ["خدمات", "نظافة", "حمامات", "مهام", "services"],
});
