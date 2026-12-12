/**
 * Permission ENFORCEMENT matrix (security, 2026-12-12). `permissions.ts` says who MAY do something; this file says
 * WHERE the server makes sure of it. A hidden button is not a control: every sensitive permission and every approval
 * action is listed with the server-side markers that enforce it (RLS policy, trigger, RPC check, API check), or, when
 * the server cannot check something, with an explicit `residual` and the detective control that catches abuse (the
 * hash-chained audit log, 0121). Since 0170 the shared-device actor is a short-lived server token (PIN-verified,
 * device-bound) sent as x-sufra-actor, so voids/comps/price overrides/refunds/cash moves are checked against the person
 * at the till, not the signed-in login.
 *
 * enforcementMatrix.test.ts fails when a sensitive permission/action has no row, or when a marker disappears from
 * its file — so a refactor that drops a server check breaks the build instead of silently shipping.
 */
import type { Action, Permission } from "./permissions";

export type Marker = { file: string; marker: string | RegExp; what: string };
export interface Enforcement {
  /** server-side checks (paths relative to the repo root, /home/user/sufra) */
  server: Marker[];
  /** what the server can NOT check, and how abuse is detected instead */
  residual?: string;
}

const M = "sufra-os/supabase/migrations/";

const CHAIN = (table: string): Marker => ({ file: M + "0121_audit_chain.sql", marker: `('${table}'`, what: `${table} changes are hash-chained (tamper-evident)` });

/** permissions that move money, people, settings or data out of the restaurant */
export const SENSITIVE = [
  "orders.void",
  "orders.discount",
  "orders.comp",
  "checks.reopen",
  "payments.take",
  "payments.refund",
  "drawer.open",
  "shift.close",
  "staff.manage",
  "staff.payroll",
  "settings.edit",
  "settings.tax",
  "accounting.post",
  "audit.view",
  "restaurant.billing",
  "platform.admin",
  "ads.buy",
] as const satisfies readonly Permission[];

