/**
 * صناديق الكاشير والخزينة (Saqr 2026-12-08).
 *  - لكل جهاز كاشير رئيسي حساب «صندوق» في شجرة الحسابات (مربوط بالجهاز)، وخزينة الفرع حساب الكاش بتاع الفرع.
 *  - «ترحيل نقود للخزينة» / «استلام نقود من الخزينة»: بموافقة اللي عنده «ترحيل نقود بين الصندوق والخزينة»، بوصل مسلسل.
 *    من وردية مفتوحة بتتسجل كمان حركة درج (صرف / إيداع) عشان المتوقع وتقرير Z.
 *  - لو «تأكيد الاستلام في الخزينة» شغال في الجهاز: الحركة «في الطريق» لحد ما أمين الخزينة يأكدها برقمه السري.
 *  - الترحيل للحسابات: مباشر (أول تطبيق مدير أو محاسب مفتوح بيقيدها) أو يدوي (المحاسب يعتمد الأول).
 * The rows are staff_requests of kind 'safemove': status pending = في الطريق, approved = اتسلمت, used = اتقيدت.
 */
import type { Db } from "@/data/hooks";
import { useLive } from "@/data/hooks";
import type { CashMoveKind, Shift, StaffRequest } from "@/data/types";
import type { Units } from "@/lib/money";
import { nowIso } from "@/lib/time";
import { deviceOf, type DeviceData } from "@/modules/cc/devices/model";

export type SafeDir = "toSafe" | "fromSafe";
export const SAFE_LABEL: Record<SafeDir, string> = { toSafe: "ترحيل نقود للخزينة", fromSafe: "استلام نقود من الخزينة" };
/** the drawer move a safe move writes on an open shift (its reason starts with the label) */
export const SAFE_MOVE_KIND: Record<SafeDir, CashMoveKind> = { toSafe: "out", fromSafe: "in" };
export const isSafeReason = (reason: string, dir?: SafeDir) => (dir ? [dir] : (["toSafe", "fromSafe"] as SafeDir[])).some((d) => reason.startsWith(SAFE_LABEL[d]));

export interface SafeMoveData {
  dir: SafeDir;
  /** serial receipt number (وصل رقم) */
  no: number;
  amount: Units;
  deviceId: string;
  deviceName: string;
  deviceCode: string | null;
  shiftId: string | null;
  source: "shift" | "dayclose";
  /** إقفال اليوم: the work day it belongs to */
  day?: string | null;
  /** إقفال اليوم: what the last closed shift counted, and what stays in the box */
  counted?: Units | null;
  kept?: Units | null;
  note: string;
  by: string | null;
  byName: string;
  approvedBy: string | null;
  approvedByName: string;
  at: string;
  /** auto = posts by itself; manual = an accountant approves first */
  post: "auto" | "manual";
  postApprovedBy?: string | null;
  postApprovedByName?: string;
  receivedBy?: string | null;
  receivedByName?: string;
  receivedAt?: string | null;
  /** what the safe keeper counted on receipt (a gap is booked as فروق خزينة) */
  receivedAmount?: Units | null;
  entryId?: string | null;
  postProblem?: string | null;
}
export const safeMoveOf = (r: StaffRequest): SafeMoveData => r.data as unknown as SafeMoveData;

/** a cashier device's box settings (اعدادات جهاز الكاشير) */
export interface BoxSettings {
  /** حساب صندوق الكاشير في الشجرة */
  boxAccountId?: string | null;
  /** المبلغ اللي يفضل في الصندوق عند إقفال اليوم */
  keepInBox?: Units | null;
  /** حد التنبيه والحد الأقصى للكاش في الصندوق */
  cashAlert?: Units | null;
  cashMax?: Units | null;
  /** مدير الكاشير يرحّل للحسابات مباشرة، أو الترحيل يدوي من المحاسبين */
  postMode?: "direct" | "manual";
  /** الخزينة تأكد الاستلام بالرقم السري */
  safeConfirm?: boolean;
}
export type DeviceWithBox = DeviceData & BoxSettings;
export const boxOf = (r: StaffRequest | null | undefined): DeviceWithBox | null => (r ? (deviceOf(r) as DeviceWithBox) : null);

export function useSafeMoves(where: { branchId?: string | null; since?: string } = {}) {
  return useLive("staffRequests", { where: { kind: "safemove", ...(where.branchId ? { branchId: where.branchId } : {}) }, ...(where.since ? { gte: { createdAt: where.since } } : {}), orderBy: [{ field: "createdAt", dir: "desc" }], limit: 300 }).data.filter((r) => r.kind === "safemove" && r.status !== "cancelled");
}

/** the next receipt number (رقم مسلسل لكل وصل ترحيل) */
export async function nextSafeNo(db: Db): Promise<number> {
  const rows = await db.list("staffRequests", { where: { kind: "safemove" }, orderBy: [{ field: "createdAt", dir: "desc" }], limit: 50 });
  return rows.reduce((m, r) => Math.max(m, Number(safeMoveOf(r).no) || 0), 0) + 1;
}

