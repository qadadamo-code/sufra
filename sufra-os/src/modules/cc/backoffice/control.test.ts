import { describe, expect, it } from "vitest";
import type { Printer, PrintJob } from "@/data/backOfficeTypes";
import { auditDiff, backupStatus, canSetAt, chainFor, decide, diffMatrix, expireStale, filterAudit, IMPORT_SCHEMAS, matrixGuards, normAr, openRequest, ownerSetup, resolveSetting, searchSettings, togglePerm, validateImport, validateSetting } from "./control";
import { charsPerLine, columns, etaReceiptQr, matchRules, queueHealth, registryIssues, renderTemplate, reprint, retryDelaySec, routeOrder, shapeArabic, templateIssues, visualOrder, withFailover } from "./printing";
import { APPROVAL_RULES, AUDIT, BACKUPS, BATCHES, DEMO_TODAY, DRAWERS, ITEMS, PRINT_JOBS, PRINTERS, RECIPES, ROUTES, TEMPLATES } from "./seed";
import { SETTINGS, settingByKey, settingsOf } from "./settings";
import { cashAnomalies, expiryPush, foodCostDrift, smartAlerts, suggestPar, voidThenShort } from "./smart";
import { MATRIX } from "@/auth/permissions";

describe("settings catalogue", () => {
  it("≥ 10 settings per headline, unique keys, valid defaults", () => {
    for (const h of ["finance", "cash", "custody", "stores", "recipes", "printing", "control"] as const) expect(settingsOf(h).length).toBeGreaterThanOrEqual(10);
    expect(new Set(SETTINGS.map((s) => s.key)).size).toBe(SETTINGS.length);
    for (const s of SETTINGS) expect(validateSetting(s, s.default), s.key).toBeNull();
  });
  it("resolves the most specific scope", () => {
    const ctx = { orgId: "o", branchId: "b1", role: "cashier", userId: "u1", deviceId: "pos1" };
    expect(resolveSetting("cash.floatAmount", ctx, [])).toEqual({ value: 100000, from: "default" });
    const vals = [{ key: "cash.floatAmount", scope: "org" as const, scopeId: "o", value: 50000 }, { key: "cash.floatAmount", scope: "branch" as const, scopeId: "b1", value: 80000 }, { key: "cash.floatAmount", scope: "device" as const, scopeId: "pos2", value: 1 }];
    expect(resolveSetting("cash.floatAmount", ctx, vals)).toEqual({ value: 80000, from: "branch" });
    expect(resolveSetting("cash.floatAmount", { ...ctx, deviceId: "pos2" }, vals)).toEqual({ value: 1, from: "device" });
    expect(() => resolveSetting("nope", ctx, [])).toThrow();
  });
  it("scope rules and validation", () => {
    const dev = settingByKey("cash.floatAmount")!;
    expect(canSetAt(dev, "branch")).toBe(true);
    expect(canSetAt(settingByKey("fin.vatRate")!, "device")).toBe(false);
    expect(validateSetting(settingByKey("fin.vatRate")!, 40)).toBe("max");
    expect(validateSetting(settingByKey("cash.tolerance")!, 10.5)).toBe("piastres");
    expect(validateSetting(settingByKey("stk.valuation")!, "lifo")).toBe("option");
    expect(validateSetting(settingByKey("ctl.businessDayStart")!, "25:00")).toBe("time");
  });
  it("Arabic-aware search", () => {
    expect(normAr("الإقفالُ المبدئيّ")).toBe("الاقفال المبدئي");
    expect(normAr("قائمة الأسعار")).toBe("قائمه الاسعار");
    expect(searchSettings("اقفال").map((s) => s.key)).toContain("fin.autoSoftCloseDay");
    expect(searchSettings("blind").map((s) => s.key)).toEqual(expect.arrayContaining(["cash.blindCount", "stk.blindCounts"]));
    expect(searchSettings("طابعة").length).toBeGreaterThan(0);
    expect(searchSettings("").length).toBe(SETTINGS.length);
    expect(searchSettings("zzzz")).toEqual([]);
  });
});

