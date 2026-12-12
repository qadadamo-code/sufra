import { lazy } from "react";
import { ShieldCheck } from "lucide-react";
import { defineModule } from "../types";

/**
 * Sufra platform: sponsored-placement approval queue, ad policy, auction preview and network points settlement
 * (docs/spec/loyalty-growth.md §1 P15, §6 A9–A13). Sufra staff only (platform.admin). Data: the loyalty module store.
 */
export default defineModule({
  id: "ads-admin",
  status: "ready",
  icon: ShieldCheck,
  title: { ar: "إعلانات سُفرة (المنصة)", en: "Sufra ads (platform)" },
  description: { ar: "مراجعة الإعلانات والسياسة والتسوية بين المطاعم", en: "Ad review, policy and inter-restaurant settlement" },
  permission: "platform.admin",
  nav: { path: "/sufra-ads", group: "admin", order: 95 },
  keywords: ["ads", "approval", "sponsored", "settlement", "إعلانات", "مراجعة", "تسوية", "مُموَّل"],
  routes: [{ path: "/sufra-ads/*", element: lazy(() => import("../loyalty/pages/AdsAdminPage")) }],
});
