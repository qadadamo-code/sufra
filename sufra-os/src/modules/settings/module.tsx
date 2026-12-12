import { lazy } from "react";
import { Settings } from "lucide-react";
import { defineModule } from "../types";

export default defineModule({
  id: "settings",
  status: "soon",
  icon: Settings,
  title: { ar: "الإعدادات", en: "Settings" },
  description: { ar: "المطعم والفواتير والضرايب والمستخدمين", en: "Restaurant, invoices, tax and users" },
  permission: "settings.view",
  shortcut: "g s",
  nav: { path: "/settings", group: "admin", order: 10 },
  routes: [
    { path: "/settings", title: { ar: "عام", en: "General" } },
    { path: "/settings/invoice", title: { ar: "الفاتورة", en: "Invoice" }, element: lazy(() => import("./invoice/InvoiceDesigner")) },
    { path: "/settings/tax", title: { ar: "الضرايب", en: "Tax" }, permission: "settings.tax", element: lazy(() => import("./tax/TaxSettings")) },
    { path: "/settings/zatca", title: { ar: "هيئة الزكاة", en: "ZATCA" }, permission: "settings.tax", element: lazy(() => import("./zatca/ZatcaSettings")) },
    { path: "/settings/security", title: { ar: "الأمان", en: "Security" }, element: lazy(() => import("./security/SecurityPage")) },
    // المستخدمين and السجل والاسترجاع live in cc-users (/users, /settings/history)
  ],
  tabs: [
    { path: "/settings", title: { ar: "عام", en: "General" } },
    { path: "/settings/invoice", title: { ar: "الفاتورة", en: "Invoice" } },
    { path: "/settings/tax", title: { ar: "الضرايب", en: "Tax" } },
    { path: "/settings/zatca", title: { ar: "هيئة الزكاة", en: "ZATCA" } },
    { path: "/settings/payments", title: { ar: "الدفع", en: "Payments" } }, // route lives in src/modules/payments
    { path: "/settings/delivery", title: { ar: "التوصيل", en: "Delivery" } },
    { path: "/settings/messaging", title: { ar: "الرسايل", en: "Messaging" } }, // route lives in src/modules/messaging
    { path: "/users", title: { ar: "المستخدمين", en: "Users" } },
    { path: "/settings/history", title: { ar: "السجل والاسترجاع", en: "History & restore" } },
    { path: "/settings/security", title: { ar: "الأمان", en: "Security" } },
  ],
  features: [
    { ar: "شكل الفاتورة: الهيدر والفوتر واللوجو والـ QR وعرض الورق", en: "Invoice layout: header, footer, logo, QR and paper width" },
    { ar: "ملف الضريبة: ١٤٪ (T1/V009) وخدمة ١٢٪ (T9/SC01) والأسعار شاملة ولا لأ", en: "Tax profile: 14% (T1/V009), 12% service (T9/SC01), inclusive or not" },
    { ar: "حد الخصم اللي محتاج PIN مدير، وقفل الشاشة التلقائي", en: "Discount approval limit and auto-lock time" },
    { ar: "الطابعات والمحطات وطلب الـ QR", en: "Printers, stations and QR ordering" },
  ],
  data: ["settings", "printers", "kitchenStations"],
});
