import { lazy } from "react";
import { Armchair } from "lucide-react";
import { defineModule } from "../../types";

/** إدارة الصالة: nine table states and timers, merge / move / split, waitlist, seating suggestions, sections, hall KPIs. */
export default defineModule({
  id: "cc-hallmgr",
  status: "ready",
  icon: Armchair,
  title: { ar: "إدارة الصالة", en: "Hall management" },
  description: { ar: "حالة كل ترابيزة ووقتها، الدمج والنقل، قائمة الانتظار، اقتراح الترابيزة، أقسام الويترية ومؤشرات الصالة", en: "Table states and timers, merge and move, waitlist, seating suggestions, sections and hall KPIs" },
  permission: "floor.manage",
  nav: { path: "/hall-manage", group: "service", order: 12 },
  routes: [{ path: "/hall-manage", element: lazy(() => import("./HallPage")) }],
  keywords: ["صالة", "ترابيزات", "انتظار", "دمج", "ويتر", "hall", "waitlist", "tables"],
});
