import { lazy } from "react";
import { HeartHandshake } from "lucide-react";
import { defineModule } from "../types";

/**
 * Loyalty & Growth (docs/spec/loyalty-growth.md): points engine with restaurant + Sufra network wallets, belonging
 * tiers, loyalty & stamp cards (POS bridge: ./posBridge.ts), gifts, in-app marketing and buying Sufra marketplace ads.
 *   /growth/*   marketing.view (edits: marketing.manage, ad spend: ads.buy)
 */
export default defineModule({
  id: "loyalty",
  status: "ready",
  icon: HeartHandshake,
  title: { ar: "الولاء والنمو", en: "Loyalty & growth" },
  description: { ar: "نقاط وشبكة سُفرة ومستويات وكروت وهدايا وحملات وإعلانات", en: "Points, Sufra network, tiers, cards, gifts, campaigns and ads" },
  permission: "marketing.view",
  nav: { path: "/growth", group: "manage", order: 23 },
  keywords: ["loyalty", "points", "tiers", "stamp card", "wallet", "gift", "referral", "campaign", "journey", "ads", "sponsored", "نقاط", "ولاء", "مستويات", "كارت", "هدية", "حملة", "إعلان", "مُموَّل"],
  routes: [{ path: "/growth/*", element: lazy(() => import("./GrowthPage")) }],
});
