import { Headset } from "lucide-react";
import { defineModule } from "../../types";
import { tillOnly } from "../pos/TillGuard";

/** شاشة الكول سنتر (Saqr 2026-12-04): بتظهر حسب الشاشات المعلّمة على الدور، وعلى أجهزة الكول سنتر لما القفل شغال. */
export default defineModule({
  id: "cc-callcenter",
  status: "ready",
  icon: Headset,
  title: { ar: "الكول سنتر", en: "Call center" },
  description: { ar: "طلبات التليفون: الزبون وعناوينه، المنيو، وإرسال الطلب لكاشير ومطبخ الفرع", en: "Phone orders: customer and addresses, menu, send to the branch" },
  nav: { path: "/callcenter", group: "service", order: 8, mobile: true },
  routes: [{ path: "/callcenter", element: tillOnly(() => import("./CallCenterPage"), "callcenter") }],
  keywords: ["كول سنتر", "تليفون", "call center", "phone", "طلبات"],
});
