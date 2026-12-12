/**
 * Renders the demo seed (src/data/seed.ts) as SQL for supabase/seed.sql, so the browser demo and a
 * Supabase project start from the same rows (same UUIDs). Timestamps become `now() ± interval` so the
 * seed always looks like "today". Run `npm run gen:seed` after editing seed.ts.
 */
import { buildSeed, DEMO_PASSWORD, DEMO_STAFF, userId } from "./seed";
import { TABLE_NAMES, type CollectionName } from "./types";

/** fixed reference instant: rows are emitted relative to it */
export const SEED_REF = new Date("2026-10-23T21:00:00+03:00");

const JSONB = new Set(["name", "description", "address", "openingHours", "modifiers", "delivery", "discount", "tax", "invoice", "qrOrdering", "locale", "data", "addresses", "dispatch", "geometry", "hours", "settlement",
  // CRM / marketing / ads (0009_crm.sql)
  "tiers", "stampCards", "rewards", "terms", "consent", "stamps", "target", "bogo", "combo", "window", "limits", "lineDiscounts", "purchaser", "recipient", "variants", "stats", "text",
  "title", "body", "creative", "payment", "daily", "targeting", "pricing", "items", "rules",
  // inventory, recipes & purchasing + menu extras (0012_inventory.sql)
  "packs", "levels", "branchLevels", "lines", "history", "marketplace", "packName", "area", "schedule", "channelPrices", "branchPrices", "comboOf",
  // accounting (0011_accounting.sql)
  "closeHistory", "denominations",
  // manufacturing (0015_production.sql)
  "packaging", "inputs", "outputs", "chefCodes", "meatTypes", "storageMethods", "productCategories", "lists", "spec",
  // shift checklists (0016_checklists.sql)
  "roles", "templateName",
  // HR & payroll (0010_hr.sql)
  "hr", "position", "emergencyContact", "documents", "allowances", "totals", "snapshot", "earnings", "deductions", "employer"]);
/** business-day columns ("YYYY-MM-DD") stay relative to "today" like the timestamps */
const DATE_KEYS = new Set(["startsOn", "endsOn", "date", "dueDate", "closedThrough", /* leave_requests (0010_hr) */ "from", "to"]);
const SKIP: Record<string, string[]> = { memberships: ["hasPin"] };
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

const snake = (k: string) => k.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase());
/** reserved words used as column names (promotions."window") */
const col = (k: string) => (["window", "group", "limit", "end", "from", "to"].includes(snake(k)) ? `"${snake(k)}"` : snake(k));
const q = (s: string) => `'${s.replace(/'/g, "''")}'`;

function lit(key: string, v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "number") return String(v);
  if (JSONB.has(key) && typeof v === "object") return `${q(JSON.stringify(v))}::jsonb`;
  if (Array.isArray(v)) return q(`{${v.map((x) => `"${String(x).replace(/"/g, '\\"')}"`).join(",")}}`);
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") return String(v);
  if (typeof v === "string" && ISO.test(v)) {
    const s = Math.round((Date.parse(v) - SEED_REF.getTime()) / 1000);
    return s === 0 ? "now()" : `now() ${s < 0 ? "-" : "+"} interval '${Math.abs(s)} seconds'`;
  }
  // booking dates (ad_bookings.starts_on/ends_on) stay relative to "today" like the timestamps
  if (DATE_KEYS.has(key) && typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const d = Math.round((Date.parse(`${v}T00:00:00Z`) - Date.parse(`${SEED_REF.toISOString().slice(0, 10)}T00:00:00Z`)) / 86_400_000);
    return d === 0 ? "current_date" : `current_date ${d < 0 ? "-" : "+"} ${Math.abs(d)}`;
  }
  if (typeof v === "string") return q(v);
  return q(JSON.stringify(v));
}

function insert(table: string, rows: Record<string, unknown>[], skip: string[] = [], extra?: (r: Record<string, unknown>) => Record<string, string>, union = false) {
  if (!rows.length) return "";
  // union: rows with optional fields (CRM tables) — every key any row has
  const keys = (union ? [...new Set(rows.flatMap((r) => Object.keys(r)))] : Object.keys(rows[0])).filter((k) => !skip.includes(k));
  const extraKeys = extra ? Object.keys(extra(rows[0])) : [];
  const cols = [...keys.map(col), ...extraKeys].join(", ");
  const values = rows.map((r) => `  (${[...keys.map((k) => ((union && !(k in r)) || r[k] === undefined ? "default" : lit(k, r[k]))), ...(extra ? Object.values(extra(r)) : [])].join(", ")})`).join(",\n");
  return `insert into public.${table} (${cols}) values\n${values}\non conflict (id) do nothing;\n\n`;
}

export interface SeedSqlOptions {
  /** another tenant's seed (Sufra) instead of the demo restaurant */
  build?: (now: Date) => Pick<ReturnType<typeof buildSeed>, "data" | "pins">;
  staff?: { key: string; name: string; role: string; email?: string }[];
  password?: string;
  header?: string;
}

