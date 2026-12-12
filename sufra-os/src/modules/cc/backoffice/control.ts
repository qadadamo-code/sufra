/**
 * لوحة التحكم — the settings centre (scope resolution + Arabic-aware search), the permission matrix editor, the
 * approvals engine with configurable thresholds, the audit-log viewer, data import validation (xlsx rows) and the
 * backups / owner-setup status.
 */
import type { ApprovalAction, ApprovalRequest, ApprovalRule, AuditEntry, BackupRun, Pt, Scope, SettingDef, SettingValue } from "@/data/backOfficeTypes";
import { SETTINGS } from "./settings";

// ───────────────────────────── settings centre ─────────────────────────────
export interface SettingCtx { orgId: string; branchId?: string; role?: string; userId?: string; deviceId?: string }
/** the most specific scope wins: device › user › role › branch › org › the platform default */
const ORDER: Scope[] = ["device", "user", "role", "branch", "org", "platform"];
const idFor = (s: Scope, c: SettingCtx) => ({ device: c.deviceId, user: c.userId, role: c.role, branch: c.branchId, org: c.orgId, platform: "platform" })[s];

export function resolveSetting<T = unknown>(key: string, ctx: SettingCtx, values: readonly SettingValue[], defs: readonly SettingDef[] = SETTINGS): { value: T; from: Scope | "default" } {
  const def = defs.find((d) => d.key === key);
  if (!def) throw new Error(`unknown setting ${key}`);
  for (const s of ORDER) {
    const id = idFor(s, ctx);
    if (!id) continue;
    const v = values.find((x) => x.key === key && x.scope === s && x.scopeId === id);
    if (v) return { value: v.value as T, from: s };
  }
  return { value: def.default as T, from: "default" };
}

/** a value may only be set at its own scope or a wider one (a device setting can be set for the whole branch) */
export function canSetAt(def: SettingDef, scope: Scope): boolean {
  return ORDER.indexOf(scope) >= ORDER.indexOf(def.scope) || scope === def.scope;
}

export function validateSetting(def: SettingDef, v: unknown): string | null {
  switch (def.type) {
    case "boolean": return typeof v === "boolean" ? null : "boolean";
    case "number": case "days": case "percent": case "money": {
      if (typeof v !== "number" || !Number.isFinite(v)) return "number";
      if (def.type !== "number" && v < 0) return "negative";
      if (def.type === "money" && !Number.isInteger(v)) return "piastres";
      if (def.type === "percent" && v > 100) return "max";
      if (def.min !== undefined && v < def.min) return "min";
      if (def.max !== undefined && v > def.max) return "max";
      return null;
    }
    case "enum": return def.options?.includes(String(v)) ? null : "option";
    case "time": return typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? null : "time";
    case "text": return typeof v === "string" ? null : "text";
  }
}