describe("permission matrix editor", () => {
  const m = Object.fromEntries(Object.entries(MATRIX).map(([r, s]) => [r, [...s]]));
  it("the live matrix passes the guards", () => expect(matrixGuards(m)).toEqual([]));
  it("diff and guard a bad edit", () => {
    const bad = togglePerm(togglePerm(m, "cashier", "accounting.post"), "owner", "settings.edit");
    expect(diffMatrix(m, bad)).toEqual([{ role: "cashier", permission: "accounting.post", change: "grant" }, { role: "owner", permission: "settings.edit", change: "revoke" }]);
    expect(matrixGuards(bad)).toEqual(["owner-settings", "cashier-posting"]);
  });
});

describe("approvals engine", () => {
  it("picks the rule by amount and branch", () => {
    expect(chainFor("pay_out", 5_000, "br-zamalek", APPROVAL_RULES)).toBeNull();
    expect(chainFor("pay_out", 15_000, "br-maadi", APPROVAL_RULES)?.id).toBe("ap-10");
    expect(chainFor("pay_out", 50_000, "br-zamalek", APPROVAL_RULES)?.id).toBe("ap-1");
    expect(chainFor("pay_out", 250_000, "br-zamalek", APPROVAL_RULES)?.chain).toEqual(["manager", "owner"]);
  });
  it("walks a two-step chain", () => {
    let r = openRequest({ id: "r", action: "pay_out", amount: 250_000, branchId: "br-zamalek", requestedBy: "cashier1", at: "2026-12-12T10:00:00Z" }, APPROVAL_RULES)!;
    expect(r.steps.map((s) => s.role)).toEqual(["manager", "owner"]);
    expect(() => decide(r, { role: "manager", by: "cashier1", decision: "approved", at: "2026-12-12T10:01:00Z" }, APPROVAL_RULES)).toThrow(/own/);
    expect(() => decide(r, { role: "accountant", by: "x", decision: "approved", at: "2026-12-12T10:01:00Z" }, APPROVAL_RULES)).toThrow(/needs manager/);
    r = decide(r, { role: "manager", by: "m1", decision: "approved", at: "2026-12-12T10:01:00Z" }, APPROVAL_RULES);
    expect(r.state).toBe("pending");
    expect(() => decide(r, { role: "owner", by: "m1", decision: "approved", at: "2026-12-12T10:02:00Z" }, APPROVAL_RULES)).toThrow(/one person/);
    r = decide(r, { role: "owner", by: "o1", decision: "approved", at: "2026-12-12T10:02:00Z" }, APPROVAL_RULES);
    expect(r.state).toBe("approved");
    expect(() => decide(r, { role: "owner", by: "o1", decision: "approved", at: "t" }, APPROVAL_RULES)).toThrow();
  });
  it("rejects and expires", () => {
    const r = openRequest({ id: "r", action: "pay_out", amount: 30_000, branchId: "br-zamalek", requestedBy: "c", at: "2026-12-12T10:00:00Z" }, APPROVAL_RULES)!;
    expect(decide(r, { role: "manager", by: "m", decision: "rejected", at: "2026-12-12T10:01:00Z" }, APPROVAL_RULES).state).toBe("rejected");
    expect(decide(r, { role: "manager", by: "m", decision: "approved", at: "2026-12-12T10:30:00Z" }, APPROVAL_RULES).state).toBe("expired");
    expect(expireStale([r], "2026-12-12T11:00:00Z", APPROVAL_RULES)[0].state).toBe("expired");
    expect(openRequest({ id: "r", action: "pay_out", amount: 1, branchId: "br-zamalek", requestedBy: "c", at: "t" }, APPROVAL_RULES)).toBeNull();
  });
});

