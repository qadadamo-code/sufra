import { lazy } from "react";
import { HandCoins } from "lucide-react";
import { defineModule } from "../../types";
import { useCustodyBadge, useCustodyTabs } from "./tabs";

/** العهد والنثرية: cash custody per employee, petty-cash boxes, and the custody of uniforms, devices, keys and tools. */
export default defineModule({
  id: "cc-custody",
  status: "ready",
  icon: HandCoins,
  title: { ar: "العهد والنثرية", en: "Custody & petty cash" },
  description: { ar: "العهد النقدية وتسويتها بالفواتير، صندوق النثرية، وعهد الأصول والمعدات مع الموظفين", en: "Cash custody and its settlement, petty cash, and staff asset custody" },
  permission: "hr.self",
  nav: { path: "/custody", group: "manage", order: 24, mobile: true, useBadge: useCustodyBadge, useMobileSub: () => useCustodyTabs().tabs },
  routes: [{ path: "/custody/*", element: lazy(() => import("./CustodyPage")) }],
  keywords: ["عهدة", "عهد", "نثرية", "custody", "petty cash", "يونيفورم", "تابلت", "مفاتيح", "تسوية"],
});
