import { lazy } from "react";
import { Truck } from "lucide-react";
import { defineModule } from "../types";

/**
 * مساحة المورد — the supplier side of السوق (docs/spec/market.md, headline 10). Public routes with the supplier's own
 * email + PIN sign-in (./session.ts): onboarding, dashboard & performance, RFQ inbox & bid composer, orders board,
 * catalogue (+ CSV), price lists & zone pricing, capacity calendar, promotions, invoices / statements / payouts,
 * disputes, team (owner / sales / warehouse / driver) and settings.
 */
export default defineModule({
  id: "supplier",
  status: "ready",
  icon: Truck,
  title: { ar: "مساحة المورد", en: "Supplier workspace" },
  description: { ar: "الموردين: الكتالوج وعروض الأسعار والطلبات والمستحقات", en: "Suppliers: catalogue, bids, orders and payouts" },
  keywords: ["supplier", "vendor", "مورد", "موردين"],
  routes: [
    { path: "/supplier/login", element: lazy(() => import("./LoginPage")), layout: "guest" },
    { path: "/supplier/join", element: lazy(() => import("./JoinPage")), layout: "guest" },
    { path: "/supplier/*", element: lazy(() => import("./SupplierApp")), layout: "guest" },
  ],
  data: ["marketSuppliers", "marketSupplierUsers", "marketProducts", "marketPriceLists", "marketRfqs", "marketBids", "marketOrders", "marketDisputes"],
});
