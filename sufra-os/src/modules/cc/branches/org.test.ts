import { describe, expect, it } from "vitest";
import type { Branch, DiningTable, Zone } from "@/data/types";
import type { BranchProfile } from "@/data/branchTypes";
import { major } from "@/lib/money";
import { buildOrgTree, canTransition, capacitySummary, branchCodeFor, cloneProfile, defaultProfile, hoursFor, inRamadan, isOpenAt, isRamadanDay, nextBranchCode, openMinutes, priceBreakdown, ramadanRange, receiptLines, tableSeats, validateProfile } from "./org";
import { DEFAULT_SETTINGS, mergeSettings, settingsCount } from "./settings";
import { addDays, haversineKm, localParts, roadKm } from "./geo";

const S = DEFAULT_SETTINGS;
const br = (id: string): Branch => ({ id, restaurantId: "r", createdAt: "", updatedAt: "", name: { ar: id, en: id }, slug: id, address: { ar: "شارع", en: "St" }, phone: "0227350000", isDefault: false, etaBranchCode: "0", openingHours: null });
const prof = (p: Partial<BranchProfile> = {}): BranchProfile => ({ ...defaultProfile(br("b1"), S), city: "القاهرة", geo: { lat: 30.06, lng: 31.22 }, phone: "0227350000", ...p });
/** an instant at a Cairo wall-clock time (Cairo is UTC+2 in winter) */
const cairo = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+02:00`);

describe("geo", () => {
  it("measures Cairo → Alexandria ≈ 180 km", () => {
    const km = haversineKm({ lat: 30.0444, lng: 31.2357 }, { lat: 31.2001, lng: 29.9187 });
    expect(km).toBeGreaterThan(170);
    expect(km).toBeLessThan(190);
    expect(roadKm({ lat: 30, lng: 31 }, { lat: 30, lng: 31 })).toBe(0);
  });
  it("reads Cairo local time", () => {
    const p = localParts(cairo("2026-12-11", "23:30"));
    expect(p).toEqual({ day: "2026-12-11", weekday: 5, minutes: 23 * 60 + 30 });
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
});

describe("org tree", () => {
  it("groups branches by brand with halls and seats", () => {
    const zones = [{ id: "z1", branchId: "b1", sort: 1, closed: false }, { id: "z2", branchId: "b1", sort: 2, closed: true }] as Zone[];
    const tables = [{ id: "t1", zoneId: "z1", branchId: "b1", active: true, seatsOverride: 4, w: 80, h: 80 }, { id: "t2", zoneId: "z1", branchId: "b1", active: true, seatsOverride: null, w: 120, h: 80 }] as DiningTable[];
    const tree = buildOrgTree([{ id: "brA", name: { ar: "أ", en: "A" }, color: "#000", logo: null, cuisine: "", active: true }], [br("b1"), br("b2")], [prof({ brandId: "brA" })], zones, tables);
    expect(tree.brands[0].branches.map((b) => b.branch.id)).toEqual(["b1"]);
    expect(tree.brands[1].brand).toBeNull();
    expect(tree.brands[0].branches[0].halls).toHaveLength(1);
    expect(tree.seats).toBe(4 + 4);
    expect(tableSeats({ seatsOverride: null, w: 60, h: 60 })).toBe(2);
    expect(capacitySummary(zones, tables, "b1")).toEqual({ halls: 1, tables: 2, seats: 8 });
  });
});

describe("profile", () => {
  it("validates address, geo, phone, tax ids, VAT and receipt lines", () => {
    expect(validateProfile(prof(), S)).toEqual([]);
    const bad = validateProfile(prof({ status: "active", geo: null, phone: "123", taxRegNo: "", vatBp: 5000, receiptHeader: ["1", "2", "3", "4", "5", "6", "7"] }), S).map((e) => e.field);
    expect(bad).toEqual(expect.arrayContaining(["geo", "phone", "taxRegNo", "vatBp", "receiptHeader"]));
    expect(validateProfile(prof({ status: "active", taxRegNo: "12345" }), S).map((e) => e.field)).toContain("taxRegNo");
    expect(validateProfile(prof({ specialDays: [{ date: "2027-01-07", label: "", closed: true, intervals: [] }, { date: "2027-01-07", label: "", closed: true, intervals: [] }] }), S).map((e) => e.field)).toContain("specialDays");
    expect(validateProfile(prof({ geo: null }), mergeSettings({ org: { requireGeo: false } }))).toEqual([]);
  });
  it("clones setup but never identity", () => {
    const c = cloneProfile(prof({ taxRegNo: "512345678", phone: "0227350000", specialDays: [{ date: "2027-01-07", label: "x", closed: true, intervals: [] }] }), "b9");
    expect(c).toMatchObject({ branchId: "b9", status: "draft", taxRegNo: "", phone: "", geo: null, specialDays: [] });
    expect(c.hours[1]).toEqual(prof().hours[1]);
  });
  it("numbers branches filling gaps", () => {
    expect(nextBranchCode(["BR-01", "BR-03"])).toBe("BR-02");
    expect(nextBranchCode([], "ALX")).toBe("ALX-01");
    // the prefix from the settings names new branches; the store number is kept when it is free
    expect(branchCodeFor({ code: 4 }, ["BR-01"], "br")).toBe("BR-04");
    expect(branchCodeFor({ code: 1 }, ["ALX-01"], "ALX")).toBe("ALX-02");
    expect(branchCodeFor({}, ["BR-01", "ALX-01"], "ALX")).toBe("ALX-02");
    expect(defaultProfile({ ...br("b7"), code: 7 }, mergeSettings({ org: { ...S.org, branchCodePrefix: "CAI" } }), []).code).toBe("CAI-07");
    expect(cloneProfile(defaultProfile({ ...br("b7"), code: 7 }, S), "b8").code).toBeUndefined();
  });
  it("lifecycle: owner opens/closes, manager pauses, closed is final", () => {
    expect(canTransition("draft", "active", "owner")).toBe(true);
    expect(canTransition("draft", "active", "manager")).toBe(false);
    expect(canTransition("active", "paused", "manager")).toBe(true);
    expect(canTransition("active", "closed", "manager")).toBe(false);
    expect(canTransition("closed", "active", "owner")).toBe(false);
  });
});

describe("hours", () => {
  const p = prof({
    hours: { 0: [{ open: "12:00", close: "01:00" }], 1: [{ open: "12:00", close: "16:00" }, { open: "18:00", close: "23:00" }], 2: [], 3: [], 4: [], 5: [{ open: "12:00", close: "02:00" }], 6: [{ open: "12:00", close: "01:00" }] },
    specialDays: [{ date: "2027-01-07", label: "عيد", closed: true, intervals: [] }],
    ramadan: { enabled: true, from: "2027-02-08", to: "2027-03-09", intervals: [{ open: "17:30", close: "03:00" }] },
  });
  it("special day > Ramadan > weekday", () => {
    expect(hoursFor(p, "2027-01-07")).toMatchObject({ source: "special", intervals: [] });
    expect(hoursFor(p, "2027-02-10").source).toBe("ramadan");
    expect(hoursFor(p, "2026-12-14").intervals).toHaveLength(2);
  });
  it("open past midnight belongs to the day it opened", () => {
    // Friday 2026-12-11 opens 12:00–02:00; Saturday 01:30 is still Friday's window
    expect(isOpenAt(p, cairo("2026-12-12", "01:30"))).toMatchObject({ open: true, closesAt: "02:00" });
    expect(isOpenAt(p, cairo("2026-12-12", "02:30")).open).toBe(false);
  });
  it("split shifts and the next opening", () => {
    // Monday 2026-12-14: 12–16, 18–23
    expect(isOpenAt(p, cairo("2026-12-14", "17:00"))).toMatchObject({ open: false, opensAt: { day: "2026-12-14", time: "18:00" } });
    // Tuesday is closed: next opening is Friday 12:00
    expect(isOpenAt(p, cairo("2026-12-15", "13:00")).opensAt).toEqual({ day: "2026-12-18", time: "12:00" });
    expect(isOpenAt(p, cairo("2027-02-10", "20:00"))).toMatchObject({ open: true, source: "ramadan" });
    expect(openMinutes([{ open: "12:00", close: "01:00" }])).toBe(13 * 60);
  });
});

describe("Ramadan by the Hijri calendar (ramadanAuto)", () => {
  const p = prof({ hours: { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] }, ramadan: { enabled: true, from: "", to: "", intervals: [{ open: "19:00", close: "03:00" }] } });
  it("knows Ramadan 1447 and 1448 (Umm al-Qura)", () => {
    expect(isRamadanDay("2026-02-18")).toBe(true);
    expect(isRamadanDay("2026-02-17")).toBe(false);
    expect(ramadanRange("2026-12-12")).toEqual({ from: "2027-02-08", to: "2027-03-08" });
    expect(ramadanRange("2026-03-01")?.from).toBe("2026-02-18");
  });
  it("switches the hours only when auto is on and no range is typed", () => {
    expect(hoursFor(p, "2027-02-10").source).toBe("weekly");
    expect(hoursFor(p, "2027-02-10", true)).toMatchObject({ source: "ramadan", intervals: [{ open: "19:00", close: "03:00" }] });
    expect(hoursFor(p, "2027-03-15", true).source).toBe("weekly");
    expect(isOpenAt(p, cairo("2027-02-10", "20:00"), "Africa/Cairo", true)).toMatchObject({ open: true, source: "ramadan" });
    // a typed range wins over the calendar
    const typed = prof({ ...p, ramadan: { ...p.ramadan, from: "2027-02-20", to: "2027-02-25" } });
    expect(hoursFor(typed, "2027-02-10", true).source).toBe("weekly");
    expect(inRamadan(typed.ramadan, "2027-02-21", true)).toBe(true);
    // switched off on the branch: never Ramadan
    expect(inRamadan({ ...p.ramadan, enabled: false }, "2027-02-10", true)).toBe(false);
  });
  it("new branches get Ramadan hours on when the setting is on", () => {
    expect(defaultProfile({ id: "b9", address: "", phone: "", etaBranchCode: "" } as never, DEFAULT_SETTINGS).ramadan.enabled).toBe(DEFAULT_SETTINGS.org.ramadanAuto);
  });
});

describe("receipt and money", () => {
  it("builds header with legal lines and inherits the org footer", () => {
    const r = receiptLines({ header: ["www.sufra.demo"], footer: ["واي فاي: sufra"] }, null, prof({ taxRegNo: "512345678", receiptFooter: ["شكراً"] }), "فرع الزمالك");
    expect(r.header).toContain("رقم التسجيل الضريبي: 512345678");
    expect(r.footer).toEqual(["شكراً", "واي فاي: sufra"]);
    expect(receiptLines({ header: [], footer: ["org"] }, null, prof(), "x").footer).toEqual(["org"]);
    expect(receiptLines({ header: [], footer: ["org"] }, null, prof({ receiptFooter: ["mine"] }), "x", false).footer).toEqual(["mine"]);
  });
  it("exclusive VAT adds 12% service then 14% VAT on both", () => {
    const b = priceBreakdown(major(100), prof(), "dineIn");
    expect(b).toEqual({ net: major(100), service: major(12), vat: major("15.68"), total: major("127.68") });
    expect(priceBreakdown(major(100), prof(), "takeaway").total).toBe(major(114));
  });
  it("inclusive VAT backs the tax out of the menu price", () => {
    const b = priceBreakdown(major(114), prof({ vatMode: "inclusive", serviceBp: { dineIn: 0, takeaway: 0, delivery: 0 } }), "dineIn");
    expect(b.net).toBe(major(100));
    expect(b.total).toBe(major(114));
  });
});

describe("settings", () => {
  it("every headline has ≥ 10 settings and partial saves merge", () => {
    for (const n of Object.values(settingsCount())) expect(n).toBeGreaterThanOrEqual(10);
    const m = mergeSettings({ hall: { turnTargetMin: 60, stateAlertMin: { dirty: 3 } }, bogus: { x: 1 } });
    expect(m.hall.turnTargetMin).toBe(60);
    expect(m.hall.stateAlertMin.dirty).toBe(3);
    expect(m.hall.stateAlertMin.bill).toBe(8);
    expect(mergeSettings(null)).toEqual(DEFAULT_SETTINGS);
  });
});