export const PERMISSION_ENFORCEMENT: Record<(typeof SENSITIVE)[number], Enforcement> = {
  "orders.void": {
    server: [
      { file: M + "0001_init.sql", marker: "('order_items',", what: "order_items writes limited to service roles by RLS" },
      { file: M + "0170_security_sessions.sql", marker: "create trigger order_items_sensitive", what: "void after send needs a server-verified actor (PIN token bound to device) with orders.void, or a manager grant" },
      CHAIN("order_items"),
    ],
  },
  "orders.discount": {
    server: [
      { file: M + "0120_security_core.sql", marker: "create trigger checks_step_up", what: "discount_approved_by must be the acting person or carry a manager step-up grant" },
      { file: M + "0170_security_sessions.sql", marker: "discount_approval_pct", what: "line discounts above the approval % need orders.comp or a manager grant (actor token)" },
      CHAIN("checks"),
    ],
  },
  "orders.comp": {
    server: [{ file: M + "0170_security_sessions.sql", marker: "step_up_required", what: "a comp/discount increase needs an actor with orders.comp or a manager grant" }, CHAIN("order_items")],
  },
  "checks.reopen": {
    server: [{ file: M + "0001_init.sql", marker: "('checks',", what: "checks writes limited to service roles by RLS" }, CHAIN("checks")],
    residual: "status changes are audited (watch list: status, paid, total).",
  },
  "payments.take": {
    server: [{ file: M + "0001_init.sql", marker: "('payments',", what: "payments insert: owner/admin/manager/cashier; update: managers; no delete" }, CHAIN("payments")],
  },
  "payments.refund": {
    server: [
      { file: "api/_lib/pay-handlers.ts", marker: 'bad("step_up_required", 403)', what: "card refunds: approvedBy needs a server step-up check" },
      { file: M + "0170_security_sessions.sql", marker: "create trigger payments_sensitive", what: "refund rows need an actor with payments.refund or a manager grant" },
      { file: "api/_lib/pay-handlers.ts", marker: "refund_in_progress", what: "card refunds: compare-and-set, no double refund" },
      CHAIN("payment_refunds"),
    ],
  },
  "drawer.open": {
    server: [
      { file: M + "0002_pos.sql", marker: "create policy cash_movements_insert", what: "cash movements: insert only, owner/admin/manager/cashier, own branch; no update/delete" },
      { file: M + "0170_security_sessions.sql", marker: "create trigger cash_movements_sensitive", what: "actor_id must be the token's person; no-sale needs a manager actor or grant" },
      CHAIN("cash_movements"),
    ],
  },
  "shift.close": {
    server: [CHAIN("shifts")],
    residual: "closing someone else's shift is approved on the device; audited.",
  },
  "staff.manage": {
    server: [
      { file: M + "0001_init.sql", marker: "create policy memberships_insert", what: "memberships insert/delete: owner/admin" },
      { file: M + "0120_security_core.sql", marker: "create trigger memberships_user_id_guard", what: "a client can never attach someone else's login" },
      { file: M + "0120_security_core.sql", marker: "create policy memberships_mfa_update", what: "TOTP accounts need aal2" },
      { file: M + "0120_security_core.sql", marker: "account_shared", what: "no password/email reset of a login shared with another restaurant" },
      CHAIN("memberships"),
    ],
  },
  "staff.payroll": {
    server: [{ file: M + "0010_hr.sql", marker: /\('payroll_runs',\s+'\{owner,admin,accountant\}'/, what: "payroll runs: owner/admin/accountant" }, CHAIN("payroll_runs")],
  },
  "settings.edit": {
    server: [
      { file: M + "0001_init.sql", marker: "('settings',", what: "settings insert/update: owner/admin" },
      { file: M + "0120_security_core.sql", marker: "create policy settings_mfa_update", what: "TOTP accounts need aal2" },
      { file: M + "0120_security_core.sql", marker: "function public.security_save_settings", what: "security settings: known keys only, clamped" },
      CHAIN("settings"),
    ],
  },
  "settings.tax": {
    server: [{ file: M + "0001_init.sql", marker: "('settings',", what: "tax lives in settings: owner/admin" }],
  },
  "accounting.post": {
    server: [CHAIN("journal_drafts"), CHAIN("fin_entries")],
    residual: "posting is RLS-limited by the accounting migrations; every posted entry is chained.",
  },
  "audit.view": {
    server: [{ file: M + "0121_audit_chain.sql", marker: "create policy audit_chain_select", what: "audit chain: owner/admin/accountant read, nobody writes" }],
  },
  "restaurant.billing": {
    server: [{ file: M + "0120_security_core.sql", marker: "create policy restaurants_mfa_update", what: "restaurant row: TOTP accounts need aal2" }],
  },
  "platform.admin": {
    server: [{ file: M + "0013_ops.sql", marker: "is_platform_admin", what: "platform functions check the platform-admin list" }],
  },
  "ads.buy": {
    server: [],
    residual: "ad purchases are charged through the payments API (signed webhooks, amount check); the screen is owner/admin only.",
  },
};

/** approval actions (src/auth/approval.tsx): who typed the approver PIN must be provable on the server */
export const ACTION_ENFORCEMENT: Record<Action["kind"], Enforcement> = {
  discount: PERMISSION_ENFORCEMENT["orders.discount"],
  refund: PERMISSION_ENFORCEMENT["payments.refund"],
  void: PERMISSION_ENFORCEMENT["orders.void"],
  comp: PERMISSION_ENFORCEMENT["orders.comp"],
  "drawer.open": PERMISSION_ENFORCEMENT["drawer.open"],
  "check.reopen": PERMISSION_ENFORCEMENT["checks.reopen"],
  "price.override": { server: [{ file: M + "0170_security_sessions.sql", marker: "function sufra_security.price_floor", what: "a line below the menu floor needs a manager actor or grant" }, CHAIN("order_items")] },
  "shift.other": PERMISSION_ENFORCEMENT["shift.close"],
  "safe.move": { server: [CHAIN("cash_transfers")], residual: "approved on the device; every transfer is chained." },
  "safe.receive": { server: [CHAIN("cash_transfers")], residual: "approved on the device; every transfer is chained." },
  "customer.credit": { server: [CHAIN("checks")], residual: "approved on the device; the check row is chained." },
};

/** cross-cutting server controls every row above relies on */
export const PLATFORM_CONTROLS: Marker[] = [
  { file: M + "0120_security_core.sql", marker: "function sufra_security.pin_gate", what: "PIN brute-force lockout per device / person / account / restaurant / IP" },
  { file: M + "0120_security_core.sql", marker: "create trigger staff_requests_step_up", what: "remote approvals can't be forged" },
  { file: M + "0170_security_sessions.sql", marker: "function sufra_security.actor_id", what: "shared device: the acting person is a short-lived server token bound to device + PIN" },
  { file: M + "0170_security_sessions.sql", marker: "function sufra_security.role_perms", what: "owner-edited permission matrix applied on the server too" },
  { file: M + "0170_security_sessions.sql", marker: "create policy orders_delete_guard", what: "only never-sent, never-paid bills can be deleted without an orders.void actor" },
  { file: M + "0170_security_sessions.sql", marker: "function public.security_revoke_session", what: "remote sign-out per session / person / device" },
  { file: M + "0120_security_core.sql", marker: "function sufra_security.lockdown", what: "definer functions: anon revoked by default, fixed search_path" },
  { file: M + "0120_security_core.sql", marker: "function sufra_security.guard_revert", what: "undo can't bypass RLS on people/settings/money" },
  { file: M + "0121_audit_chain.sql", marker: "function public.audit_chain_verify", what: "tamper detection" },
  { file: "api/_lib/security.ts", marker: "export async function assertPublicHost", what: "SSRF guard for server fetches" },
  { file: "vercel.json", marker: "Content-Security-Policy", what: "CSP + security headers" },
];
