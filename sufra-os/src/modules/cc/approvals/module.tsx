import { lazy } from "react";
import { ShieldCheck } from "lucide-react";
import { defineModule } from "../../types";

/** الموافقات المعلقة (Saqr 2026-12-08): كل طلبات الموافقة المستنية، تحت التشغيل، لصاحب صلاحية موافقة؛ إشعار الموافقة بيفتحها. */
export default defineModule({
  id: "cc-approvals",
  status: "ready",
  icon: ShieldCheck,
  title: { ar: "الموافقات المعلقة", en: "Pending approvals" },
  description: { ar: "طلبات الموافقة المستنية من الكاشير، والموافقة بالرقم السري", en: "Approval requests waiting, approve with a PIN" },
  nav: { path: "/approvals", group: "service", order: 85 },
  routes: [{ path: "/approvals", element: lazy(() => import("./ApprovalsPage")) }],
  keywords: ["موافقة", "موافقات", "approval"],
});
