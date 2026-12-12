import { afterEach, describe, expect, it } from "vitest";
import { LocalAdapter } from "@/data/local/LocalAdapter";
import { APPEND_ONLY, diffDocs, fromDocs, rehome, toDocs } from "./docs";
import { buildSeed, DEMO_RESTAURANT } from "./seed";
import { makeWriter, seedRows } from "./sync";
import { growthStore } from "./store";
import { expireTxn } from "./points";

const NOW = "2026-12-12T12:00:00.000Z";
const open: LocalAdapter[] = [];
afterEach(() => {
  while (open.length) open.pop()!.close();
  growthStore._clear();
});
const wait = (ms = 20) => new Promise((r) => setTimeout(r, ms));

describe("lg_docs mapping", () => {
  it("round-trips the whole state", () => {
    const s = buildSeed(NOW);
    const back = fromDocs(toDocs(s).map((d) => ({ kind: d.kind, key: d.key, data: JSON.parse(JSON.stringify(d.data)) })), s.restaurantId);
    expect(back.members).toEqual([...s.members].sort((a, b) => a.id.localeCompare(b.id)));
    expect(back.txns.length).toBe(s.txns.length);
    expect(back.giftCards).toEqual(s.giftCards);
    expect(back.ads).toEqual(s.ads);
    expect(back.settings).toEqual(s.settings);
    expect(back.campaigns.map((c) => c.id).sort()).toEqual(s.campaigns.map((c) => c.id).sort());
  });
  it("one doc per record, unique keys", () => {
    const d = toDocs(buildSeed(NOW));
    expect(new Set(d.map((x) => `${x.kind}|${x.key}`)).size).toBe(d.length);
  });
  it("diff: inserts new, updates changed, removes gone; ledgers are append-only", () => {
    const a = buildSeed(NOW);
    const m0 = a.members[0];
    const b = { ...a, members: [{ ...m0, name: "اسم جديد" }, ...a.members.slice(2)], txns: [...a.txns, expireTxn(m0.id, a.restaurantId, "restaurant", 5, NOW)], audit: [] };
    const d = diffDocs(toDocs(a), toDocs(b));
    expect(d.inserts.map((x) => x.kind)).toEqual(["txn"]);
    expect(d.updates.map((x) => x.key)).toEqual([`member|${m0.id}`]);
    expect(d.removes).toEqual([`member|${a.members[1].id}`]);
    // dropping txns never deletes rows
    const c = diffDocs(toDocs(a), toDocs({ ...a, txns: [] }));
    expect(c.removes.filter((k) => k.startsWith("txn|"))).toEqual([]);
    expect(APPEND_ONLY.has("gift_ledger")).toBe(true);
  });
  it("rehome moves the demo onto a real restaurant id", () => {
    const s = rehome(buildSeed(NOW), DEMO_RESTAURANT, "rest-real");
    expect(JSON.stringify(s)).not.toContain(`"${DEMO_RESTAURANT}"`);
    expect(s.txns.every((t) => t.restaurantId !== DEMO_RESTAURANT)).toBe(true);
  });
  it("older settings get new keys from the defaults", () => {
    const docs = toDocs(buildSeed(NOW)).map((d) => (d.kind === "settings" ? { ...d, data: { points: { earnPoints: 7 } } } : d));
    const s = fromDocs(docs, "r");
    expect(s.settings.points.earnPoints).toBe(7);
    expect(s.settings.tiers.tiers.length).toBe(4);
  });
});

describe("store on the LocalAdapter", () => {
  it("seeds as rows, writes diffs and reads them back", async () => {
    const repo = new LocalAdapter({ name: `lg${Date.now()}`, memory: true, seed: false, sessionKey: "lg.session" });
    open.push(repo);
    await repo.ready();
    const rid = "rest-x";
    const { state, docs } = seedRows(rid, NOW);
    const ids = new Map<string, string>();
    const w = makeWriter(repo, rid, ids);
    await w.apply({ inserts: docs, updates: [], removes: [] });
    expect((await repo.list("lgDocs", { where: { restaurantId: rid } })).length).toBe(docs.length);

    growthStore.hydrate(state);
    growthStore.attach(w);
    growthStore.update((s) => ({ ...s, settings: { ...s.settings, points: { ...s.settings.points, earnPoints: 3 } } }), { actor: "t", action: "points.settings", detail: "earnPoints" });
    await wait();
    const rows = await repo.list("lgDocs", { where: { restaurantId: rid } });
    const back = fromDocs(rows, rid);
    expect(back.settings.points.earnPoints).toBe(3);
    expect(back.audit.at(-1)?.action).toBe("points.settings");
    expect(back.members.length).toBe(state.members.length);
  });
  it("without a writer, changes stay in memory", () => {
    growthStore.update((s) => ({ ...s, rewards: [] }));
    expect(growthStore.get().rewards).toEqual([]);
    expect(growthStore.pending()).toBe(0);
  });
});