describe("audit, import, backups", () => {
  it("filters and diffs the audit log", () => {
    expect(filterAudit(AUDIT, { action: "print" }).map((a) => a.id)).toEqual(["au-1"]);
    expect(filterAudit(AUDIT, { from: DEMO_TODAY }).length).toBe(2);
    expect(filterAudit(AUDIT, { q: "الزبون" })[0].id).toBe("au-1");
    expect(auditDiff(AUDIT[1])).toEqual([{ field: "value", before: 500, after: 1000 }]);
  });
  it("validates import rows", () => {
    const r = validateImport([
      { "الكود": "R1", "الاسم": "أرز", "الوحدة": "g", "التكلفة": "1,250.50" },
      { "الكود": "R1", "الاسم": "مكرر", "الوحدة": "g" },
      { "الكود": "R2", "الوحدة": "kg" },
      { "الكود": "R3", "الاسم": "زيت", "الوحدة": "ml", "التكلفة": "abc" },
      { "الكود": "R4", "الاسم": "بيض", "الوحدة": "pc", "التكلفة": "٣٥" },
    ], IMPORT_SCHEMAS.items);
    expect(r.ok).toEqual([{ code: "R1", nameAr: "أرز", baseUnit: "g", cost: 125050 }, { code: "R4", nameAr: "بيض", baseUnit: "pc", cost: 3500 }]);
    expect(r.duplicates).toBe(1);
    expect(r.errors.map((e) => `${e.row}:${e.error}`)).toEqual(["3:duplicate", "4:required", "4:option", "5:number"]);
  });
  it("backup status", () => {
    expect(backupStatus(BACKUPS, `${DEMO_TODAY}T09:00:00Z`, 24)).toMatchObject({ state: "stale", failuresInRow: 1 });
    expect(backupStatus(BACKUPS.slice(0, 2), `${DEMO_TODAY}T01:00:00Z`, 24).state).toBe("ok");
    expect(backupStatus([], "2026-12-12T00:00:00Z", 24).state).toBe("never");
    expect(backupStatus([{ ...BACKUPS[2] }, { ...BACKUPS[2], id: "y", at: "2026-12-11T00:00:00Z" }], "2026-12-12T03:00:00Z", 24).state).toBe("failing");
    expect(ownerSetup(new Set(["ETA_CLIENT_ID"])).filter((x) => !x.ok).length).toBe(4);
  });
});

