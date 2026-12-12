import { lazy } from "react";
import { Building2 } from "lucide-react";
import { defineModule } from "../../types";
import { useBranchTabs } from "./tabs";
import { useRequestsBadge } from "./useRequestsBadge";

/** الفروع وقواعدها: org → brands → branches → halls, branch rules with HQ locks, branch staff and loans, branch sourcing. */
export default defineModule({
  id: "cc-branches",
  status: "ready",
  icon: Building2,
  title: { ar: "الفروع وقواعدها", en: "Branches and rules" },
  description: { ar: "البراندات والفروع وبياناتها، قواعد كل فرع والقفل من الإدارة، موظفين الفروع والإعارة، التوريد والتحويلات", en: "Brands and branches, branch rules locked by HQ, branch staff and loans, sourcing and transfers" },
  permission: "settings.view",
  nav: { path: "/branches", group: "manage", order: 25, useMobileSub: () => useBranchTabs().tabs, useBadge: useRequestsBadge },
  routes: [{ path: "/branches/*", element: lazy(() => import("./BranchesPage")) }],
  keywords: ["فروع", "فرع", "براند", "قواعد", "إعارة", "تحويل", "branches", "brand", "rules", "transfer"],
});