/**
 * Records a safe move. On an open shift it writes the drawer move too (expected cash and the Z see it).
 * Returns the row (its data carries the receipt number).
 */
export async function recordSafeMove(
  db: Db,
  x: { dir: SafeDir; amount: Units; device: StaffRequest; branchId: string | null; shift: Shift | null; source: "shift" | "dayclose"; day?: string | null; counted?: Units | null; kept?: Units | null; note: string; by: { id: string | null; name: string }; approver: { id: string | null; name: string } },
): Promise<StaffRequest> {
  if (!(x.amount > 0)) throw new Error("اكتب المبلغ");
  const d = boxOf(x.device)!;
  const no = await nextSafeNo(db);
  const data: SafeMoveData = {
    dir: x.dir, no, amount: x.amount, deviceId: x.device.id, deviceName: d.name, deviceCode: d.code ?? null, shiftId: x.shift?.id ?? null, source: x.source, day: x.day ?? null,
    counted: x.counted ?? null, kept: x.kept ?? null, note: x.note.trim(), by: x.by.id, byName: x.by.name, approvedBy: x.approver.id, approvedByName: x.approver.name, at: nowIso(),
    post: d.postMode === "manual" ? "manual" : "auto",
  };
  const row = await db.insert("staffRequests", {
    kind: "safemove", memberId: x.approver.id, checkId: null, branchId: x.branchId, status: d.safeConfirm ? "pending" : "approved", amount: x.amount,
    data: data as unknown as Record<string, unknown>, createdBy: db.actorId,
  });
  if (x.shift && x.shift.status === "open") {
    const { cashMove } = await import("./sale");
    await cashMove(db, x.shift, SAFE_MOVE_KIND[x.dir], x.amount, `${SAFE_LABEL[x.dir]} وصل ${no}${x.note.trim() ? ` · ${x.note.trim()}` : ""}`, x.approver.id);
  }
  await db.audit(`safe.${x.dir}`, "staffRequests", row.id, { no, amount: x.amount, device: d.name }, x.approver.id);
  return row;
}

/** the safe keeper confirms what arrived (ب) */
export const receiveSafeMove = (db: Db, r: StaffRequest, who: { id: string; name: string }, amount: Units) =>
  db.update("staffRequests", r.id, { status: "approved", data: { ...r.data, receivedBy: who.id, receivedByName: who.name, receivedAt: nowIso(), receivedAmount: amount } });

/** an accountant approves a manual move for the books */
export const approveSafePost = (db: Db, r: StaffRequest, who: { id: string; name: string }) => db.update("staffRequests", r.id, { data: { ...r.data, postApprovedBy: who.id, postApprovedByName: who.name } });

/** waiting for the books: received, and either auto or approved by an accountant */
export const readyToPost = (r: StaffRequest) => r.kind === "safemove" && r.status === "approved" && !safeMoveOf(r).entryId && (safeMoveOf(r).post === "auto" || !!safeMoveOf(r).postApprovedBy);

export const safeStatusLabel = (r: StaffRequest) => {
  const d = safeMoveOf(r);
  if (r.status === "pending") return "في الطريق للخزينة";
  if (d.entryId || r.status === "used") return "اتقيد في الحسابات";
  if (d.post === "manual" && !d.postApprovedBy) return "مستني اعتماد المحاسب";
  return "مستني الترحيل للحسابات";
};

/** the cash in the box now on an open shift: float + cash in − cash out (the Z's expected cash) */
export const boxWarn = (cash: number, d: BoxSettings | null) => {
  if (!d) return null;
  if (d.cashMax && cash >= d.cashMax) return "max" as const;
  if (d.cashAlert && cash >= d.cashAlert) return "alert" as const;
  return null;
};

/**
 * تنبيه الكاش على شاشة الكاشير (Saqr 2026-12-08): تقدير خفيف للكاش في الصندوق (الفكة + كاش الإيصالات − كاش المرتجع + الإيداع − الصرف)
 * مقارنة بحد التنبيه والحد الأقصى في اعدادات الجهاز. Light: own receipts only, no driver fees (errs high).
 */
export function useBoxCashWarn(shift: Shift | null, device: string | null) {
  const devices = useLive("staffRequests", { where: { kind: "device" } }).data;
  const row = devices.find((r) => r.status === "active" && boxOf(r)?.deviceKind === "main" && String(boxOf(r)?.code ?? "").toUpperCase() === String(device ?? "").toUpperCase()) ?? null;
  const box = boxOf(row);
  const on = !!shift && !!(box?.cashAlert || box?.cashMax);
  const receipts = useLive("receipts", { where: { shiftId: shift?.id ?? "-" } }, { enabled: on }).data;
  const moves = useLive("cashMovements", { where: { shiftId: shift?.id ?? "-" } }, { enabled: on }).data;
  if (!on || !shift) return null;
  let cash = shift.openingFloat as number;
  for (const r of receipts) for (const p of r.payments) if (p.method === "cash") cash += r.kind === "SC" ? p.amount : -p.amount;
  for (const m of moves) cash += m.kind === "in" ? m.amount : m.kind === "out" ? -m.amount : 0;
  return boxWarn(cash, box);
}
