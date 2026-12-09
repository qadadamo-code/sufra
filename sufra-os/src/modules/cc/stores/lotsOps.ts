/**
 * What the lots, bins, receiving and stocktake-schedule tabs write. The stock quantity itself still enters with the
 * purchase invoice and leaves with the movements (Moves, supply requests); the batches are the lot/expiry layer on top:
 * a received batch is created by the quality check, and a FEFO pick takes from the batches in expiry order.
 */
import type { Db } from "@/data/hooks";
import type { CcDoc } from "@/data/ccDocTypes";
import type { StockBatch } from "@/data/inventoryTypes";
import { nowIso } from "@/lib/time";
import { binProblem, fefoPick, qcCheck, type BinData, type CountPlanData, type QcData, type QcLine } from "./lots";

export class StoresError extends Error {}
const next = (docs: CcDoc[], kind: CcDoc["kind"]) => String(Math.max(0, ...docs.filter((d) => d.kind === kind).map((d) => Number(d.code) || 0)) + 1);

export async function saveBin(db: Db, row: CcDoc | null, f: { code: string; name: string; branchId: string | null; data: BinData }): Promise<CcDoc> {
  const bins = await db.list("ccDocs", { where: { kind: "bin" } });
  const problem = binProblem(f.code, f.data.locationId, bins, row?.id);
  if (problem) throw new StoresError(problem);
  const fields = { code: f.code.trim().toUpperCase(), name: f.name.trim(), branchId: f.branchId, data: f.data as unknown as Record<string, unknown> };
  return row ? db.update("ccDocs", row.id, fields) : db.insert("ccDocs", { kind: "bin", ...fields, memberId: null, status: "active", date: null, amount: 0, createdBy: db.actorId ?? null });
}
export const removeBin = (db: Db, id: string) => db.remove("ccDocs", id);

export async function savePlan(db: Db, row: CcDoc | null, f: { name: string; branchId: string | null; data: CountPlanData; active: boolean }): Promise<CcDoc> {
  if (!f.name.trim()) throw new StoresError("اكتب اسم الجدول");
  if (f.data.scope === "category" && !f.data.category) throw new StoresError("اختر فئة الخام");
  const fields = { name: f.name.trim(), branchId: f.branchId, status: f.active ? "active" : "off", data: f.data as unknown as Record<string, unknown> };
  if (row) return db.update("ccDocs", row.id, fields);
  const docs = await db.list("ccDocs", { where: { kind: "count-plan" } });
  return db.insert("ccDocs", { kind: "count-plan", code: next(docs, "count-plan"), ...fields, memberId: null, date: nowIso().slice(0, 10), amount: 0, createdBy: db.actorId ?? null });
}

/** استلام بفحص: every line is checked again here; the accepted ones become batches with their lot and expiry */
export async function saveQcReceipt(db: Db, f: Omit<QcData, "batchIds" | "lines"> & { lines: Omit<QcLine, "accepted" | "reasons">[]; branchId: string; date: string; overrides?: Record<number, boolean> }, by: { id: string | null; name: string }): Promise<CcDoc> {
  if (!f.locationId) throw new StoresError("اختر المخزن");
  if (!f.lines.length) throw new StoresError("أضف بند واحد على الأقل");
  const today = f.date;
  const lines: QcLine[] = f.lines.map((l, i) => {
    const reasons = qcCheck(l, today);
    // a manager may accept a line the rules refused (or refuse an accepted one); the reasons stay on the record
    const accepted = f.overrides?.[i] ?? reasons.length === 0;
    return { ...l, lot: l.lot.trim() || `QC-${today.replace(/-/g, "")}-${i + 1}`, accepted, reasons };
  });
  const batchIds: string[] = [];
  for (const l of lines.filter((x) => x.accepted)) {
    const b = await db.insert("stockBatches", { branchId: f.branchId, locationId: f.locationId, itemId: l.itemId, lot: l.lot, receivedAt: nowIso(), expiresOn: l.expiresOn, qty: l.qty, remaining: l.qty, poId: null });
    batchIds.push(b.id);
  }
  const docs = await db.list("ccDocs", { where: { kind: "qc-receipt" } });
  const data: QcData = { supplierId: f.supplierId, supplierName: f.supplierName, locationId: f.locationId, vehicleTemp: f.vehicleTemp, lines, inspectorName: by.name, photos: f.photos, note: f.note.trim(), batchIds, requestId: f.requestId ?? null };
  const rejected = lines.filter((l) => !l.accepted).length;
  const doc = await db.insert("ccDocs", { kind: "qc-receipt", code: next(docs, "qc-receipt"), name: f.supplierName || "استلام", branchId: f.branchId, memberId: by.id, status: rejected ? (rejected === lines.length ? "rejected" : "partial") : "done", date: today, amount: 0, data: data as unknown as Record<string, unknown>, createdBy: by.id });
  await db.audit("stores.qc", "ccDocs", doc.id, { accepted: lines.length - rejected, rejected });
  return doc;
}

/** سحب بالأقدم صلاحية: takes the quantity from the batches in FEFO order and keeps the pick list */
export async function issueFefo(db: Db, f: { itemId: string; locationId: string; qty: number; purpose: string; today: string; allowExpired?: boolean }, by: { id: string | null; name: string }): Promise<{ doc: CcDoc; short: number }> {
  if (!(f.qty > 0)) throw new StoresError("اكتب الكمية");
  const batches = (await db.list("stockBatches", { where: { itemId: f.itemId, locationId: f.locationId } })) as StockBatch[];
  const r = fefoPick(batches, f.qty, f.today, { allowExpired: f.allowExpired });
  if (!r.picks.length) throw new StoresError(r.skippedExpired ? "كل الدفعات الموجودة منتهية الصلاحية" : "مفيش دفعات للصنف ده في المخزن");
  for (const p of r.picks) await db.update("stockBatches", p.batch.id, { remaining: Math.round((p.batch.remaining - p.qty) * 1000) / 1000 });
  const docs = await db.list("ccDocs", { where: { kind: "fefo-pick" } });
  const item = await db.get("stockItems", f.itemId);
  const doc = await db.insert("ccDocs", {
    kind: "fefo-pick", code: next(docs, "fefo-pick"), name: item?.name.ar ?? "", branchId: batches[0]?.branchId ?? null, memberId: by.id, status: "done", date: f.today, amount: 0, createdBy: by.id,
    data: { itemId: f.itemId, locationId: f.locationId, qty: f.qty, purpose: f.purpose.trim(), byName: by.name, short: r.short, picks: r.picks.map((p) => ({ batchId: p.batch.id, lot: p.batch.lot, expiresOn: p.batch.expiresOn, qty: p.qty })) },
  });
  return { doc, short: r.short };
}