describe("printing", () => {
  it("routes by category and channel, most specific first", () => {
    expect(matchRules({ category: "grill" }, "dine_in", "br-zamalek", ROUTES).map((r) => r.station)).toEqual(["hot"]);
    expect(matchRules({ category: "grill" }, "delivery", "br-zamalek", ROUTES).map((r) => r.station).sort()).toEqual(["hot", "pack"]);
    expect(matchRules({ category: "anything" }, "dine_in", "br-maadi", ROUTES).map((r) => r.printerId)).toEqual(["pr-m-kit"]);
  });
  it("fails over to the next online printer, and stops on a dead chain", () => {
    expect(withFailover("pr-z-hot", PRINTERS)).toEqual({ printer: PRINTERS.find((p) => p.id === "pr-z-cold"), hops: ["pr-z-hot"] });
    const dead: Printer[] = PRINTERS.map((p) => (p.branchId === "br-zamalek" ? { ...p, online: false } : p));
    expect(withFailover("pr-z-hot", dead).printer).toBeNull();
    const loop: Printer[] = [{ ...PRINTERS[1], failoverId: "pr-z-cold" }, { ...PRINTERS[2], online: false, failoverId: "pr-z-hot" }];
    expect(withFailover("pr-z-hot", loop).printer).toBeNull();
  });
  it("splits an order into station tickets", () => {
    const t = routeOrder([{ id: "1", category: "grill", name: "كفتة", qty: 2 }, { id: "2", category: "salads", name: "سلطة", qty: 1 }, { id: "3", category: "drinks", name: "ليمون", qty: 3 }, { id: "4", category: "desserts", name: "أم علي", qty: 1 }], "dine_in", "br-zamalek", ROUTES, PRINTERS, "pr-z-cash");
    const hot = t.find((x) => x.station === "hot")!;
    expect(hot).toMatchObject({ printerId: "pr-z-cold", intendedPrinterId: "pr-z-hot", rerouted: true });
    expect(t.find((x) => x.station === "fallback")!.lines[0].id).toBe("4");
    expect(t).toHaveLength(4);
  });
  it("registry issues", () => {
    expect(registryIssues(PRINTERS, ROUTES)).toEqual([]); // a kitchen printer may fail over to the receipt printer
    expect(registryIssues([{ ...PRINTERS[5], failoverId: "pr-z-label" }, PRINTERS[4]], [{ id: "r", branchId: "b", station: "s", printerId: "nope", priority: 0 }])).toEqual(["cross-branch-failover:pr-m-cash", "kind-failover:pr-m-cash", "unknown-printer:r"]);
    expect(registryIssues([{ ...PRINTERS[0], failoverId: PRINTERS[0].id }], [])).toContain("self-failover:pr-z-cash");
  });
  it("queue monitor and back-off", () => {
    const h = queueHealth(PRINT_JOBS, `${DEMO_TODAY}T12:05:00Z`, { stuckSec: 30, maxAttempts: 5 });
    expect(h.stuck.map((j) => j.id)).toEqual(["pj-3"]);
    expect(h.retryNow.map((j) => j.id)).toEqual(["pj-2"]);
    expect(h.deadLetter.map((j) => j.id)).toEqual(["pj-5"]);
    expect(h.healthy).toBe(false);
    expect([retryDelaySec(1), retryDelaySec(2), retryDelaySec(10)]).toEqual([5, 10, 300]);
  });
  it("reprint is gated, limited and audited", () => {
    const job = PRINT_JOBS[0];
    expect(reprint(job, { role: "cashier", by: "c", reason: "x", at: "2026-12-12T13:00:00Z", allJobs: PRINT_JOBS })).toEqual({ error: "denied" });
    expect(reprint(job, { role: "manager", by: "m", at: "2026-12-12T13:00:00Z", allJobs: PRINT_JOBS })).toEqual({ error: "reason" });
    const ok = reprint(job, { role: "manager", by: "m", reason: "ورق اتقطع", at: "2026-12-12T13:00:00Z", allJobs: PRINT_JOBS });
    expect("job" in ok && ok.job.reprintOf).toBe("pj-1");
    expect("audit" in ok && ok.audit.action).toBe("print.reprint");
    const twice: PrintJob[] = [...PRINT_JOBS, { ...PRINT_JOBS[5], id: "pj-7" }];
    expect(reprint(job, { role: "manager", by: "m", reason: "x", at: "2026-12-12T13:00:00Z", allJobs: twice })).toEqual({ error: "limit" });
    expect(reprint(PRINT_JOBS[1], { role: "manager", by: "m", reason: "x", at: "t", allJobs: PRINT_JOBS })).toEqual({ error: "not_printed" });
  });
  it("Arabic shaping and visual order", () => {
    // كشري: ك initial, ش medial, ر final (joins back only), ي isolated (ر does not join forward)
    expect([...shapeArabic("كشري")].map((c) => c.charCodeAt(0).toString(16))).toEqual(["fedb", "feb8", "feae", "fef1"]);
    expect(shapeArabic("لا")).toBe("ﻻ");
    expect(shapeArabic("سلام")).toBe("ﺳﻼﻡ");
    expect(shapeArabic("مُحَمَّد")).toBe(shapeArabic("محمد"));
    expect(shapeArabic("Total 12")).toBe("Total 12");
    expect(visualOrder("كشري 2")).toBe("2 يرشك");
    expect(visualOrder("الإجمالي 125.50")).toBe("125.50 يلامجإلا");
  });
  it("templates render to the paper width", () => {
    expect(charsPerLine(58)).toBe(32);
    expect(columns("كشري كبير", "75.00", 20)).toEqual(["كشري كبير      75.00"]);
    expect(columns("x".repeat(30), "1", 10)).toHaveLength(4);
    const lines = renderTemplate(TEMPLATES[0], { fields: { branch: "فرع الزمالك", number: "1201", date: DEMO_TODAY }, items: [{ name: "كشري", qty: 2, amount: "150.00", note: "بدون بصل" }], totals: [{ label: "الإجمالي", value: "171.00", bold: true }], qr: { eta: "https://x" } });
    expect(lines[0]).toEqual({ kind: "logo" });
    expect(lines.filter((l) => l.kind === "text").every((l) => l.kind === "text" && [...l.text].length <= 48)).toBe(true);
    expect(lines.some((l) => l.kind === "qr")).toBe(true);
    expect(lines.at(-1)).toEqual({ kind: "cut" });
    expect(templateIssues(TEMPLATES[0], { etaOn: true })).toEqual([]);
    expect(templateIssues({ ...TEMPLATES[0], blocks: [{ t: "items" }] }, { etaOn: true })).toEqual(["no-totals", "no-eta-qr"]);
    expect(templateIssues(TEMPLATES[2], { etaOn: false })).toEqual([]);
    // the header block centres the restaurant (bold), branch, address and tax number; the footer fills {fields} per line
    const hf = renderTemplate({ id: "t", kind: "receipt", name: "t", width: 58, blocks: [{ t: "header" }, { t: "footer", text: "شكراً\n{branch}\n\n" }] }, { fields: { restaurant: "سفرة", branch: "الزمالك", taxId: "312456789" }, items: [], totals: [], qr: {} });
    const texts = hf.filter((l) => l.kind === "text") as { text: string; bold?: boolean }[];
    expect(texts.map((l) => l.text.trim())).toEqual(["سفرة", "الزمالك", "رقم التسجيل الضريبي 312456789", "شكراً", "الزمالك"]);
    expect(texts[0].bold).toBe(true);
    expect(texts.every((l) => [...l.text].length === 32)).toBe(true);
    expect(etaReceiptQr({ portal: "https://invoicing.eta.gov.eg/", uuid: "U", issuedAt: "2026-12-12T12:00:00Z", total: "171.00", rin: "123456789" })).toBe("https://invoicing.eta.gov.eg/receipts/search/U/share/2026-12-12T12:00:00Z#Total:171.00,IssuerRIN:123456789");
  });
});

