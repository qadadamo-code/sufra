import { describe, expect, it, vi } from "vitest";
import { AdRateLimiter, clientKey, missingAdEventEnv, parseAdEvent } from "./ads-event";
import { _events, fetchPublicSponsored, fromPublicRow, reportAdEvent, rowQuality, type PublicSponsoredRow } from "./sponsored-remote";
import { pickSponsored } from "./sponsored";

const known = new Set(["neema", "duck-house"]);
const body = (o: unknown) => JSON.stringify(o);

describe("parseAdEvent", () => {
  it("accepts impression/click for a known slug", () => {
    expect(parseAdEvent(body({ type: "click", adId: "ad-1", slug: "neema" }), known)).toEqual({ ok: true, event: { type: "click", adId: "ad-1", slug: "neema" } });
  });
  it("rejects bad json, bad type, bad ids, unknown slug, extra (personal) fields, big bodies", () => {
    expect(parseAdEvent("{", known)).toMatchObject({ ok: false, status: 400 });
    expect(parseAdEvent(body({ type: "view", adId: "a", slug: "neema" }), known)).toMatchObject({ ok: false, error: "bad_type" });
    expect(parseAdEvent(body({ type: "click", adId: "a b", slug: "neema" }), known)).toMatchObject({ ok: false, error: "bad_ad" });
    expect(parseAdEvent(body({ type: "click", adId: "a", slug: "../x" }), known)).toMatchObject({ ok: false, error: "bad_slug" });
    expect(parseAdEvent(body({ type: "click", adId: "a", slug: "nowhere" }), known)).toMatchObject({ ok: false, status: 404 });
    expect(parseAdEvent(body({ type: "click", adId: "a", slug: "neema", phone: "0100" }), known)).toMatchObject({ ok: false, error: "unexpected_field" });
    expect(parseAdEvent(body({ type: "click", adId: "a", slug: "neema", pad: "x".repeat(600) }), known)).toMatchObject({ ok: false, status: 413 });
    expect(parseAdEvent("[]", known)).toMatchObject({ ok: false, error: "bad_body" });
  });
});

describe("AdRateLimiter", () => {
  const ev = { type: "impression" as const, adId: "a", slug: "neema" };
  it("dedupes repeats per ad/type and limits per client per minute", () => {
    const l = new AdRateLimiter({ perClientPerMinute: 3, impressionDedupeMs: 60_000, clickDedupeMs: 10_000, maxKeys: 100 });
    expect(l.check("c1", ev, 0)).toBe("ok");
    expect(l.check("c1", ev, 1000)).toBe("duplicate");
    expect(l.check("c1", { ...ev, type: "click" }, 1000)).toBe("ok");
    expect(l.check("c1", { ...ev, adId: "b" }, 2000)).toBe("limited");
    expect(l.check("c2", ev, 2000)).toBe("ok"); // other client unaffected
    expect(l.check("c1", { ...ev, type: "click" }, 70_000)).toBe("ok"); // window passed
  });
  it("stays bounded", () => {
    const l = new AdRateLimiter({ perClientPerMinute: 10, impressionDedupeMs: 60_000, clickDedupeMs: 10_000, maxKeys: 50 });
    for (let i = 0; i < 500; i++) l.check(`c${i}`, ev, i);
    expect(l.size()).toBeLessThanOrEqual(52);
  });
});

