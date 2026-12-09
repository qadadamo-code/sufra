import { lazy } from "react";
import { BookOpen } from "lucide-react";
import { defineModule } from "../../types";

/** المنيو: الفئات والأصناف ومجموعات الخيارات (الحجم، كومبو، إكسترا، ملاحظات) وأسعارها، زي Bonbell. */
export default defineModule({
  id: "cc-menu",
  status: "ready",
  icon: BookOpen,
  title: { ar: "المنيو", en: "Menu" },
  description: { ar: "الفئات والأصناف والإضافات والملاحظات وأسعارها، اللي بتظهر للكاشير", en: "Categories, items, options and notes with their prices, as the till shows them" },
  permission: "pos.use",
  nav: { path: "/menu", group: "service", order: 6 },
  routes: [
    // قراءة منيو بالذكاء الاصطناعي (صور / PDF / رابط ← مراجعة ← استيراد)
    { path: "/menu/scan", element: lazy(() => import("./scan/ScanPage")) },
    { path: "/menu/*", element: lazy(() => import("./MenuPage")) },
  ],
  keywords: ["menu", "منيو", "اصناف", "إضافات", "اضافات", "ملاحظات", "اكسترا", "كومبو", "قراءة منيو", "ذكاء اصطناعي", "scan"],
});
