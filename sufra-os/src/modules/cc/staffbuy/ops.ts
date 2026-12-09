/** مبيعات الموظفين: writes (profile from the employee file, the cashier's request, the employee's answer). */
import type { Db } from "@/data/hooks";
import type { StaffRequest } from "@/data/types";
import type { Units } from "@/lib/money";
import { nowIso } from "@/lib/time";
import { dayRange, businessDayOf } from "@/modules/kitchen/review";
import { monthOf, rulesOf, type BuyRequestData, type BuyRules } from "./model";

/** copies the employee file's rules where the cashier can read them (one profile row per employee) */
export async function saveProfile(db: Db, memberId: string, who: { name: string; phones: string[]; finEmployeeId: string | null; branchId: string | null }, rules: BuyRules): Promise<void> {
  const [row] = await db.list("staffRequests", { where: { kind: "profile", memberId }, limit: 1 });
  const data = { ...rulesOf(rules), name: who.name, phones: who.phones.map((p) => p.trim()).filter(Boolean), finEmployeeId: who.finEmployeeId } as unknown as Record<string, unknown>;
  const status = rules.on ? "active" : "off";
  if (row) await db.update("staffRequests", row.id, { data, status, branchId: who.branchId });
  else await db.insert("staffRequests", { kind: "profile", memberId, branchId: who.branchId, checkId: null, status, amount: 0, data, createdBy: db.actorId });
}

/** the cashier asks the employee to approve the bill on his account */
export async function askEmployee(db: Db, x: { memberId: string; checkId: string; branchId: string | null; amount: Units; data: BuyRequestData }): Promise<StaffRequest> {
  // an earlier pending ask for the same bill goes away
  const old = await db.list("staffRequests", { where: { kind: "request", checkId: x.checkId, status: "pending" } });
  await Promise.all(old.map((r) => db.update("staffRequests", r.id, { status: "cancelled" })));
  return db.insert("staffRequests", { kind: "request", memberId: x.memberId, checkId: x.checkId, branchId: x.branchId, status: "pending", amount: x.amount, data: x.data as unknown as Record<string, unknown>, createdBy: db.actorId });
}

export const answerRequest = (db: Db, r: StaffRequest, ok: boolean) =>
  db.update("staffRequests", r.id, { status: ok ? "approved" : "declined", data: { ...r.data, [ok ? "approvedAt" : "decidedAt"]: nowIso() } });

export const cancelRequest = (db: Db, r: StaffRequest) => db.update("staffRequests", r.id, { status: "cancelled" });

export const markUsed = (db: Db, r: StaffRequest, paymentId: string | null) => db.update("staffRequests", r.id, { status: "used", data: { ...r.data, paymentId } });

/** the employee's used requests: today's (for the meal) and this month's (for the limit) */
export async function usedOf(db: Db, memberId: string): Promise<{ today: StaffRequest[]; month: StaffRequest[] }> {
  const now = nowIso();
  const rows = (await db.list("staffRequests", { where: { kind: "request", memberId, status: "used" }, orderBy: [{ field: "createdAt", dir: "desc" }], limit: 300 })).filter((r) => monthOf(r.createdAt) === monthOf(now));
  const from = dayRange(businessDayOf()).from;
  return { today: rows.filter((r) => r.createdAt >= from), month: rows };
}

/**
 * بيع للموظف اتدفع بطريقة تانية غير حسابه (Saqr 2026-12-09): the staff price (meal + discount) was on the bill, so a used row
 * with amount 0 keeps the day's meal counted and the meal's cost on وجبات الموظفين. Nothing goes on his account or limit.
 * Skipped when the bill already has a used row (paid on his account).
 */
export async function recordStaffMeal(db: Db, x: { memberId: string; checkId: string; branchId: string | null; data: BuyRequestData }): Promise<void> {
  const [had] = await db.list("staffRequests", { where: { kind: "request", checkId: x.checkId, status: "used" }, limit: 1 });
  if (had) return;
  await db.insert("staffRequests", { kind: "request", memberId: x.memberId, checkId: x.checkId, branchId: x.branchId, status: "used", amount: 0, data: { ...x.data, paidOther: true, approvedAt: nowIso() } as unknown as Record<string, unknown>, createdBy: db.actorId });
}