export function seedSql(opts: SeedSqlOptions = {}): string {
  const { data, pins } = (opts.build ?? buildSeed)(SEED_REF);
  const STAFF = opts.staff ?? DEMO_STAFF;
  const PASSWORD = opts.password ?? DEMO_PASSWORD;
  let out = opts.header !== undefined ? `${opts.header}\n\nbegin;\n\n` : "";
  if (opts.header === undefined) out = `-- Sufra OS demo seed — GENERATED by \`npm run gen:seed\` from src/data/seed.ts. Do not edit by hand.\n`;
  if (opts.header === undefined) out += `-- Demo restaurant "مطعم سُفرة – الزمالك". Email logins use the password ${DEMO_PASSWORD}; PINs are in README.md.\n`;
  if (opts.header === undefined) out += `-- Every name, phone number and order here is fictional.\n\nbegin;\n\n`;

  // auth users for the email accounts
  const users = STAFF.filter((s) => s.email);
  out += `insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token) values\n`;
  out += users
    .map((u) => `  (${q(userId(u.key))}, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', ${q(u.email!)}, extensions.crypt(${q(PASSWORD)}, extensions.gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}', ${q(JSON.stringify({ full_name: u.name }))}, now(), now(), '', '', '', '')`)
    .join(",\n");
  out += `\non conflict (id) do nothing;\n\n`;
  out += `insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at) values\n`;
  out += users.map((u) => `  (${q(userId(u.key))}, ${q(userId(u.key))}, ${q(userId(u.key))}, ${q(JSON.stringify({ sub: userId(u.key), email: u.email, email_verified: true }))}, 'email', now(), now(), now())`).join(",\n");
  out += `\non conflict do nothing;\n\n`;

  const rows = (c: CollectionName) => data[c] as unknown as Record<string, unknown>[];
  const order: CollectionName[] = ["restaurants", "branches", "memberships", "staffCompensation", "zones", "tables", "floorDecor", "tableLinks"];
  for (const c of order) out += insert(TABLE_NAMES[c], rows(c), SKIP[c], c === "memberships" ? (r) => ({ pin_hash: pins[r.id as string] ? `extensions.crypt(${q(pins[r.id as string])}, extensions.gen_salt('bf'))` : "null" }) : undefined);
  // stations ↔ printers reference each other: stations first without printer, then printers, then link
  out += insert("kitchen_stations", rows("kitchenStations"), ["printerId"]);
  out += insert("printers", rows("printers"));
  for (const s of data.kitchenStations) if (s.printerId) out += `update public.kitchen_stations set printer_id = ${q(s.printerId)} where id = ${q(s.id)};\n`;
  out += "\n";
  for (const c of ["menuCategories", "modifierGroups", "modifiers"] as CollectionName[]) out += insert(TABLE_NAMES[c], rows(c));
  // menu items carry optional menu-manager columns (channel prices, schedule, combo) on some rows only
  out += insert(TABLE_NAMES.menuItems, rows("menuItems"), [], undefined, true);
  out += insert("customers", rows("customers"), [], undefined, true);
  for (const c of ["reservations", "checks", "orders", "orderItems", "payments", "serviceCalls", "settings", "auditLog", "deliveryZones", "driverShifts", "driverLocations"] as CollectionName[])
    out += insert(TABLE_NAMES[c], rows(c));

  // CRM, loyalty, marketing, Sufra sponsored ads (0009_crm.sql)
  for (const c of ["loyaltyPrograms", "promotions", "segments", "campaigns", "couponCodes", "promoRedemptions", "loyaltyLedger", "giftCards", "giftCardTxns", "campaignMessages", "journeys", "referrals", "promoBanners", "guestFeedback", "marketProfiles", "adSlots", "adBookings"] as CollectionName[])
    out += insert(TABLE_NAMES[c], rows(c), [], undefined, true);
  // inventory, recipes & purchasing (0012_inventory.sql)
  for (const c of ["storageLocations", "suppliers", "stockItems", "supplierItems", "recipes", "purchaseOrders", "goodsReceipts", "supplierInvoices", "supplierPayments", "stockBatches", "stockLevels", "stockMoves", "stockCounts", "stockTransfers"] as CollectionName[])
    out += insert(TABLE_NAMES[c], rows(c), [], undefined, true);
  // Accounting (0011_accounting.sql): journal before the settings row (the period-lock trigger reads closed_through)
  for (const c of ["glAccounts", "costCentres", "cashAccounts", "ledgerEntries", "accountingSettings", "journalDrafts", "cashTransfers", "expenses", "recurringExpenses", "bankLines"] as CollectionName[])
    out += insert(TABLE_NAMES[c], rows(c), [], undefined, true);
  // HR, attendance & payroll (0010_hr.sql)
  for (const c of ["staffProfiles", "shiftTemplates", "rotaShifts", "shiftSwaps", "attendanceDevices", "attendancePunches", "leaveRequests", "leaveBalances", "advances", "payrollAdjustments", "payrollRuns", "payslips"] as CollectionName[])
    out += insert(TABLE_NAMES[c], rows(c), [], undefined, true);
  // central-kitchen manufacturing (0015_production.sql)
  for (const c of ["mfgProducts", "mfgBatches", "mfgSettings"] as CollectionName[]) out += insert(TABLE_NAMES[c], rows(c), [], undefined, true);
  // shift checklists (0016_checklists.sql)
  for (const c of ["checklistTemplates", "checklistRuns"] as CollectionName[]) out += insert(TABLE_NAMES[c], rows(c), [], undefined, true);
  // operating documents (0108_cc_docs.sql) and branches & hall documents (0114_branch_docs.sql)
  for (const c of ["ccDocs", "branchDocs"] as CollectionName[]) out += insert(TABLE_NAMES[c], rows(c), [], undefined, true);
  // Sufra staff with platform-wide access (is_platform_admin())
  for (const s of STAFF.filter((x) => x.role === "platform_admin" && x.email)) out += `insert into public.platform_admins (user_id) values (${q(userId(s.key))}) on conflict do nothing;

`;

  // continue today's order numbers after the seeded ones
  const max = Math.max(0, ...data.orders.map((o) => o.number));
  if (data.orders.length) out += `insert into public.order_counters (branch_id, day, last) values (${q(data.branches[0].id)}, (now() at time zone 'Africa/Cairo')::date, ${max})\non conflict (branch_id, day) do update set last = greatest(order_counters.last, excluded.last);\n\n`;
  out += `commit;\n`;
  return out;
}