describe("clientKey / env", () => {
  it("hashes the address (no raw IP) and rotates with the salt", async () => {
    const a = await clientKey("197.1.2.3", "s|2026-12-12");
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(a).not.toContain("197");
    expect(await clientKey("197.1.2.3", "s|2026-12-12")).toBe(a);
    expect(await clientKey("197.1.2.3", "s|2026-12-13")).not.toBe(a);
  });
  it("names the missing owner setup", () => {
    expect(missingAdEventEnv({})).toEqual(["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
    expect(missingAdEventEnv({ SUPABASE_URL: "x", SUPABASE_SERVICE_ROLE_KEY: "y" })).toEqual([]);
  });
});

const row: PublicSponsoredRow = {
  ad_id: "ad-9", slug: "neema", placement: "search_top", headline: { ar: "أكل بيتي" }, body: null, image_url: null, label: { ar: "مُموَّل", en: "Sponsored" }, rank: 1,
};

describe("lg_public_sponsored mapping", () => {
  it("maps public fields only and keeps the server order", () => {
    const a = fromPublicRow(row)!;
    expect(a).toMatchObject({ id: "ad-9", status: "live", targeting: { cities: [], areas: [], cuisines: [] }, headline: { ar: "أكل بيتي", en: "أكل بيتي" } });
    expect(Object.keys(row)).not.toEqual(expect.arrayContaining(["bid"]));
    const second = fromPublicRow({ ...row, ad_id: "ad-10", slug: "zooba", rank: 2 })!;
    const picked = pickSponsored([second, a], { placement: "search_top", city: "cairo", date: "2026-06-01" }, { known: new Set(["neema", "zooba"]) });
    expect(picked.map((x) => x.id)).toEqual(["ad-9", "ad-10"]);
    expect(fromPublicRow({ ...row, placement: "popup" })).toBeNull();
  });
  it("quality uses CTR once there is traffic", () => {
    expect(rowQuality(5, 100, 0)).toBe(1);
    expect(rowQuality(5, 1000, 0)).toBeCloseTo(0.6);
    expect(rowQuality(5, 1000, 25)).toBeCloseTo(1);
  });
  it("returns null (→ static list) when not configured or failing", async () => {
    expect(await fetchPublicSponsored({})).toBeNull();
    const failing = vi.fn(async () => new Response("no", { status: 500 })) as unknown as typeof fetch;
    expect(await fetchPublicSponsored({ url: "https://x.supabase.co", anonKey: "anon" }, failing)).toBeNull();
    const ok = vi.fn(async (_u: unknown, init?: RequestInit) => new Response(JSON.stringify(JSON.parse(String(init?.body)).p_placement === "search_top" && JSON.parse(String(init?.body)).p_city === "cairo" ? [row] : []), { status: 200 })) as unknown as typeof fetch;
    const live = await fetchPublicSponsored({ url: "https://x.supabase.co/", anonKey: "anon" }, ok, { city: "cairo" });
    expect(live?.map((a) => a.id)).toEqual(["ad-9"]);
    expect(ok).toHaveBeenCalledWith("https://x.supabase.co/rest/v1/rpc/lg_public_sponsored", expect.objectContaining({ method: "POST" }));
  });
});

describe("reportAdEvent", () => {
  it("sends only type/adId/slug, impressions once, and goes quiet after a failure", async () => {
    _events.enable();
    const sent: string[] = [];
    const send = (b: string) => (sent.push(b), true);
    reportAdEvent("impression", { id: "ad-1", slug: "neema" }, send);
    reportAdEvent("impression", { id: "ad-1", slug: "neema" }, send);
    reportAdEvent("click", { id: "ad-1", slug: "neema" }, send);
    expect(sent.map((s) => JSON.parse(s))).toEqual([{ type: "impression", adId: "ad-1", slug: "neema" }, { type: "click", adId: "ad-1", slug: "neema" }]);
    reportAdEvent("click", { id: "ad-1", slug: "neema" }, () => Promise.reject(new Error("offline")));
    await Promise.resolve();
    await Promise.resolve();
    reportAdEvent("click", { id: "ad-1", slug: "neema" }, send);
    expect(sent).toHaveLength(2);
  });
  it("is a no-op when the endpoint is not deployed", () => {
    _events.enable(false);
    const send = vi.fn(() => true);
    reportAdEvent("click", { id: "x", slug: "neema" }, send);
    expect(send).not.toHaveBeenCalled();
  });
});
