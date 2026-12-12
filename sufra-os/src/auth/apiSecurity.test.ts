/** api/_lib/security.ts: constant-time compare, SSRF address checks, body caps; and the menu-link SSRF guard in ai-core. */
import { describe, expect, it } from "vitest";
import { assertPublicHost, isPrivateAddress, readBodyCapped, readJsonLimited, safeEqual } from "../../../api/_lib/security";
import { contentOf, type AiDeps } from "../../../api/_lib/ai-core";
import { RateLimiter } from "../../../api/_lib/wa-ratelimit";

describe("safeEqual", () => {
  it("compares in constant time and refuses empty / missing values", () => {
    expect(safeEqual("cron-secret-1", "cron-secret-1")).toBe(true);
    expect(safeEqual("cron-secret-1", "cron-secret-2")).toBe(false);
    expect(safeEqual("cron-secret", "cron-secret-1")).toBe(false);
    expect(safeEqual("", "")).toBe(false);
    expect(safeEqual(null, "x")).toBe(false);
    expect(safeEqual("مفتاح", "مفتاح")).toBe(true);
  });
});

describe("isPrivateAddress (SSRF)", () => {
  it.each([
    "127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1",
    "::1", "::", "fe80::1", "fd00::1", "fc12::5", "::ffff:127.0.0.1", "::ffff:169.254.169.254", "64:ff9b::a9fe:a9fe", "2002:0a00:0001::", "2001:db8::1",
    "not-an-ip",
  ])("refuses %s", (ip) => expect(isPrivateAddress(ip)).toBe(true));
  it.each(["1.1.1.1", "8.8.8.8", "172.32.0.1", "2606:4700:4700::1111", "2a00:1450:4001::200e"])("allows %s", (ip) => expect(isPrivateAddress(ip)).toBe(false));

  it("refuses a public-looking name that resolves inside (DNS)", async () => {
    await expect(assertPublicHost("menu.example.com", async () => [{ address: "93.184.215.14" }])).resolves.toBeUndefined();
    await expect(assertPublicHost("evil.example.com", async () => [{ address: "93.184.215.14" }, { address: "10.0.0.5" }])).rejects.toThrow("private_address");
    await expect(assertPublicHost("metadata.example.com", async () => [{ address: "169.254.169.254" }])).rejects.toThrow("private_address");
    await expect(assertPublicHost("gone.example.com", async () => { throw new Error("ENOTFOUND"); })).rejects.toThrow("dns_failed");
  });
});

describe("body caps", () => {
  it("stops reading once the cap is passed, whatever Content-Length says", async () => {
    const big = new Response("x".repeat(5000));
    expect(await readBodyCapped(big.body, 1000)).toBeNull();
    const small = new Response("hello");
    expect(new TextDecoder().decode((await readBodyCapped(small.body, 1000))!)).toBe("hello");
    const req = (body: string) => new Request("https://x.test/api", { method: "POST", body });
    expect(await readJsonLimited(req(JSON.stringify({ a: 1 })), 100)).toEqual({ a: 1 });
    expect(await readJsonLimited(req(JSON.stringify({ a: "y".repeat(200) })), 100)).toBeNull();
    expect(await readJsonLimited(req("[1,2]"), 100)).toBeNull();
    expect(await readJsonLimited(req("not json"), 100)).toBeNull();
  });
});

describe("menu reader link (ai-core) — SSRF through DNS", () => {
  const deps = (address: string): AiDeps & { fetched: string[] } => {
    const fetched: string[] = [];
    return {
      env: {},
      limiter: new RateLimiter(10, 1),
      log: () => undefined,
      lookup: async () => [{ address }],
      fetched,
      fetch: (async (u: string | URL) => {
        fetched.push(String(u));
        return new Response("<html><body>Menu: Koshary 45</body></html>", { status: 200, headers: { "content-type": "text/html" } });
      }) as typeof fetch,
    };
  };
  it("never fetches a page whose name points at a private address", async () => {
    const d = deps("127.0.0.1");
    await expect(contentOf({ url: "https://internal.example.com/menu" }, d)).rejects.toMatchObject({ key: "bad_url" });
    expect(d.fetched).toHaveLength(0);
  });
  it("reads a public page", async () => {
    const d = deps("93.184.215.14");
    const out = await contentOf({ url: "https://menu.example.com/menu" }, d);
    expect(JSON.stringify(out)).toContain("Koshary 45");
  });
});
