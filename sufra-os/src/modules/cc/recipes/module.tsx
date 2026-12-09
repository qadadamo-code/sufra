import { lazy } from "react";
import { BookOpenCheck } from "lucide-react";
import { defineModule } from "../../types";
import { useRecipeTabs } from "./tabs";

/** الوصفات والتكلفة: menu item recipes and the formulas of products made in house (no manufacturing screens). */
export default defineModule({
  id: "cc-recipes",
  status: "ready",
  icon: BookOpenCheck,
  title: { ar: "الوصفات والتكلفة", en: "Recipes & costing" },
  description: { ar: "مكونات كل صنف في المنيو وتكلفته، ووصفات المنتجات اللي بتتعمل في المطبخ", en: "What each menu item is made of and its cost, and the formulas of products made in house" },
  permission: "inventory.view",
  nav: { path: "/recipes", group: "manage", order: 22, useMobileSub: () => useRecipeTabs().tabs },
  routes: [{ path: "/recipes/*", element: lazy(() => import("./RecipesPage")) }],
  keywords: ["recipe", "costing", "وصفة", "وصفات", "تكلفة", "مكونات", "ريسبي", "food cost"],
});
