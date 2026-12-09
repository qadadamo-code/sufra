import { describe, expect, it } from "vitest";
import type { CcDoc } from "@/data/ccDocTypes";
import { loadDefaultChart } from "../finance/ops";
import { submitEntry } from "../finance/journalOps";
import { financeDb } from "../finance/testDb";
import { movement, rollup } from "../finance/tree";
import {
  custodyLedger, custodyProgress, DEFAULT_RULES, fundStatus, handProblem, issueNeedsApproval, issueProblem, leaverAlerts, memberStatements, MEMBER_CUSTODY_LINK, overdueCustody, piecesFree,
  replenishPlan, spendProblem, voucherNeedsApproval,
} from "./model";
import { addVoucher, approveClaim, handOver, issueCustody, markLost, openFund, postVoucher, rejectClaim, replenishFund, requestCustody, returnCash, saveAssetItem, saveRules, settleCustody, submitClaim, takeBack } from "./ops";

const boss = { id: null, name: "المدير", canApprove: true };
const clerk = { id: null, name: "الكاشير", canApprove: false };
const EGP = (n: number) => n * 100_000;

const doc = (p: Partial<CcDoc>): CcDoc => ({ id: Math.random().toString(36).slice(2), createdAt: "", updatedAt: "", restaurantId: "r", kind: "custody", code: "1", name: "x", branchId: null, memberId: "m1", status: "issued", date: "2026-11-01", amount: 0, data: { history: [] }, createdBy: null, ...p });

