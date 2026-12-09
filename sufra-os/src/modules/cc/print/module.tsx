import { lazy } from "react";
import { Printer } from "lucide-react";
import { defineModule } from "../../types";

/** الطباعة: printer health and test print, the print log with reprint-with-reason, routing with backups, stock labels. */
export default defineModule({
  id: "cc-printing",
  status: "ready",
  icon: Printer,
  title: { ar: "الطباعة", en: "Printing" },
  description: { ar: "حالة الطابعات وتجربة الطباعة، سجل الطباعة وإعادة الطباعة، توجيه الطلبيات والطابعة البديلة، ملصقات المخزون", en: "Printer health, print log and reprints, routing and backups, stock labels" },
  permission: "settings.view",
  nav: { path: "/printing", group: "admin", order: 14 },
  routes: [{ path: "/printing/*", element: lazy(() => import("./PrintingPage")) }],
  keywords: ["طابعة", "طباعة", "printer", "reprint", "إعادة طباعة", "ملصق", "label"],
});