/** Arabic search normalisation: alef forms, ta marbuta, alef maqsura, tatweel and diacritics */
export const normAr = (s: string) => s.toLowerCase().replace(/[ً-ٰٟـ]/g, "").replace(/[إأآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/\s+/g, " ").trim();

export function searchSettings(q: string, defs: readonly SettingDef[] = SETTINGS): SettingDef[] {
  const words = normAr(q).split(" ").filter(Boolean);
  if (!words.length) return [...defs];
  return defs
    .map((d) => {
      const hay = normAr(`${d.label.ar} ${d.label.en} ${d.key} ${d.headline}`);
      const score = words.reduce((a, w) => a + (hay.includes(w) ? (normAr(d.label.ar).startsWith(w) || normAr(d.label.en).startsWith(w) ? 3 : 1) : -100), 0);
      return { d, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.d);
}

// ───────────────────────────── permission matrix ─────────────────────────────
export type Matrix = Record<string, readonly string[]>; // role → permission keys
export interface MatrixChange { role: string; permission: string; change: "grant" | "revoke" }

export function diffMatrix(before: Matrix, after: Matrix): MatrixChange[] {
  const out: MatrixChange[] = [];
  for (const role of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const b = new Set(before[role] ?? []), a = new Set(after[role] ?? []);
    for (const p of a) if (!b.has(p)) out.push({ role, permission: p, change: "grant" });
    for (const p of b) if (!a.has(p)) out.push({ role, permission: p, change: "revoke" });
  }
  return out.sort((x, y) => x.role.localeCompare(y.role) || x.permission.localeCompare(y.permission));
}

/** rules no edit may break: the owner keeps the control panel; a cashier never posts journals; at least one role approves */
export function matrixGuards(m: Matrix): string[] {
  const errs: string[] = [];
  const has = (r: string, p: string) => (m[r] ?? []).includes(p);
  if (!has("owner", "settings.edit")) errs.push("owner-settings");
  if (!has("owner", "audit.view")) errs.push("owner-audit");
  if (has("cashier", "accounting.post")) errs.push("cashier-posting");
  if (has("waiter", "accounting.post") || has("waiter", "staff.payroll")) errs.push("waiter-finance");
  if (!Object.keys(m).some((r) => r !== "owner" && has(r, "accounting.post"))) errs.push("no-poster-besides-owner");
  return errs;
}

export const togglePerm = (m: Matrix, role: string, perm: string): Matrix => {
  const cur = new Set(m[role] ?? []);
  if (cur.has(perm)) cur.delete(perm); else cur.add(perm);
  return { ...m, [role]: [...cur].sort() };
};

// ───────────────────────────── approvals engine ─────────────────────────────
/**
 * The chain an action needs: the rule for the action whose minAmount is the highest one ≤ amount (a branch rule beats
 * an org-wide one). No rule matching → no approval.
 */
export function chainFor(action: ApprovalAction, amount: Pt, branchId: string, rules: readonly ApprovalRule[]): ApprovalRule | null {
  const cands = rules.filter((r) => r.action === action && amount >= r.minAmount && (!r.branchId || r.branchId === branchId));
  if (!cands.length) return null;
  return cands.sort((a, b) => (b.branchId ? 1 : 0) - (a.branchId ? 1 : 0) || b.minAmount - a.minAmount)[0];
}

export function openRequest(x: { id: string; action: ApprovalAction; amount: Pt; branchId: string; requestedBy: string; at: string }, rules: readonly ApprovalRule[]): ApprovalRequest | null {
  const r = chainFor(x.action, x.amount, x.branchId, rules);
  if (!r) return null;
  return { ...x, steps: r.chain.map((role) => ({ role })), state: "pending" };
}

export class ApprovalError extends Error {}

/** decide the next step: the role must match the step (owner may sign any step), the requester never approves their own */
export function decide(req: ApprovalRequest, x: { role: string; by: string; decision: "approved" | "rejected"; at: string }, rules: readonly ApprovalRule[]): ApprovalRequest {
  if (req.state !== "pending") throw new ApprovalError(`request is ${req.state}`);
  const rule = chainFor(req.action, req.amount, req.branchId, rules);
  const expires = rule ? Date.parse(req.at) + rule.expiresMin * 60_000 : Infinity;
  if (Date.parse(x.at) > expires) return { ...req, state: "expired" };
  if (x.by === req.requestedBy) throw new ApprovalError("cannot approve your own request");
  const i = req.steps.findIndex((s) => !s.decision);
  const step = req.steps[i];
  if (step.role !== x.role && x.role !== "owner") throw new ApprovalError(`step needs ${step.role}`);
  if (req.steps.some((s) => s.by === x.by)) throw new ApprovalError("one person signs one step");
  const steps = req.steps.map((s, j) => (j === i ? { ...s, by: x.by, at: x.at, decision: x.decision } : s));
  const state = x.decision === "rejected" ? "rejected" : steps.every((s) => s.decision === "approved") ? "approved" : "pending";
  return { ...req, steps, state };
}

export const expireStale = (reqs: readonly ApprovalRequest[], now: string, rules: readonly ApprovalRule[]) =>
  reqs.map((r) => {
    if (r.state !== "pending") return r;
    const rule = chainFor(r.action, r.amount, r.branchId, rules);
    return rule && Date.parse(now) > Date.parse(r.at) + rule.expiresMin * 60_000 ? { ...r, state: "expired" as const } : r;
  });

// ───────────────────────────── audit ─────────────────────────────
export interface AuditFilter { actor?: string; action?: string; entity?: string; branchId?: string; from?: string; to?: string; q?: string }

export function filterAudit(es: readonly AuditEntry[], f: AuditFilter): AuditEntry[] {
  const q = f.q ? normAr(f.q) : "";
  return es
    .filter((e) => (!f.actor || e.actor === f.actor) && (!f.action || e.action.startsWith(f.action)) && (!f.entity || e.entity === f.entity) && (!f.branchId || e.branchId === f.branchId) && (!f.from || e.at >= f.from) && (!f.to || e.at <= `${f.to}￿`))
    .filter((e) => !q || normAr(`${e.actor} ${e.action} ${e.entity} ${e.entityId} ${JSON.stringify(e.after ?? {})}`).includes(q))
    .sort((a, b) => b.at.localeCompare(a.at));
}

/** field-by-field before/after of an audit entry */
export function auditDiff(e: Pick<AuditEntry, "before" | "after">): { field: string; before: unknown; after: unknown }[] {
  const keys = new Set([...Object.keys(e.before ?? {}), ...Object.keys(e.after ?? {})]);
  return [...keys].filter((k) => JSON.stringify(e.before?.[k]) !== JSON.stringify(e.after?.[k])).map((k) => ({ field: k, before: e.before?.[k], after: e.after?.[k] }));
}

// ───────────────────────────── import / export ─────────────────────────────
export interface Column { key: string; header: string; type: "text" | "number" | "money" | "enum" | "date"; required?: boolean; options?: string[]; unique?: boolean }
export interface ImportResult<T> { ok: T[]; errors: { row: number; column: string; error: string }[]; duplicates: number }

/**
 * Validate rows read from an xlsx sheet (header row matched by Arabic or English header). Money columns accept
 * "1,250.50" and become piastres. Nothing is written: with dry-run on, the screen shows this result first.
 */
export function validateImport<T = Record<string, unknown>>(rows: readonly Record<string, unknown>[], cols: readonly Column[]): ImportResult<T> {
  const ok: T[] = [];
  const errors: ImportResult<T>["errors"] = [];
  const seen = new Map<string, Set<string>>();
  let duplicates = 0;
  rows.forEach((raw, i) => {
    const out: Record<string, unknown> = {};
    let bad = false;
    for (const c of cols) {
      const v = raw[c.header] ?? raw[c.key];
      const empty = v === undefined || v === null || String(v).trim() === "";
      if (empty) {
        if (c.required) { errors.push({ row: i + 2, column: c.header, error: "required" }); bad = true; }
        continue;
      }
      const s = String(v).trim();
      if (c.type === "number" || c.type === "money") {
        const n = Number(s.replace(/,/g, "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))));
        if (!Number.isFinite(n)) { errors.push({ row: i + 2, column: c.header, error: "number" }); bad = true; continue; }
        out[c.key] = c.type === "money" ? Math.round(n * 100) : n;
      } else if (c.type === "enum") {
        if (!c.options?.includes(s)) { errors.push({ row: i + 2, column: c.header, error: "option" }); bad = true; continue; }
        out[c.key] = s;
      } else if (c.type === "date") {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) { errors.push({ row: i + 2, column: c.header, error: "date" }); bad = true; continue; }
        out[c.key] = s;
      } else out[c.key] = s;
      if (c.unique) {
        const set = seen.get(c.key) ?? new Set<string>();
        if (set.has(s)) { duplicates++; errors.push({ row: i + 2, column: c.header, error: "duplicate" }); bad = true; }
        set.add(s);
        seen.set(c.key, set);
      }
    }
    if (!bad) ok.push(out as T);
  });
  return { ok, errors, duplicates };
}

export const IMPORT_SCHEMAS: Record<"items" | "accounts" | "suppliers" | "opening_stock", Column[]> = {
  items: [
    { key: "code", header: "الكود", type: "text", required: true, unique: true },
    { key: "nameAr", header: "الاسم", type: "text", required: true },
    { key: "baseUnit", header: "الوحدة", type: "enum", options: ["g", "ml", "pc"], required: true },
    { key: "storage", header: "التخزين", type: "enum", options: ["dry", "chilled", "frozen", "ambient"] },
    { key: "cost", header: "التكلفة", type: "money" },
  ],
  accounts: [
    { key: "code", header: "رقم الحساب", type: "text", required: true, unique: true },
    { key: "nameAr", header: "اسم الحساب", type: "text", required: true },
    { key: "cls", header: "النوع", type: "enum", options: ["asset", "liability", "equity", "revenue", "expense"], required: true },
    { key: "parent", header: "الحساب الأب", type: "text" },
  ],
  suppliers: [
    { key: "name", header: "المورد", type: "text", required: true, unique: true },
    { key: "phone", header: "الموبايل", type: "text" },
    { key: "taxId", header: "الرقم الضريبي", type: "text" },
  ],
  opening_stock: [
    { key: "code", header: "الكود", type: "text", required: true },
    { key: "warehouse", header: "المخزن", type: "text", required: true },
    { key: "qty", header: "الكمية", type: "number", required: true },
    { key: "unitCost", header: "تكلفة الوحدة", type: "money", required: true },
    { key: "expiresAt", header: "الصلاحية", type: "date" },
  ],
};

// ───────────────────────────── backups & owner setup ─────────────────────────────
export function backupStatus(runs: readonly BackupRun[], now: string, rpoHours: number): { state: "ok" | "stale" | "failing" | "never"; lastOk: BackupRun | null; ageHours: number | null; failuresInRow: number } {
  const sorted = [...runs].sort((a, b) => b.at.localeCompare(a.at));
  const lastOk = sorted.find((r) => r.ok) ?? null;
  let failuresInRow = 0;
  for (const r of sorted) { if (r.ok) break; failuresInRow++; }
  if (!lastOk) return { state: sorted.length ? "failing" : "never", lastOk: null, ageHours: null, failuresInRow };
  const ageHours = (Date.parse(now) - Date.parse(lastOk.at)) / 3_600_000;
  return { state: failuresInRow >= 2 ? "failing" : ageHours > rpoHours ? "stale" : "ok", lastOk, ageHours, failuresInRow };
}

/** env keys the back office can use; each missing one shows "needs owner setup: <ENV_NAME>" */
export const OWNER_ENV = [
  { env: "ETA_CLIENT_ID", ar: "الفاتورة الإلكترونية - معرف العميل", feature: "eta" },
  { env: "ETA_CLIENT_SECRET", ar: "الفاتورة الإلكترونية - السر", feature: "eta" },
  { env: "WHATSAPP_TOKEN", ar: "تنبيهات واتساب (العهد والكاشير)", feature: "notify" },
  { env: "BACKUP_BUCKET", ar: "مكان النسخ الاحتياطي", feature: "backup" },
  { env: "BANK_FEED_KEY", ar: "كشف البنك الآلي لمطابقة الإيداعات", feature: "bank" },
] as const;
export const ownerSetup = (present: ReadonlySet<string>) => OWNER_ENV.map((e) => ({ ...e, ok: present.has(e.env) }));
