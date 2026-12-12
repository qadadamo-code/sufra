import { lazy } from "react";
import { ShoppingBasket } from "lucide-react";
import { defineModule } from "../types";

/**
 * السوق — the Sufra B2B supplier marketplace, restaurant side (docs/spec/market.md): Talabat-style catalogue & cart
 * split per supplier, RFQs with per-line / partial bids, award, purchase orders through receiving QC, GRN, supplier
 * invoice, payment & receipt (finance + stores APIs), disputes, multi-branch sourcing, and the platform desk.
 * The supplier workspace lives in ../supplier (its own login at /supplier).
 */
export default defineModule({
  id: "market",
  status: "ready",
  icon: ShoppingBasket,
  title: { ar: "السوق", en: "Market" },
  description: { ar: "موردين الجملة: قارن الأسعار، اطلب، استلم وادفع", en: "Wholesale suppliers: compare, order, receive and pay" },
  permission: "inventory.view",
  nav: { path: "/market", group: "manage", order: 31, mobile: false },
  keywords: ["market", "suppliers", "rfq", "purchase", "wholesale", "السوق", "موردين", "مورد", "عروض أسعار", "مناقصة", "جملة", "طلب شراء"],
  routes: [{ path: "/market/*", element: lazy(() => import("./MarketPage")) }],
  data: ["marketSuppliers", "marketProducts", "marketPriceLists", "marketRfqs", "marketBids", "marketOrders", "marketDisputes", "marketEvents", "marketSettings", "marketPrefs", "branchPurchaseRules"],
});
