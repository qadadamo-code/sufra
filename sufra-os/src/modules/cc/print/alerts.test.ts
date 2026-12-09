import { describe, expect, it } from "vitest";
import type { OrderItem } from "@/data/types";
import { EDIT_REASON, needsVoidSlip, sendAlert, voidAlert } from "./alerts";

const line = (id: string, p: Partial<OrderItem>): OrderItem => ({ id, orderId: "o", itemId: "m", name: { ar: id, en: id }, qty: 1, unitPrice: 100, modifiers: [], notes: "", status: "sent", firedAt: null, voidReason: null, voidedBy: null, updatedAt: "2026-12-04T12:00:00.000Z", ...p }) as OrderItem;
const T0 = "2026-12-04T12:00:00.000Z";
const T1 = "2026-12-04T12:10:00.000Z";

describe("kitchen alert slips", () => {
  it("a first ticket has no alert", () => {
    const a = line("a", { firedAt: T1 });
    expect(sendAlert([a], [a], T1, () => true)).toBeNull();
  });
  it("lines sent to an order already in the kitchen are an addition", () => {
    const a = line("a", { firedAt: T0 });
    const b = line("b", { firedAt: T1 });
    expect(sendAlert([a, b], [b], T1, () => true)).toEqual({ kind: "add", sentAt: T0 });
  });
  it("a line voided for an edit just before is an edit with the old line", () => {
    const a = line("a", { firedAt: T0, status: "void", voidReason: EDIT_REASON, updatedAt: T1 });
    const b = line("b", { firedAt: T1, notes: "استوا كويس" });
    const r = sendAlert([a, b], [b], T1, () => true);
    expect(r?.kind).toBe("edit");
    expect(r?.removed?.[0].name).toBe("a");
  });
  it("an edit on another printer is only an addition here", () => {
    const a = line("a", { firedAt: T0, status: "void", voidReason: EDIT_REASON, updatedAt: T1 });
    const b = line("b", { firedAt: T1 });
    expect(sendAlert([a, b], [b], T1, (i) => i.id !== "a")?.kind).toBe("add");
  });
  it("void slips: one line, or the whole order when nothing is left", () => {
    const a = line("a", { firedAt: T0, status: "void", voidReason: "الزبون غيّر رأيه" });
    const b = line("b", { firedAt: T0 });
    expect(voidAlert([a, b], [a], false, "مدير")).toMatchObject({ kind: "void", reason: "الزبون غيّر رأيه", approvedBy: "مدير", sentAt: T0 });
    expect(voidAlert([a, { ...b, status: "void" }], [a, b], false, null).kind).toBe("voidAll");
  });
  it("only sent lines that are not part of an edit get a void slip", () => {
    expect(needsVoidSlip(line("a", { status: "void", firedAt: T0 }))).toBe(true);
    expect(needsVoidSlip(line("a", { status: "void", firedAt: null }))).toBe(false);
    expect(needsVoidSlip(line("a", { status: "void", firedAt: T0, voidReason: EDIT_REASON }))).toBe(false);
  });
});
