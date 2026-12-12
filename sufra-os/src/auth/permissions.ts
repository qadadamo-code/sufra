/**
 * Permissions matrix — the single source of truth for what each role may do in the app.
 * Postgres RLS (supabase/migrations/0001_init.sql) enforces the data side of the same rules;
 * this file drives the UI (what to show, when to ask for a manager PIN).
 *
 *   can(role, "menu.edit")                      → boolean
 *   authorize(role, { kind: "discount", pct })  → { ok } | { ok:false, needs:"approval", approvers } | { ok:false, needs:"denied" }
 */
import { ROLES, ROLE_RANK, type Role } from "./roles";

export const PERMISSIONS = [
  // service
  "pos.use",
  "orders.create",
  "orders.edit",
  "orders.transfer",
  "orders.void",
  "orders.discount",
  "orders.comp",
  "checks.split",
  "checks.merge",
  "checks.reopen",
  "payments.take",
  "payments.refund",
  "drawer.open",
  "shift.close",
  "floor.view",
  "floor.manage", // seat guests, move tables, mark dirty
  "floor.edit", // edit the layout
  "waiter.use",
  "service_calls.handle",
  "kitchen.view",
  "kitchen.bump",
  "menu.availability", // 86 an item
  "delivery.view",
  "delivery.dispatch",
  "delivery.run",
  "reservations.view",
  "reservations.manage",
  "customers.view",
  "customers.edit",
  "messages.use", // WhatsApp inbox, templates, consent, message log (Wave 2)
  // CRM & marketing (Wave 2)
  "marketing.view",
  "marketing.manage",
  "ads.buy", // buy Sufra sponsored placements (spends money)
  // inventory & purchasing (Wave 3)
  "inventory.view", // stock, recipes, reports
  "inventory.count", // stock counts, waste, receiving deliveries
  "inventory.manage", // items, recipes, transfers, production, approve counts
  "purchasing.manage", // suppliers, purchase orders, supplier invoices & payments
  // central-kitchen manufacturing (Sufra Cost Control)
  "production.view", // batches, last production prices, labels
  "production.run", // make a batch (signed by the chef who is signed in)
  "production.manage", // products, recipes, constants, void a batch
  // shift opening / closing checklists
  "checklists.do", // tick the tasks of your department: every restaurant role
  "checklists.manage", // edit the lists, see who did what
  // management
  "dashboard.view",
  "reports.view",
  "reports.financial",
  "menu.edit",
  "staff.view",
  "staff.manage",
  "staff.payroll",
  "hr.self", // my schedule, clock in/out, my leave/advances/payslips (/me) — every restaurant role (Wave 3 HR)
  "accounting.view",
  "accounting.post",
  "settings.view",
  "settings.edit",
  "settings.tax",
  "audit.view",
  "restaurant.billing",
  // operations extras (Wave 3): cameras, walkie-talkie, support desk, alerts
  "cameras.view", // live wall, POS ↔ video exceptions, occupancy (owner/admin/manager)
  "radio.use", // walkie-talkie: every restaurant role
  "tickets.handle", // guest complaints inbox (owner/admin/manager)
  "help.view", // help center + "request Sufra support": every restaurant role
  "alerts.view", // alerts center (owner/admin/manager)
  // Sufra platform (super-admin) — Sufra staff only, never a restaurant role
  "platform.admin",
  // Sufra logistics (src/modules/logistics): restaurants follow their supplies, carriers their shipments, Sufra everything
  "logistics.view",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const without = (...xs: Permission[]) => new Set<Permission>(PERMISSIONS.filter((p) => !xs.includes(p)));
const only = (...xs: Permission[]) => new Set<Permission>(xs);

/** ops permissions every restaurant role has (walkie-talkie, help center). */
const OPS_ALL_STAFF: Permission[] = ["radio.use", "help.view", "checklists.do"];
const SERVICE_BASE: Permission[] = ["floor.view", "service_calls.handle", "reservations.view", "customers.view", "kitchen.view"];

export const MATRIX: Record<Role, ReadonlySet<Permission>> = {
  owner: without("platform.admin"),
  admin: without("restaurant.billing", "platform.admin"),
  manager: without("restaurant.billing", "staff.payroll", "settings.tax", "accounting.post", "platform.admin", "ads.buy"),
  cashier: only(...OPS_ALL_STAFF, "hr.self",
    ...SERVICE_BASE,
    "pos.use",
    "orders.create",
    "orders.edit",
    "orders.transfer",
    "orders.discount",
    "checks.split",
    "checks.merge",
    "payments.take",
    "drawer.open",
    "shift.close",
    "floor.manage",
    "reservations.manage",
    "customers.edit",
    "delivery.view",
    "delivery.dispatch",
    "messages.use",
  ),
  waiter: only(...OPS_ALL_STAFF, "hr.self", ...SERVICE_BASE, "waiter.use", "orders.create", "orders.edit", "orders.transfer", "checks.split", "floor.manage", "reservations.manage", "customers.edit"),
  chef: only(...OPS_ALL_STAFF, "hr.self", "kitchen.view", "kitchen.bump", "menu.availability", "menu.edit", "reports.view", "staff.view", "inventory.view", "inventory.count", "inventory.manage", "production.view", "production.run", "production.manage"),
  kitchen: only(...OPS_ALL_STAFF, "hr.self", "kitchen.view", "kitchen.bump", "menu.availability", "inventory.view", "inventory.count", "production.view", "production.run"),
  delivery: only(...OPS_ALL_STAFF, "hr.self", "delivery.view", "delivery.run", "customers.view"),
  accountant: only(...OPS_ALL_STAFF, "hr.self", "dashboard.view", "reports.view", "reports.financial", "accounting.view", "accounting.post", "audit.view", "staff.view", "staff.payroll", "settings.view", "customers.view", "marketing.view", "inventory.view", "purchasing.manage", "production.view", "logistics.view"),
  platform_admin: only("platform.admin", "logistics.view"),
  carrier: only("logistics.view"),
};

/* ───────── the owner's saved matrix (Back office → permissions, bo_docs kind "matrix") ─────────
 * Applied on top of MATRIX, with guardrails. The database applies the same record to the actions it enforces
 * (supabase/migrations/0170_security_sessions.sql: sufra_security.role_perms). */

/** a stored matrix: role → permission keys (src/modules/cc/backoffice/control.ts Matrix) */
export type StoredMatrix = Readonly<Record<string, readonly unknown[]>>;
/** Sufra platform roles: never changed by a restaurant's matrix */
export const PLATFORM_ROLES: readonly Role[] = ["platform_admin", "carrier"];
/** keys only Sufra's own staff may hold: never granted to a restaurant role */
export const PLATFORM_ONLY: readonly Permission[] = ["platform.admin"];
/** what the owner always keeps, whatever is saved: settings, security and who-may-do-what */
export const OWNER_KEEPS: readonly Permission[] = ["settings.view", "settings.edit", "staff.view", "staff.manage", "audit.view"];

const KNOWN = new Set<string>(PERMISSIONS);

/** The effective matrix: built-in, with each saved restaurant role replaced by its saved keys (known keys only). */
export function applyOverrides(stored: StoredMatrix | null | undefined): Record<Role, ReadonlySet<Permission>> {
  if (!stored || typeof stored !== "object") return MATRIX;
  const out = { ...MATRIX } as Record<Role, ReadonlySet<Permission>>;
  for (const role of ROLES) {
    if (PLATFORM_ROLES.includes(role)) continue;
    const keys = (stored as Record<string, unknown>)[role];
    if (!Array.isArray(keys)) continue;
    const next = new Set<Permission>();
    for (const k of keys) if (typeof k === "string" && KNOWN.has(k) && !PLATFORM_ONLY.includes(k as Permission)) next.add(k as Permission);
    if (role === "owner") for (const k of OWNER_KEEPS) next.add(k);
    out[role] = next;
  }
  return out;
}

let EFFECTIVE: Record<Role, ReadonlySet<Permission>> = MATRIX;
/** set (or clear with null) the restaurant's saved matrix; can() follows it from now on */
export function setPermissionOverrides(stored: StoredMatrix | null | undefined): void {
  EFFECTIVE = applyOverrides(stored);
}

export function can(role: Role | null | undefined, p: Permission): boolean {
  return !!role && !!EFFECTIVE[role]?.has(p);
}

/** Sensitive actions: some roles may do them outright, others only with an approver's PIN. */
export type Action =
  /** force: the role has no discount permission, so another person approves with their PIN */
  | { kind: "discount"; pct: number; force?: boolean }
  | { kind: "void"; afterSend: boolean }
  | { kind: "refund" }
  | { kind: "comp" }
  | { kind: "drawer.open"; noSale: boolean }
  | { kind: "check.reopen" }
  | { kind: "price.override" }
  /** الدفع أو حركة درج أو قفل عهدة مش بتاعتك: بموافقة مدير */
  | { kind: "shift.other" }
  /** صناديق الكاشير والخزينة: ترحيل للخزينة / استلام منها، واستلام الترحيل في الخزينة */
  | { kind: "safe.move" }
  | { kind: "safe.receive" }
  /** آجل على حساب زبون: بموافقة مدير عنده «البيع الآجل للزبائن» */
  | { kind: "customer.credit" };

export type Decision = { ok: true } | { ok: false; needs: "approval"; approvers: Role[] } | { ok: false; needs: "denied" };

export interface Policy {
  /** discounts above this % need approval (Settings.discountApprovalPct) */
  discountApprovalPct: number;
}
export const DEFAULT_POLICY: Policy = { discountApprovalPct: 10 };

const MANAGERS: Role[] = ["owner", "admin", "manager"];

/** Who can approve each action with their PIN. */
export function approversFor(_a: Action): Role[] {
  // Today every sensitive action is approved by a manager or above; kept per-action so a restaurant
  // can later let e.g. a head cashier approve small refunds.
  return MANAGERS;
}

export function authorize(role: Role, a: Action, policy: Policy = DEFAULT_POLICY): Decision {
  const isManager = ROLE_RANK[role] >= ROLE_RANK.manager;
  const need = (): Decision => ({ ok: false, needs: "approval", approvers: approversFor(a) });
  switch (a.kind) {
    case "discount":
      if (!can(role, "orders.discount") && !can(role, "orders.create")) return { ok: false, needs: "denied" };
      if (a.force) return need();
      if (isManager) return { ok: true };
      if (can(role, "orders.discount") && a.pct <= policy.discountApprovalPct) return { ok: true };
      return need();
    case "void":
      // removing an item nobody has cooked yet is free; voiding something the kitchen has seen needs a manager
      if (!a.afterSend && can(role, "orders.edit")) return { ok: true };
      if (can(role, "orders.void")) return { ok: true };
      return can(role, "orders.edit") ? need() : { ok: false, needs: "denied" };
    case "refund":
      if (can(role, "payments.refund")) return { ok: true };
      return can(role, "payments.take") ? need() : { ok: false, needs: "denied" };
    case "comp":
      if (can(role, "orders.comp")) return { ok: true };
      return can(role, "orders.edit") ? need() : { ok: false, needs: "denied" };
    case "drawer.open":
      if (!can(role, "drawer.open")) return { ok: false, needs: "denied" };
      // opening the drawer without a sale is logged and needs a manager unless you are one
      return a.noSale && !isManager ? need() : { ok: true };
    case "check.reopen":
      if (can(role, "checks.reopen")) return { ok: true };
      return can(role, "payments.take") ? need() : { ok: false, needs: "denied" };
    case "price.override":
      return isManager ? { ok: true } : can(role, "orders.edit") ? need() : { ok: false, needs: "denied" };
    case "shift.other":
      return isManager ? { ok: true } : need();
    case "safe.move":
    case "safe.receive":
    case "customer.credit":
      // the users-list permission decides (src/auth/approval.tsx); the owner always may
      return role === "owner" ? { ok: true } : need();
  }
}

/** Can `approver` approve action `a`? */
export function canApprove(approver: Role, a: Action): boolean {
  return approversFor(a).includes(approver);
}

export function permissionsOf(role: Role): Permission[] {
  return PERMISSIONS.filter((p) => can(role, p));
}

export { ROLES };
