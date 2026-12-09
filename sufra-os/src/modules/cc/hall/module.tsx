import { lazy } from "react";
import { MonitorPlay } from "lucide-react";
import { defineModule } from "../../types";

/** نظام الصالة (Saqr 2026-11-29): شاشة الاستدعاء (كيو) للتلفزيون، وشاشة الزبون من الـ QR على الفاتورة. Settings live in اعدادات التشغيل > الصالة. */
export default defineModule({
  id: "cc-hall",
  status: "ready",
  icon: MonitorPlay,
  title: { ar: "شاشة الاستدعاء", en: "Pickup screen" },
  description: { ar: "أرقام الطلبات اللي بتتحضر واللي جاهزة، على شاشة في الصالة", en: "Orders being prepared and ready, on a hall screen" },
  routes: [
    { path: "/queue", element: lazy(() => import("./QueuePage")), layout: "bare", title: { ar: "شاشة الاستدعاء", en: "Pickup screen" } },
    { path: "/p/:orderId", element: lazy(() => import("./PickupPage")), layout: "guest", title: { ar: "طلبك", en: "Your order" } },
  ],
  keywords: ["كيو", "استدعاء", "بيجر", "queue", "pager"],
});