describe("custody rules (pure)", () => {
  it("issue: limits, overdue block and approval threshold", () => {
    const r = { ...DEFAULT_RULES, maxPerMember: EGP(5000), approveAbove: EGP(1000) };
    const v = { memberId: "m1", amount: EGP(2000), purpose: "شراء خضار", date: "2026-11-02" };
    expect(issueProblem(v, r, 0, 0)).toBe("");
    expect(issueProblem({ ...v, purpose: " " }, r, 0, 0)).toMatch(/الغرض/);
    expect(issueProblem(v, r, EGP(3500), 0)).toMatch(/أقصى عهدة/);
    expect(issueProblem(v, r, 0, 1)).toMatch(/متأخرة/);
    expect(issueProblem(v, { ...r, blockOverdue: false }, 0, 1)).toBe("");
    expect(issueNeedsApproval(EGP(2000), r, false)).toBe(true);
    expect(issueNeedsApproval(EGP(900), r, false)).toBe(false);
    expect(issueNeedsApproval(EGP(9000), r, true)).toBe(false);
    expect(issueNeedsApproval(1, { approveAbove: null }, false)).toBe(true);
    expect(voucherNeedsApproval(EGP(600), { pettyApproveAbove: EGP(500) }, false)).toBe(true);
  });

  it("spend: accounts, amounts, receipt photo above the limit, balance", () => {
    const r = { photoAbove: EGP(200) };
    expect(spendProblem([], [], r)).toMatch(/بند/);
    expect(spendProblem([{ accountId: "", amount: 10, memo: "" }], [], r)).toMatch(/حساب/);
    expect(spendProblem([{ accountId: "a", amount: EGP(300), memo: "" }], [], r)).toMatch(/صوّر/);
    expect(spendProblem([{ accountId: "a", amount: EGP(300), memo: "" }], ["data:x"], r)).toBe("");
    expect(spendProblem([{ accountId: "a", amount: EGP(150), memo: "" }], [], r)).toBe("");
    expect(spendProblem([{ accountId: "a", amount: EGP(150), memo: "" }], [], r, EGP(100))).toMatch(/أكبر من الرصيد/);
  });

  it("ledger balances, progress of a custody, statements and overdue", () => {
    const accounts = [{ id: "A1", linkType: MEMBER_CUSTODY_LINK, linkId: "m1" }, { id: "A2", linkType: MEMBER_CUSTODY_LINK, linkId: "m2" }, { id: "CASH", linkType: null, linkId: null }];
    const entries = [
      { status: "posted" as const, lines: [{ account: "A1", debit: EGP(1000), credit: 0 }, { account: "CASH", debit: 0, credit: EGP(1000) }] },
      { status: "posted" as const, lines: [{ account: "X", debit: EGP(300), credit: 0 }, { account: "A1", debit: 0, credit: EGP(300) }] },
      { status: "pending" as const, lines: [{ account: "A2", debit: EGP(50), credit: 0 }] },
    ];
    const ledger = custodyLedger(accounts, entries);
    expect(ledger.get("m1")).toBe(EGP(700));
    expect(ledger.get("m2")).toBeUndefined();
    const c = doc({ id: "c1", amount: EGP(1000), date: "2026-11-01" });
    const docs = [c, doc({ kind: "custody-claim", status: "posted", amount: EGP(300), data: { custodyId: "c1" } }), doc({ kind: "custody-claim", status: "pending", amount: EGP(100), data: { custodyId: "c1" } })];
    expect(custodyProgress(c, docs)).toEqual({ issued: EGP(1000), spent: EGP(300), pending: EGP(100), returned: 0, left: EGP(700) });
    expect(overdueCustody(docs, "2026-11-09", { settleDays: 7 }).map((d) => d.id)).toEqual(["c1"]);
    expect(overdueCustody(docs, "2026-11-08", { settleDays: 7 })).toEqual([]);
    const [s] = memberStatements(docs, ledger, "2026-11-10", { settleDays: 7 });
    expect(s).toMatchObject({ memberId: "m1", balance: EGP(700), pending: EGP(100), issued: EGP(1000), spent: EGP(300), open: 1, overdue: 1, oldestDays: 9 });
  });

  it("petty box: replenish plan and status", () => {
    const fund = doc({ id: "f1", kind: "petty-fund", status: "active", data: { accountId: "PC", ceiling: EGP(2000), minBalance: EGP(500), custodianName: "" } });
    const docs = [fund,
      doc({ id: "v1", kind: "petty-voucher", status: "posted", amount: EGP(300), data: { fundId: "f1" } }),
      doc({ id: "v2", kind: "petty-voucher", status: "posted", amount: EGP(200), data: { fundId: "f1", replenishId: "r1" } }),
      doc({ id: "v3", kind: "petty-voucher", status: "pending", amount: EGP(50), data: { fundId: "f1" } })];
    expect(replenishPlan("f1", docs)).toEqual({ amount: EGP(300), voucherIds: ["v1"] });
    const entries = [{ status: "posted" as const, lines: [{ account: "PC", debit: EGP(2000), credit: 0 }] }, { status: "posted" as const, lines: [{ account: "PC", debit: 0, credit: EGP(1600) }] }];
    expect(fundStatus(fund, docs, entries)).toMatchObject({ balance: EGP(400), unreplenished: EGP(300), pending: EGP(50), toCeiling: EGP(1600), low: true, usedPct: 80 });
  });

  it("assets: free pieces, confirmation rule, leavers", () => {
    const item = doc({ id: "i1", kind: "asset-item", status: "active", data: { qty: 5, value: EGP(400), category: "uniform" } });
    const docs = [item, doc({ kind: "asset-hand", status: "out", memberId: "m1", data: { itemId: "i1", qty: 2 } }), doc({ kind: "asset-hand", status: "lost", memberId: "m2", data: { itemId: "i1", qty: 1 } }), doc({ kind: "asset-hand", status: "returned", data: { itemId: "i1", qty: 1 } })];
    expect(piecesFree(item, docs)).toBe(2);
    const v = { itemId: "i1", memberId: "m3", qty: 1, signature: null, pinConfirmed: false };
    expect(handProblem(v, 2, { assetConfirm: "either" })).toMatch(/يوقّع أو/);
    expect(handProblem({ ...v, pinConfirmed: true }, 2, { assetConfirm: "signature" })).toMatch(/يوقّع/);
    expect(handProblem({ ...v, signature: "data:sig" }, 2, { assetConfirm: "signature" })).toBe("");
    expect(handProblem({ ...v, qty: 3, signature: "s" }, 2, { assetConfirm: "either" })).toMatch(/المتاح/);
    const alerts = leaverAlerts(docs, new Map([["m4", EGP(250)]]), [{ id: "m1", name: "سيد", active: false }, { id: "m4", name: "علي", active: true }, { id: "m5", name: "منى", active: false }], new Set(["m4"]), new Map([["i1", item]]));
    expect(alerts.map((a) => [a.name, a.reason, a.cash, a.assets, a.assetValue])).toEqual([["سيد", "inactive", 0, 2, EGP(800)], ["علي", "exit", EGP(250), 0, 0]]);
  });
});

