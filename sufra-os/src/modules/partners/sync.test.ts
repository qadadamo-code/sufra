/**
 * Partners & Trust on the shared data layer: rows ⇄ state, the diff, the first-run seed into a LocalAdapter,
 * write-through of every action, the partner (RPC) writer, agreed settlements, and portal sign-in helpers.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LocalAdapter } from "@/data/local/LocalAdapter";
import { DEMO_RESTAURANT_ID } from "@/data/seedIds";
import type { PartnerDocRow, PartnersState } from "@/data/partnerTypes";
import type { Repo } from "@/data/repo";
import { major } from "@/lib/money";
import { attachWriter, commit, getState, replaceState, setClock } from "./store";
import { seedPartners } from "./seed";
import * as svc from "./service";
import { APPEND_ONLY, diffRows, fromRows, isUuid, NIL_ORG, orgOfPartner, partyDiff, toRows } from "./rows";
import { connectPartners, disconnectPartners, rpcWriter } from "./connect";
import { counterparty, portalAuthMode, toE164 } from "./portalAuth";

const T = "2026-12-12T10:00:00.000Z";
let n = 0;
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const byId = <X extends { id: string }>(xs: X[]) => [...xs].sort((a, b) => a.id.localeCompare(b.id));
const open: LocalAdapter[] = [];

beforeEach(() => {
  setClock(() => T);
  disconnectPartners();
  replaceState(seedPartners(T), false);
});
afterEach(() => {
  disconnectPartners();
  attachWriter(null);
  while (open.length) open.pop()!.close();
});

describe("rows ⇄ state", () => {
  it("every entity becomes one row with a uuid id, and reads back to the same state", () => {
    const s = getState();
    const rows = toRows(s);
    const count = s.applications.length + s.partners.length + s.txns.length + s.escrows.length + s.disputes.length + s.ledger.length + s.ratings.length + s.flags.length + s.audit.length + 2;
    expect(rows).toHaveLength(count);
    expect(rows.every((r) => isUuid(r.id) && isUuid(r.orgId))).toBe(true);
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
    const back = fromRows(rows.map((r) => ({ ...r, createdAt: T, updatedAt: T })));
    for (const k of ["applications", "partners", "txns", "escrows", "disputes", "ledger", "ratings", "flags"] as const) expect(byId(back[k] as { id: string }[])).toEqual(byId(s[k] as { id: string }[]));
    expect(back.policy).toEqual(s.policy);
    expect(back.seq).toBe(s.seq);
  });

  it("org ids: a restaurant partner is its restaurant (members see it), shared rows list both sides", () => {
    const s = getState();
    const rest = s.partners.find((p) => p.kind === "restaurant" && p.ref.refId === DEMO_RESTAURANT_ID)!;
    expect(orgOfPartner(rest)).toBe(DEMO_RESTAURANT_ID);
    const rows = toRows(s);
    expect(rows.find((r) => r.id === rest.id)!.orgId).toBe(DEMO_RESTAURANT_ID);
    const d = s.disputes[0];
    const dr = rows.find((r) => r.id === d.id)!;
    expect((dr.data.parties as string[]).length).toBe(2);
    expect(dr.orgId).toBe((dr.data.parties as string[])[0]);
    // platform-only rows belong to nobody
    for (const r of rows.filter((x) => ["flag", "audit", "policy", "meta"].includes(x.kind))) expect(r.orgId).toBe(NIL_ORG);
  });

  it("diff: nothing changed → nothing written; an action → only the touched rows; audit is never removed", () => {
    const a = getState();
    expect(diffRows(a, a)).toEqual({ inserts: [], updates: [], removes: [] });
    const p = a.partners.find((x) => x.warnings.some((w) => !w.acknowledgedAt))!;
    svc.ackWarning(p.id, p.warnings.find((w) => !w.acknowledgedAt)!.id);
    const d = diffRows(a, getState());
    expect(d.updates.map((r) => r.id)).toEqual([p.id]);
    expect(d.inserts.map((r) => r.kind)).toEqual(["audit"]);
    expect(d.removes).toEqual([]);
    const capped: PartnersState = { ...getState(), audit: [] };
    expect(diffRows(getState(), capped).removes.filter((r) => APPEND_ONLY.has(r.kind))).toEqual([]);
  });

  it("the partner writer never sends escrow, ledger, flags, policy or applications", () => {
    const a = getState();
    const dsp = a.disputes.find((x) => x.status === "responded" && x.timeline.some((t) => t.action === "offer"));
    if (dsp) svc.acceptOffer(dsp.id, dsp.openedBy);
    const d = partyDiff(diffRows(a, getState()));
    for (const r of [...d.inserts, ...d.updates]) expect(["partner", "txn", "dispute", "rating", "meta", "audit"]).toContain(r.kind);
  });
});

describe("connectPartners on the LocalAdapter (IndexedDB in the browser, memory here)", () => {
  const make = async () => {
    const a = new LocalAdapter({ name: `partners-t${++n}`, memory: true, seed: false, sessionKey: `partners-t${n}.s` });
    open.push(a);
    await a.ready();
    return a;
  };

  it("first run writes the demo as rows; actions are written through; a fresh store reads them back", async () => {
    const repo = await make();
    await connectPartners(repo as unknown as Repo);
    const rows = (await repo.list("partnerDocs")) as PartnerDocRow[];
    expect(rows.length).toBe(toRows(seedPartners(T)).length);

    const p = getState().partners.find((x) => x.status === "active" && x.kind !== "restaurant")!;
    svc.warn(p.id, { ar: "تأخير", en: "Late" }, "admin");
    await wait();
    const stored = ((await repo.list("partnerDocs")) as PartnerDocRow[]).find((r) => r.id === p.id)!;
    expect((stored.data as { warnings: unknown[] }).warnings.length).toBe(p.warnings.length + 1);

    // another tab / a reload: a new store state is built from the rows only
    disconnectPartners();
    replaceState(seedPartners(T), false);
    await connectPartners(repo as unknown as Repo);
    expect(getState().partners.find((x) => x.id === p.id)!.warnings.length).toBe(p.warnings.length + 1);
    expect(getState().audit.some((x) => x.action === "warning.issued" || x.entityId === p.id)).toBe(true);
  });

  it("the cloud first run by a platform admin writes the policy only — never demo partners", async () => {
    const repo = await make();
    const cloud = Object.create(repo, { kind: { value: "supabase" } }) as Repo;
    await connectPartners(cloud, { role: "admin", canSeed: true });
    const rows = (await repo.list("partnerDocs")) as PartnerDocRow[];
    expect(rows.map((r) => r.kind).sort()).toEqual(["meta", "policy"]);
    expect(getState().partners).toEqual([]);
  });

  it("a cloud party that may not seed sees an empty state, not the demo", async () => {
    const repo = await make();
    const cloud = Object.create(repo, { kind: { value: "supabase" } }) as Repo;
    await connectPartners(cloud, { role: "party" });
    expect(getState().partners).toEqual([]);
    expect(await repo.list("partnerDocs")).toEqual([]);
  });
});

describe("the partner writer (cloud): one RPC, snake_case, re-checked by the database", () => {
  it("sends inserts then updates of party kinds only", async () => {
    const calls: { fn: string; args: Record<string, unknown> }[] = [];
    const w = rpcWriter({ rpc: (fn, args) => { calls.push({ fn, args }); return Promise.resolve({ data: null, error: null }); } });
    const a = getState();
    const p = a.partners.find((x) => x.warnings.some((y) => !y.acknowledgedAt))!;
    svc.ackWarning(p.id, p.warnings.find((y) => !y.acknowledgedAt)!.id);
    commit((s) => ({ ...s, flags: [] })); // a platform-only change must not be sent
    await w.apply(diffRows(a, getState()));
    expect(calls).toHaveLength(1);
    expect(calls[0].fn).toBe("partner_portal_commit");
    const rows = calls[0].args.p_rows as { op: string; kind: string; org_id: string }[];
    expect(rows.map((r) => r.kind).sort()).toEqual(["audit", "partner"]);
    expect(rows[0].op).toBe("insert");
    expect(rows.every((r) => typeof r.org_id === "string")).toBe(true);
  });

  it("a refused write surfaces as an error", async () => {
    const w = rpcWriter({ rpc: () => Promise.resolve({ data: null, error: { message: "not allowed: tier" } }) });
    const a = getState();
    svc.ackWarning(a.partners.find((x) => x.warnings.some((y) => !y.acknowledgedAt))!.id, a.partners.flatMap((x) => x.warnings).find((y) => !y.acknowledgedAt)!.id);
    await expect(w.apply(diffRows(a, getState()))).rejects.toThrow("not allowed: tier");
  });
});

describe("settlements agreed in the portal", () => {
  it("the daily run moves the money for a resolved dispute exactly once", () => {
    const s = getState();
    const t = s.txns.find((x) => ["delivered", "received"].includes(x.status) && !s.disputes.some((y) => y.txnId === x.id) && ["held", "release_scheduled"].includes(s.escrows.find((e) => e.id === x.escrowId)?.state ?? ""))!;
    expect(t).toBeTruthy();
    const d = svc.openDispute({ txnId: t.id, openedBy: t.buyer, against: t.seller, reason: "short_qty", claimed: Math.min(major(100), getState().txns.find((x) => x.id === t.id)!.amount), description: "الكمية ناقصة كرتونة" }, "buyer");
    svc.respondDispute(d.id, t.seller, "نعوّض", major(60));
    // the portal (cloud) only writes the dispute row: simulate that by resolving without the money step
    commit((x) => ({ ...x, disputes: x.disputes.map((y) => (y.id === d.id ? { ...y, status: "resolved" as const, settlement: major(60) } : y)) }));
    expect(getState().txns.find((x) => x.id === t.id)!.status).toBe("disputed");
    svc.runDaily();
    expect(getState().txns.find((x) => x.id === t.id)!.status).toBe("closed");
    const lines = getState().ledger.filter((l) => l.ref.startsWith(`dispute:${d.id}`)).length;
    expect(lines).toBeGreaterThan(0);
    svc.runDaily();
    expect(getState().ledger.filter((l) => l.ref.startsWith(`dispute:${d.id}`)).length).toBe(lines);
  });
});

describe("portal sign-in", () => {
  it("normalises Egyptian mobiles to E.164 and rejects others", () => {
    expect(toE164("01001234510")).toBe("+201001234510");
    expect(toE164("+20 100 123 4510")).toBe("+201001234510");
    expect(toE164("00201221234567")).toBe("+201221234567");
    expect(toE164("0131234567")).toBeNull();
    expect(toE164("0966551234567")).toBeNull();
  });

  it("demo code only without the cloud; the cloud needs SMS_PROVIDER_KEY", async () => {
    const local = { kind: "local" } as unknown as Repo;
    const cloud = { kind: "supabase", client: {} } as unknown as Repo;
    expect(await portalAuthMode(local)).toEqual({ kind: "demo" });
    expect(await portalAuthMode(cloud, async () => ({ configured: true, bucket: "partner-docs", phoneOtp: false }))).toEqual({ kind: "setup", need: "SMS_PROVIDER_KEY" });
    expect(await portalAuthMode(cloud, async () => ({ configured: true, bucket: "partner-docs", phoneOtp: true }))).toEqual({ kind: "otp" });
  });
});

describe("what partners record in the cloud, the platform's daily run turns into money moves", () => {
  const fresh = (refId: string) => {
    const s = getState();
    const buyer = s.partners.find((p) => p.kind === "restaurant" && p.status === "active")!;
    const seller = s.partners.find((p) => p.kind === "supplier" && p.status === "active" && p.tier !== "gold") ?? s.partners.find((p) => p.kind === "supplier" && p.status === "active")!;
    const t = svc.recordTransaction({ kind: "market_order", refId, buyer: buyer.ref, seller: seller.ref, amount: major(500), funded: true });
    svc.markDelivered(t.id, "carrier");
    return getState().txns.find((x) => x.id === t.id)!;
  };

  it("a receipt written without touching escrow schedules (or makes) the release", () => {
    const t = fresh("MO-SYNC-1");
    expect(t.escrowId).toBeTruthy();
    const receipt = { method: "otp" as const, at: T, by: "buyer", geo: null, photo: null, shortAmount: 0, auto: false };
    commit((x) => ({ ...x, txns: x.txns.map((y) => (y.id === t.id ? { ...y, status: "received" as const, receipt } : y)) }));
    expect(getState().escrows.find((e) => e.id === t.escrowId)!.state).toBe("held");
    svc.runDaily();
    expect(["release_scheduled", "released"]).toContain(getState().escrows.find((e) => e.id === t.escrowId)!.state);
  });

  it("a buyer's dispute written without the freeze gets the claim frozen before any release", () => {
    const t = fresh("MO-SYNC-2");
    svc.openDispute({ txnId: t.id, openedBy: t.buyer, against: t.seller, reason: "quality", claimed: major(120), description: "الجودة مش زي المتفق عليه" }, "buyer", { skipFreeze: true });
    expect(getState().escrows.find((e) => e.id === t.escrowId)!.state).toBe("held");
    svc.runDaily();
    const e = getState().escrows.find((x) => x.id === t.escrowId)!;
    expect(e.state).toBe("frozen");
    expect(e.frozen).toBe(major(120));
  });
});

describe("/join resume by code in the local demo: code + mobile + the demo SMS code", () => {
  it("resumes only when all three match", () => {
    replaceState(seedPartners(T), false);
    const a = svc.newApplication("driver");
    svc.saveApplication({ ...a, profile: { ...a.profile, phone: "01112223344" } });
    expect(svc.resumeWithPhone(a.resumeCode.toLowerCase(), "+20 111 222 3344", svc.DEMO_OTP)?.id).toBe(a.id);
    expect(svc.resumeWithPhone(a.resumeCode, "01112223344", "123456")).toBeNull(); // wrong SMS code
    expect(svc.resumeWithPhone(a.resumeCode, "01009998877", svc.DEMO_OTP)).toBeNull(); // another mobile
    expect(svc.resumeWithPhone("ZZZZ9999", "01112223344", svc.DEMO_OTP)).toBeNull(); // unknown code
    const b = svc.newApplication("supplier"); // no mobile on the draft yet → cannot be resumed elsewhere
    expect(svc.resumeWithPhone(b.resumeCode, "", svc.DEMO_OTP)).toBeNull();
    expect(getState().audit.some((x) => x.action === "application.resumed" && x.entityId === a.id)).toBe(true);
  });
  it("adoptApplication puts the server's draft into this device's state once", () => {
    replaceState(seedPartners(T), false);
    const a = svc.newApplication("driver");
    replaceState({ ...getState(), applications: getState().applications.filter((x) => x.id !== a.id) }, false);
    svc.adoptApplication(a);
    svc.adoptApplication(a);
    expect(getState().applications.filter((x) => x.id === a.id)).toHaveLength(1);
  });
});

describe("dispute counterparty: a name instead of an id", () => {
  const D = { id: "dddddddd-0000-4000-8000-0000000000c3", openedBy: { kind: "supplier" as const, refId: "sup-x" }, against: { kind: "driver" as const, refId: "drv-x" } };
  it("uses the partner row when this device can see it (demo / admin)", async () => {
    const s = seedPartners(T);
    const sup = s.partners.find((p) => p.kind === "supplier")!;
    const drv = s.partners.find((p) => p.kind === "driver")!;
    const c = await counterparty({ kind: "local" } as unknown as Repo, { ...D, openedBy: sup.ref, against: drv.ref }, drv.ref, s);
    expect(c).toEqual({ name: sup.name, kind: "supplier", tier: sup.tier });
  });
  it("in the cloud asks partner_dispute_counterparty once per dispute; errors fall back to null", async () => {
    let calls = 0;
    const repo = { kind: "supabase", client: { rpc: async (fn: string, args: Record<string, unknown>) => { calls++; expect(fn).toBe("partner_dispute_counterparty"); expect(args).toEqual({ p_dispute: D.id }); return { data: { name: "مزارع", kind: "supplier", tier: "gold" }, error: null }; } } } as unknown as Repo;
    const empty = { partners: [] };
    expect(await counterparty(repo, D, D.against, empty)).toEqual({ name: "مزارع", kind: "supplier", tier: "gold" });
    await counterparty(repo, D, D.against, empty);
    expect(calls).toBe(1);
    const bad = { kind: "supabase", client: { rpc: async () => ({ data: null, error: { message: "not a side of this dispute" } }) } } as unknown as Repo;
    expect(await counterparty(bad, { ...D, id: "dddddddd-0000-4000-8000-0000000000c9" }, D.against, empty)).toBeNull();
    expect(await counterparty({ kind: "local" } as unknown as Repo, D, D.against, empty)).toBeNull();
  });
});
