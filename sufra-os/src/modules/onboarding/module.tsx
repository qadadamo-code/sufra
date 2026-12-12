import { lazy } from "react";
import { Wand2 } from "lucide-react";
import { defineModule } from "../types";

export default defineModule({
  id: "onboarding",
  status: "ready",
  icon: Wand2,
  title: { ar: "تجهيز المطعم", en: "Restaurant setup" },
  description: { ar: "اختار نوع المطعم وحجمه، وسفرة تجهز الكاشير والمنيو والملاحظات والمطبخ", en: "Pick your restaurant type and size; Sufra sets up the POS, menu, notes and kitchen" },
  permission: "settings.edit",
  nav: { path: "/setup", group: "admin", order: 9 },
  routes: [
    { path: "/setup", title: { ar: "اختيار القالب", en: "Pick a template" }, element: lazy(() => import("./OnboardingPage")) },
    { path: "/setup/profile", title: { ar: "إعدادات التشغيل", en: "Operating settings" }, element: lazy(() => import("./ProfileSettings")) },
    { path: "/setup/roles", title: { ar: "أدوار الموظفين", en: "Staff roles" }, element: lazy(() => import("./RolesPage")) },
  ],
  tabs: [
    { path: "/setup", title: { ar: "القالب", en: "Template" } },
    { path: "/setup/profile", title: { ar: "إعدادات التشغيل", en: "Operating settings" } },
    { path: "/setup/roles", title: { ar: "أدوار الموظفين", en: "Staff roles" } },
  ],
  features: [
    { ar: "٩ أنواع مطاعم × ٤ أحجام: كافيه، مشويات، بيتزا، فاين داينينج، مطبخ سحابي، عصاير، مخبز، سلسلة", en: "9 business types × 4 sizes" },
    { ar: "فئات المنيو والمحطات والإضافات والملاحظات السريعة جاهزة، من غير ما يمسح حاجة موجودة", en: "Ready categories, stations, modifier groups and quick notes — never deletes existing data" },
    { ar: "أسباب الخصم والإلغاء، الموافقات، البقشيش، الخدمة، إقفال اليوم، طرق الدفع والعملات", en: "Discount/void reasons, approvals, tips, service, day close, payment methods and currencies" },
  ],
  data: ["settings", "menuCategories", "kitchenStations", "modifierGroups", "modifiers", "memberships"],
});
