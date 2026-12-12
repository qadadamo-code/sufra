import { lazy } from "react";
import { Handshake } from "lucide-react";
import { defineModule } from "../types";

/**
 * Partners & Trust (الشركاء والثقة) — spec: docs/spec/partners-trust.md.
 *   /partners      platform control room (platform_admin): review queue, directory, tiers, disputes, escrow, risk, policy, audit
 *   /join[/:kind]  public application wizard (guest layout, no sign-in)
 *   /partner       partner portal for suppliers, carriers and drivers (guest layout, phone + code)
 * Restaurants see their own standing under /trust (../trust/module.tsx). Other modules read standing via ./api.ts.
 */
export default defineModule({
  id: "partners",
  status: "ready",
  icon: Handshake,
  title: { ar: "الشركاء والثقة", en: "Partners & trust" },
  description: { ar: "انضمام الموردين والناقلين والسوّاقين، المراجعة، المستويات، النزاعات والضمان", en: "Supplier, carrier and driver onboarding, review, tiers, disputes and escrow" },
  permission: "platform.admin",
  nav: { path: "/partners", group: "admin", order: 2, mobile: false },
  keywords: ["partners", "suppliers", "drivers", "onboarding", "kyc", "escrow", "disputes", "شركاء", "موردين", "سواقين", "ضمان", "نزاع"],
  routes: [
    { path: "/partners", element: lazy(() => import("./ControlRoom")) },
    { path: "/join", element: lazy(() => import("./JoinPage")), layout: "guest" },
    { path: "/join/:kind", element: lazy(() => import("./JoinPage")), layout: "guest" },
    { path: "/partner", element: lazy(() => import("./PortalPage")), layout: "guest" },
  ],
});
