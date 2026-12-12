import { lazy } from "react";
import { Building2 } from "lucide-react";
import { defineModule } from "../../types";

/**
 * المكتب الخلفي: finance statements, cash box & cash, custody ageing, stores (valuation, FEFO, temperature, receiving),
 * recipe cost formulas, printing routing, the control panel and the smart layer — everything behind the counter.
 * Spec: docs/spec/back-office.md. Gate: accounting.view (owner 1000, manager 3000, accountant 9000); every tab adds its own.
 */
export default defineModule({
  id: "cc-backoffice",
  status: "ready",
  icon: Building2,
  title: { ar: "المكتب الخلفي", en: "Back office" },
  description: { ar: "المالية والصندوق والعهدة والمخازن ومعادلات التكلفة والطباعة ولوحة التحكم مع تنبيهات ذكية", en: "Finance, cash, custody, stores, cost formulas, printing and the control panel with smart alerts" },
  permission: "accounting.view",
  nav: { path: "/backoffice", group: "manage", order: 23 },
  routes: [{ path: "/backoffice/*", element: lazy(() => import("./BackOfficePage")) }],
  keywords: ["مكتب خلفي", "back office", "قائمة الدخل", "ميزانية", "تدفقات نقدية", "صندوق", "درج", "جرد أعمى", "عجز", "زيادة", "خزينة", "إيداع", "عهدة", "مخزن", "صلاحية", "FEFO", "حرارة", "تكلفة الطبق", "تسعير", "طابعة", "صلاحيات", "موافقات", "سجل المراجعة", "نسخ احتياطي", "ETA", "فاتورة إلكترونية"],
});