describe("custody postings (books)", () => {
  async function setup() {
    const db = await financeDb();
    await loadDefaultChart(db);
    const acc = Object.fromEntries((await db.list("finAccounts")).map((a) => [a.code, a.id]));
    await submitEntry(db, null, { date: "2026-11-01", memo: "cap", branchId: null, lines: [{ account: acc["110101"], debit: EGP(50_000), credit: 0 }, { account: acc["3101"], debit: 0, credit: EGP(50_000) }] }, boss);
    const [m] = await db.list("memberships");
    const balance = async (code: string) => { const t = rollup(await db.list("finAccounts"), movement(await db.list("finEntries"))).get(code) ?? { debit: 0, credit: 0 }; return t.debit - t.credit; };
    const ledger = async () => custodyLedger(await db.list("finAccounts"), await db.list("finEntries"));
    return { db, acc, m, balance, ledger };
  }

  it("issue → claim with receipts → partial return → settle closes the custody; journal balances", async () => {
    const { db, acc, m, balance, ledger } = await setup();
    await saveRules(db, { approveAbove: EGP(1000), maxPerMember: EGP(10_000), photoAbove: EGP(200) });
    // under the limit by a clerk: given at once
    const small = await requestCustody(db, { memberId: m.id, amount: EGP(800), purpose: "خضار السوق", date: "2026-11-02", moneyId: acc["110101"] }, clerk);
    expect(small.status).toBe("issued");
    // above the limit: waits, a clerk may not issue it, the approver does
    const big = await requestCustody(db, { memberId: m.id, amount: EGP(3000), purpose: "صيانة التكييف", date: "2026-11-02", moneyId: acc["110101"] }, clerk);
    expect(big.status).toBe("requested");
    await expect(issueCustody(db, big.id, { moneyId: acc["110101"] }, clerk)).rejects.toThrow(/اعتماد/);
    await issueCustody(db, big.id, { moneyId: acc["110101"] }, boss);
    expect((await ledger()).get(m.id)).toBe(EGP(3800));
    expect(await balance("110101")).toBe(EGP(50_000 - 3800));

    // a claim without the photo of a big line is refused; with it, it waits for approval
    await expect(submitClaim(db, { memberId: m.id, custodyId: big.id, date: "2026-11-03", lines: [{ accountId: acc["6205"], amount: EGP(2500), memo: "فريون" }], photos: [] }, clerk)).rejects.toThrow(/صوّر/);
    const claim = await submitClaim(db, { memberId: m.id, custodyId: big.id, date: "2026-11-03", lines: [{ accountId: acc["6205"], amount: EGP(2500), memo: "فريون", vendor: "التكييف الحديث" }, { accountId: acc["6405"], amount: EGP(100), memo: "مواصلات" }], photos: ["data:image/jpeg;base64,AA"] }, clerk);
    expect(claim.status).toBe("pending");
    expect((await ledger()).get(m.id)).toBe(EGP(3800)); // nothing posted yet
    await expect(settleCustody(db, big.id, { moneyId: acc["110101"], date: "2026-11-04" }, boss)).rejects.toThrow(/مستنية اعتماد/);
    const posted = await approveClaim(db, claim.id, boss);
    expect(posted.status).toBe("posted");
    expect(await balance("6205")).toBe(EGP(2500));
    expect(await balance("6405")).toBe(EGP(100));
    const entry = (await db.list("finEntries")).find((e) => e.id === (posted.data as { entryId: string }).entryId)!;
    expect(entry.attachments).toHaveLength(1);
    expect(entry.lines.reduce((s, l) => s + l.debit - l.credit, 0)).toBe(0);

    // a second claim rejected leaves nothing behind
    const bad = await submitClaim(db, { memberId: m.id, custodyId: small.id, date: "2026-11-03", lines: [{ accountId: acc["6405"], amount: EGP(50), memo: "؟" }], photos: [] }, clerk);
    await expect(rejectClaim(db, bad.id, "", boss)).rejects.toThrow(/سبب/);
    expect((await rejectClaim(db, bad.id, "مش مصروف شغل", boss)).status).toBe("rejected");

    // settle the big one: 400 left comes back, custody closed
    const settled = await settleCustody(db, big.id, { moneyId: acc["110101"], date: "2026-11-04" }, boss);
    expect(settled.status).toBe("settled");
    expect((await ledger()).get(m.id)).toBe(EGP(800));
    // a return bigger than the balance is refused; returning the rest closes the small one too
    await expect(returnCash(db, { memberId: m.id, amount: EGP(900), moneyId: acc["110101"], date: "2026-11-05" }, boss)).rejects.toThrow(/رصيد/);
    await returnCash(db, { memberId: m.id, amount: EGP(800), moneyId: acc["110101"], date: "2026-11-05", custodyId: small.id }, boss);
    expect((await db.get("ccDocs", small.id))!.status).toBe("settled");
    expect((await ledger()).get(m.id)).toBe(0);
    expect(await balance("110101")).toBe(EGP(50_000 - 2600));
    // the custody account sits under سلف وعهد الموظفين and the trial balance stays even
    const custodyAcc = (await db.list("finAccounts")).find((a) => a.linkType === MEMBER_CUSTODY_LINK && a.linkId === m.id)!;
    expect(custodyAcc.parentCode).toBe("1108");
    const all = (await db.list("finEntries")).filter((e) => e.status === "posted").flatMap((e) => e.lines);
    expect(all.reduce((s, l) => s + l.debit - l.credit, 0)).toBe(0);
  });

  it("over the member limit and with an overdue custody, a new one is refused", async () => {
    const { db, acc, m } = await setup();
    await saveRules(db, { approveAbove: null, maxPerMember: EGP(1000), settleDays: 3 });
    await requestCustody(db, { memberId: m.id, amount: EGP(600), purpose: "أ", date: "2026-11-01", moneyId: acc["110101"] }, boss);
    await expect(requestCustody(db, { memberId: m.id, amount: EGP(600), purpose: "ب", date: "2026-11-02", moneyId: acc["110101"] }, boss)).rejects.toThrow(/أقصى/);
    await expect(requestCustody(db, { memberId: m.id, amount: EGP(100), purpose: "ج", date: "2026-11-10", moneyId: acc["110101"] }, boss)).rejects.toThrow(/متأخرة/);
  });

  it("petty box: fund, vouchers (approval above the limit), replenish back to the ceiling", async () => {
    const { db, acc, balance } = await setup();
    await saveRules(db, { pettyApproveAbove: EGP(500), photoAbove: null });
    const fund = await openFund(db, { name: "نثرية الزمالك", branchId: null, ceiling: EGP(2000), minBalance: EGP(300), custodianId: null, fromMoneyId: acc["110101"], date: "2026-11-02" }, boss);
    const fAcc = (fund.data as { accountId: string }).accountId;
    const code = (await db.list("finAccounts")).find((a) => a.id === fAcc)!.code;
    expect(await balance(code)).toBe(EGP(2000));
    const v1 = await addVoucher(db, { fundId: fund.id, date: "2026-11-03", lines: [{ accountId: acc["6206"], amount: EGP(150), memo: "منظفات" }], photos: [], payee: "محل البركة" }, clerk);
    expect(v1.status).toBe("posted");
    const v2 = await addVoucher(db, { fundId: fund.id, date: "2026-11-03", lines: [{ accountId: acc["6205"], amount: EGP(700), memo: "سباك" }], photos: [], payee: "عم حسن" }, clerk);
    expect(v2.status).toBe("pending");
    await expect(addVoucher(db, { fundId: fund.id, date: "2026-11-03", lines: [{ accountId: acc["6205"], amount: EGP(1200), memo: "" }], photos: [], payee: "" }, boss)).rejects.toThrow(/أكبر من الرصيد/);
    await postVoucher(db, v2.id, boss);
    expect(await balance(code)).toBe(EGP(1150));
    const rep = await replenishFund(db, fund.id, { moneyId: acc["110101"], date: "2026-11-05" }, boss);
    expect(rep.amount).toBe(EGP(850));
    expect(await balance(code)).toBe(EGP(2000));
    await expect(replenishFund(db, fund.id, { moneyId: acc["110101"], date: "2026-11-06" }, boss)).rejects.toThrow(/مفيش/);
    expect(await balance("6205")).toBe(EGP(700));
  });

  it("asset custody: hand over with a signature, take back, lose one and charge the member", async () => {
    const { db, acc, m, ledger } = await setup();
    await saveRules(db, { assetConfirm: "signature" });
    const item = await saveAssetItem(db, null, { name: "تابلت ويتر", branchId: null, data: { category: "device", serial: "TB-01", value: EGP(4000), qty: 2, photo: null, note: "" } });
    await expect(handOver(db, { itemId: item.id, memberId: m.id, qty: 1, condition: "new", photos: [], signature: null, pinConfirmed: true, dueBack: null, date: "2026-11-02", note: "" }, boss)).rejects.toThrow(/يوقّع/);
    const h1 = await handOver(db, { itemId: item.id, memberId: m.id, qty: 1, condition: "new", photos: [], signature: "data:image/png;base64,SIG", pinConfirmed: false, dueBack: "2026-12-01", date: "2026-11-02", note: "" }, boss);
    const h2 = await handOver(db, { itemId: item.id, memberId: m.id, qty: 1, condition: "good", photos: [], signature: "data:image/png;base64,SIG", pinConfirmed: false, dueBack: null, date: "2026-11-02", note: "" }, boss);
    await expect(handOver(db, { itemId: item.id, memberId: m.id, qty: 1, condition: "good", photos: [], signature: "s", pinConfirmed: false, dueBack: null, date: "2026-11-02", note: "" }, boss)).rejects.toThrow(/المتاح/);
    await expect(saveAssetItem(db, item, { name: "تابلت ويتر", branchId: null, data: { category: "device", serial: "", value: EGP(4000), qty: 1, photo: null, note: "" } })).rejects.toThrow(/مع الموظفين/);
    expect((await takeBack(db, h1.id, { condition: "good", photos: [], signature: null, date: "2026-11-20" }, boss)).status).toBe("returned");
    await expect(markLost(db, h2.id, { charge: EGP(1000), creditAccountId: acc["6405"], date: "2026-11-21", note: "" }, clerk)).rejects.toThrow(/صلاحية/);
    const lost = await markLost(db, h2.id, { charge: EGP(1000), creditAccountId: acc["6405"], date: "2026-11-21", note: "اتسرق" }, boss);
    expect(lost.status).toBe("lost");
    expect((await ledger()).get(m.id)).toBe(EGP(1000));
    const items = await db.list("ccDocs");
    expect(piecesFree(item, items)).toBe(1);
  });
});
