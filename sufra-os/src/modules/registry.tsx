/**
 * Module registry — the ONE place modules plug into the shell.
 *
 * Every `src/modules/<name>/module.tsx` that default-exports `defineModule({...})` is picked up here
 * at build time (import.meta.glob). To add or replace a module you only touch your own folder:
 *
 *   // src/modules/pos/module.tsx
 *   import { lazy } from "react";
 *   import { Receipt } from "lucide-react";
 *   import { defineModule } from "../types";
 *   export default defineModule({
 *     id: "pos", status: "ready", icon: Receipt, permission: "pos.use", homeFor: ["cashier"],
 *     title: { ar: "الكاشير", en: "POS" }, description: {...},
 *     nav: { path: "/pos", group: "service", order: 10, mobile: true },
 *     routes: [{ path: "/pos/*", element: lazy(() => import("./PosPage")) }],
 *   });
 *
 * Routes, sidebar/bottom-bar items, ⌘K entries, role homes and permission guards all come from this list.
 */
import type { ModuleDef } from "./types";
import { ROLE_HOME, type Role } from "@/auth/roles";
import { can } from "@/auth/permissions";
import { screenAllowed } from "./screens";

// ops/* holds several modules (cameras, radio, support, alerts) under one folder
const found = import.meta.glob<{ default: ModuleDef }>(["./*/module.tsx", "./ops/*/module.tsx", "./cc/*/module.tsx"], { eager: true });

/**
 * Sufra = the Cost Control system + the Sufra modules it does not replace. One module per job, so the nav never shows
 * two entries for the same thing. Every cc module ships (manufacturing screens were not carried over); a classic Sufra
 * module ships only when it is listed here.
 *
 *   job                       winner                  classic module left out
 *   cashier                   cc-pos (/pos)           pos
 *   menu + notes/modifiers    cc-menu (/menu)         menu
 *   orders                    cc-orders (/orders)     orders
 *   kitchen screen            cc-kitchen (/kitchen)   kitchen
 *   waiter                    cc-waiter (/waiter)     waiter
 *   finance (الحسابات)        cc-finance (/finance)   accounting
 *   dashboard (الملخص)        cc-summary (/summary)   overview
 *   stores & purchasing       cc-stores (/stores)     inventory
 *   HR / staff                cc-hr (/hr), cc-users   staff
 *   my page                   cc-me (/me)             hr ("me")
 *   radio / walkie-talkie     cc-talk + cc-radio      ops/radio
 *   rider app                 cc-driver (/driver)     delivery's /driver route (dropped from that module)
 *   floor plan (live+layout)  floor (/floor)          cc-floor (the same FloorPage without a nav entry)
 */
export const SUFRA_CLASSIC_MODULES = [
  "floor", "reservations", "delivery", "guest", "customers", "marketing", "messaging", "payments", "reports", "settings",
  "checklists", "platform", "cameras", "support", "alerts", "help", "desk",
  "onboarding", // تجهيز المطعم بقالب حسب النوع والحجم (pos-menu team)
  "market", "supplier", // السوق: B2B supplier marketplace (restaurant side) + the supplier workspace /supplier/*
  "loyalty", "ads-admin", // الولاء والنمو /growth/* + مراجعة إعلانات سُفرة /sufra-ads/* (loyalty-growth team)
  "voice", // المنيو المسموع، الجرسون الصوتي، إملاء الطلبات وتنبيهات المطبخ /voice/* (voice-conversations team)
  "partners", "trust", // الشركاء والثقة /partners، /join، /partner + ثقة المطعم /trust (partners-trust team)
  "logistics", // الشحن والتوصيل /logistics/* — شركات الشحن والطيارين وتوصيل الموردين (logistics team)
] as const;
const CC_LEFT_OUT = new Set(["cc-floor"]);
const inVersion = (file: string, id: string) =>
  file.startsWith("./cc/") ? !CC_LEFT_OUT.has(id) : (SUFRA_CLASSIC_MODULES as readonly string[]).includes(id);

export const modules: ModuleDef[] = Object.entries(found)
  .map(([file, m]) => {
    if (!m.default?.id) throw new Error(`${file} must default-export defineModule({...})`);
    return [file, m.default] as const;
  })
  .filter(([file, m]) => inVersion(file, m.id))
  .map(([, m]) => m)
  .filter((m) => !m.hidden)
  .sort((a, b) => (a.nav?.order ?? 999) - (b.nav?.order ?? 999));

{
  const ids = new Set<string>();
  for (const m of modules) {
    if (ids.has(m.id)) throw new Error(`duplicate module id "${m.id}"`);
    ids.add(m.id);
  }
}

export const moduleById = (id: string) => modules.find((m) => m.id === id) ?? null;

/** May this role open the module, and has the user's type ticked its screen? */
export const allowed = (m: ModuleDef, role: Role | null) => (!m.permission || can(role, m.permission)) && screenAllowed(m.id);

export function visibleModules(role: Role | null) {
  return modules.filter((m) => m.nav && allowed(m, role));
}

/** Landing route for a role: a module claiming it via homeFor, else ROLE_HOME, else the first visible screen. */
export function homeFor(role: Role | null): string {
  if (!role) return "/login";
  const claimed = modules.find((m) => m.homeFor?.includes(role) && m.nav && allowed(m, role));
  if (claimed?.nav) return claimed.nav.path;
  const fallback = ROLE_HOME[role];
  const target = modules.find((m) => m.nav?.path === fallback);
  if (target && allowed(target, role)) return fallback;
  return visibleModules(role)[0]?.nav?.path ?? "/summary";
}

export type { ModuleDef };