describe("smart layer", () => {
  it("cash anomalies and the void-then-short fraud pattern find Youssef", () => {
    const a = cashAnomalies(DRAWERS, 2);
    expect(a.outliers.length).toBeGreaterThan(0);
    expect(a.repeat.map((r) => r.cashierId)).toEqual([]); // 4 of 10 sessions, not 3 of the last 5
    const f = voidThenShort(DRAWERS, { voids: 3, repeats: 2 });
    expect(f.map((x) => x.cashierId)).toEqual(["cashier-youssef"]);
    expect(f[0].short).toBeLessThan(0);
  });
  it("par from consumption", () => {
    expect(suggestPar([1, 2, 3], { leadDays: 2, coverDays: 3, serviceLevel: "95" })).toBeNull();
    const p = suggestPar([10, 10, 10, 10, 10, 10, 10], { leadDays: 2, coverDays: 3, serviceLevel: "95" })!;
    expect(p).toEqual({ par: 50, reorderPoint: 20, safety: 0, avg: 10 });
    const v = suggestPar([8, 12, 8, 12, 8, 12, 10], { leadDays: 4, coverDays: 3, serviceLevel: "98" })!;
    expect(v.par).toBeGreaterThan(70);
    expect(v.reorderPoint).toBeGreaterThan(40);
  });
  it("expiry push ranks dishes by the soonest expiry", () => {
    const e = expiryPush(BATCHES, ITEMS, RECIPES, DEMO_TODAY, 2);
    expect(e[0].soonest).toBe(0);
    expect(e[0].recipeId).toBe("rc-kofta"); // Maadi beef expires today
    expect(e.some((x) => x.recipeId === "rc-sub")).toBe(false);
    expect(e.every((x) => !RECIPES.find((r) => r.id === x.recipeId)!.sub)).toBe(true);
  });
  it("food cost drift and the alert cards", () => {
    const d = foodCostDrift([{ recipeId: "a", before: 3000, after: 3300, price: 11400 }, { recipeId: "b", before: 3000, after: 3050, price: 11400 }], 5, 0.14);
    expect(d.map((x) => x.recipeId)).toEqual(["a"]);
    expect(d[0].fcAfter).toBeCloseTo(33, 6);
    const cards = smartAlerts({ cash: cashAnomalies(DRAWERS, 2), fraud: voidThenShort(DRAWERS, { voids: 3, repeats: 2 }), drift: d, expiry: expiryPush(BATCHES, ITEMS, RECIPES, DEMO_TODAY, 2), par: [{ itemId: "x", name: "أرز", current: 10, suggested: 12 }] });
    expect(cards[0].severity).toBe("critical");
    expect(new Set(cards.map((c) => c.kind))).toEqual(new Set(["cash_variance", "fraud_pattern", "food_cost_drift", "expiry_push", "par_suggestion"]));
  });
});
