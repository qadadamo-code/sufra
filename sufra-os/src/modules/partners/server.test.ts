/** /api/partners (api/_lib/partners-docs.ts) and the browser side of the private document bucket (./docs.ts). */
import { describe, expect, it } from "vitest";
import { RateLimiter } from "../../../../api/_lib/wa-ratelimit";
import { handlePartners, validateApplication, validPath, type PartnersDeps } from "../../../../api/_lib/partners-docs";
import { fileProblem, MAX_DOC_BYTES } from "./docs";

const ORG = "11111111-2222-4333-8444-555555555555";
const FILE = "66666666-7777-4888-9999-aaaaaaaaaaaa";

type Call = { url: string; init?: RequestInit };
function deps(env: Record<string, string>, route: (url: string, init?: RequestInit) => Response): { d: PartnersDeps; calls: Call[] } {
  const calls: Call[] = [];
  const d: PartnersDeps = {
    env,
    limiter: new RateLimiter(100, 1),
    uuid: () => FILE,
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      return route(url, init);
    }) as typeof fetch,
  };
  return { d, calls };
}
const ENV = { SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "svc" };
const post = (body: unknown, auth?: string) => new Request("https://app/api/partners", { method: "POST", headers: { "content-type": "application/json", ...(auth ? { authorization: auth } : {}) }, body: JSON.stringify(body) });
const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { "content-type": "application/json" } });

describe("partners server: paths and validation", () => {
  it("signs only <uuid>/<slot>/<uuid>.<ext> paths", () => {
    expect(validPath(`${ORG}/criminal_record/${FILE}.pdf`)).toBe(true);
    expect(validPath(`${ORG}/../secrets/${FILE}.pdf`)).toBe(false);
    expect(validPath(`${ORG}/not_a_slot/${FILE}.pdf`)).toBe(false);
    expect(validPath(`${ORG}/photo/${FILE}.exe`)).toBe(false);
    expect(validPath(`other-bucket/${ORG}/photo/${FILE}.jpg`)).toBe(false);
  });
  it("rejects malformed applications and strips review fields from the public", () => {
    expect(validateApplication({ id: "x" })).toBeNull();
    const ok = validateApplication({ id: ORG, kind: "driver", resumeCode: "ABCD2345", status: "draft", decision: { outcome: "approved" }, partnerId: "p", assignee: "me", ticks: { a: 1 } });
    expect(ok).not.toBeNull();
    expect(ok!.decision).toBeNull();
    expect(ok!.partnerId).toBeNull();
    expect(ok!.assignee).toBeNull();
    expect(validateApplication({ id: ORG, kind: "driver", resumeCode: "ABCD2345", status: "active" })).toBeNull();
    expect(validateApplication({ id: ORG, kind: "pirate", resumeCode: "ABCD2345", status: "draft" })).toBeNull();
  });
});

describe("partners server: owner setup and access", () => {
  it("GET reports configuration without secrets; POST degrades with 'needs owner setup'", async () => {
    const { d } = deps({}, () => json({}));
    const g = await handlePartners(new Request("https://app/api/partners"), d);
    expect(await g.json()).toEqual({ configured: false, bucket: null, phoneOtp: false });
    const r = await handlePartners(post({ action: "sign-upload" }), d);
    expect(r.status).toBe(501);
    expect((await r.json()).error).toContain("needs owner setup: SUPABASE_SERVICE_ROLE_KEY");
  });

  it("anon without a matching resume code cannot get an upload URL", async () => {
    const { d } = deps(ENV, (url) => (url.includes("/rest/v1/partner_docs") ? json([{ resumeCode: "ZZZZ2345", status: "draft" }]) : json({})));
    const r = await handlePartners(post({ action: "sign-upload", orgId: ORG, slot: "photo", ext: "jpg", resumeCode: "ABCD2345" }), d);
    expect(r.status).toBe(403);
  });

  it("the applicant's resume code gets a short-lived signed upload in the private bucket", async () => {
    const { d, calls } = deps(ENV, (url) => {
      if (url.includes("/rest/v1/partner_docs")) return json([{ resumeCode: "ABCD2345", status: "draft" }]);
      if (url.includes("/storage/v1/object/upload/sign/partner-docs/")) return json({ url: "/object/upload/sign/partner-docs/x?token=t", token: "t" });
      return json({});
    });
    const r = await handlePartners(post({ action: "sign-upload", orgId: ORG, slot: "photo", ext: "jpg", resumeCode: "ABCD2345" }), d);
    expect(r.status).toBe(200);
    const b = await r.json();
    expect(b.path).toBe(`${ORG}/photo/${FILE}.jpg`);
    expect(calls.some((c) => c.url.includes("/upload/sign/partner-docs/") && String(c.init?.body).includes("600"))).toBe(true);
  });

  it("downloads need a signed-in platform admin or the owning partner — never anon — and are audited", async () => {
    const path = `${ORG}/criminal_record/${FILE}.pdf`;
    const anon = deps(ENV, () => json([]));
    expect((await handlePartners(post({ action: "sign-download", path }), anon.d)).status).toBe(403);

    const admin = deps(ENV, (url) => {
      if (url.endsWith("/auth/v1/user")) return json({ id: "u1" });
      if (url.includes("/rest/v1/platform_admins")) return json([{ user_id: "u1" }]);
      if (url.includes("/storage/v1/object/sign/partner-docs/")) return json({ signedURL: "/object/sign/partner-docs/p?token=t" });
      return json({});
    });
    const r = await handlePartners(post({ action: "sign-download", path }, "Bearer jwt"), admin.d);
    expect(r.status).toBe(200);
    expect((await r.json()).url).toContain("/storage/v1/object/sign/partner-docs/");
    expect(admin.calls.some((c) => c.url.endsWith("/rest/v1/partner_docs") && String(c.init?.body).includes("doc.viewed"))).toBe(true);
  });

  it("an existing application can only be updated with its own resume code", async () => {
    const { d } = deps(ENV, (url) => (url.includes("partner_docs?id=eq.") ? json([{ resumeCode: "OTHER234", status: "draft" }]) : json({})));
    const r = await handlePartners(post({ action: "apply", application: { id: ORG, kind: "supplier", resumeCode: "ABCD2345", status: "draft", code: "P-1", profile: {} } }), d);
    expect(r.status).toBe(403);
  });

  it("rate-limits a noisy client", async () => {
    const { d } = deps(ENV, () => json([]));
    d.limiter = new RateLimiter(1, 0);
    await handlePartners(post({ action: "x" }), d);
    expect((await handlePartners(post({ action: "x" }), d)).status).toBe(429);
  });
});

describe("partner documents: browser checks", () => {
  it("accepts images and PDFs up to the size limit only", () => {
    expect(fileProblem({ size: 1000, type: "application/pdf" })).toBeNull();
    expect(fileProblem({ size: 1000, type: "image/heic" })).toBe("type");
    expect(fileProblem({ size: MAX_DOC_BYTES + 1, type: "image/jpeg" })).toBe("size");
    expect(fileProblem({ size: 0, type: "image/png" })).toBe("empty");
  });
});

describe("partners server: dispute evidence (private bucket, sides only, typed, sized, audited)", () => {
  const DSP = "22222222-3333-4444-8555-666666666666";
  const SIDE = "33333333-4444-4555-8666-777777777777";
  const OTHER = "44444444-5555-4666-8777-888888888888";
  const route = (who: string, status = "open") => (url: string) => {
    if (url.endsWith("/auth/v1/user")) return json({ id: who });
    if (url.includes("/platform_admins")) return json([]);
    if (url.includes("/partner_users")) return json(url.includes(`user_id=eq.${SIDE}`) && url.includes(`org_id=eq.${ORG}`) ? [{ org_id: ORG }] : []);
    if (url.includes("/memberships")) return json([]);
    if (url.includes(`/partner_docs?id=eq.${DSP}`)) return json([{ org_id: ORG, status, parties: [ORG, "99999999-0000-4000-8000-000000000000"] }]);
    if (url.includes("/storage/v1/object/upload/sign/")) return json({ url: "/object/upload/sign/partner-docs/x?token=t", token: "t" });
    if (url.includes("/storage/v1/object/sign/")) return json({ signedURL: "/object/sign/partner-docs/x?token=t" });
    return json({});
  };
  const ev = (o: Record<string, unknown> = {}) => ({ action: "sign-evidence", disputeId: DSP, ext: "jpg", mime: "image/jpeg", size: 300_000, ...o });

  it("a side of the dispute gets a signed upload at <dispute>/evidence/<uuid>.<ext>, and it is audited", async () => {
    const { d, calls } = deps(ENV, route(SIDE));
    const r = await handlePartners(post(ev(), "Bearer side"), d);
    expect(r.status).toBe(200);
    expect((await r.json()).path).toBe(`${DSP}/evidence/${FILE}.jpg`);
    const audit = calls.find((c) => c.url.endsWith("/rest/v1/partner_docs") && c.init?.method === "POST");
    expect(JSON.parse(String(audit!.init!.body)).data.action).toBe("evidence.upload_signed");
  });

  it("refuses strangers, anon, closed disputes, wrong types and big files", async () => {
    expect((await handlePartners(post(ev(), "Bearer other"), deps(ENV, route(OTHER)).d)).status).toBe(403);
    expect((await handlePartners(post(ev()), deps(ENV, route(SIDE)).d)).status).toBe(403);
    expect((await handlePartners(post(ev(), "Bearer side"), deps(ENV, route(SIDE, "closed")).d)).status).toBe(409);
    expect((await handlePartners(post(ev({ ext: "exe", mime: "application/x-msdownload" }), "Bearer side"), deps(ENV, route(SIDE)).d)).status).toBe(415);
    expect((await handlePartners(post(ev({ ext: "pdf", mime: "image/jpeg" }), "Bearer side"), deps(ENV, route(SIDE)).d)).status).toBe(415);
    expect((await handlePartners(post(ev({ size: 9 * 1024 * 1024 }), "Bearer side"), deps(ENV, route(SIDE)).d)).status).toBe(413);
  });

  it("evidence is downloadable by the sides only (not by any partner org that happens to match the path)", async () => {
    const path = `${DSP}/evidence/${FILE}.jpg`;
    expect((await handlePartners(post({ action: "sign-download", path }, "Bearer side"), deps(ENV, route(SIDE)).d)).status).toBe(200);
    expect((await handlePartners(post({ action: "sign-download", path }, "Bearer other"), deps(ENV, route(OTHER)).d)).status).toBe(403);
  });

  it("GET says whether SMS sign-in is on, never the key", async () => {
    const g = await handlePartners(new Request("https://app/api/partners"), deps({ ...ENV, SMS_PROVIDER_KEY: "secret" }, () => json({})).d);
    const body = await g.json();
    expect(body).toEqual({ configured: true, bucket: "partner-docs", phoneOtp: true });
    expect(JSON.stringify(body)).not.toContain("secret");
  });
});

describe("partners server: /join resume by code (code + the applicant's confirmed phone)", () => {
  const SMS = { ...ENV, SMS_PROVIDER_KEY: "on" };
  const APP = { id: ORG, kind: "driver", code: "PA-000009", resumeCode: "ABCD2345", status: "draft", updatedAt: "2026-12-10T10:00:00.000Z", profile: { name: "عمرو", phone: "0111 222 3344" } };
  const NOW = Date.parse("2026-12-12T10:00:00.000Z");
  function server(o: { phone?: string | null; confirmed?: boolean; rows?: unknown[]; ttl?: number } = {}) {
    return deps(SMS, (url) => {
      if (url.endsWith("/auth/v1/user")) return o.phone === null ? json({}, 401) : json({ id: "u9", phone: o.phone ?? "201112223344", phone_confirmed_at: o.confirmed === false ? null : "2026-12-12T09:59:00Z" });
      if (url.includes("kind=eq.policy")) return json([{ ttl: o.ttl ?? 30 }]);
      if (url.includes("kind=eq.application")) return json(o.rows ?? [{ id: ORG, status: "draft", data: APP }]);
      if (url.includes("/rest/v1/partner_docs") ) return json({}, 201);
      return json({});
    });
  }
  const resume = (d: PartnersDeps, code = "ABCD2345", auth: string | null = "Bearer phone-session") => handlePartners(post({ action: "resume", code }, auth ?? undefined), d);
  const withLimits = (d: PartnersDeps) => ({ ...d, resumeLimiter: new RateLimiter(100, 1), resumeCodeLimiter: new RateLimiter(100, 1), now: () => NOW });

  it("returns the draft when the code and the confirmed phone match, and audits it", async () => {
    const { d, calls } = server();
    const r = await resume(withLimits(d));
    expect(r.status).toBe(200);
    expect((await r.json()).application.id).toBe(ORG);
    const lookup = calls.find((c) => c.url.includes("kind=eq.application"))!;
    expect(lookup.url).toContain("data->>resumeCode=eq.ABCD2345");
    const audit = calls.find((c) => c.init?.method === "POST" && String(c.init.body).includes("application.resumed"));
    expect(audit).toBeTruthy();
    expect(String(audit!.init!.body)).not.toContain("3344"); // no phone numbers in the audit
  });

  it("needs SMS set up, a phone session, and answers the same 404 for every mismatch", async () => {
    const off = deps(ENV, () => json({}));
    expect((await resume(withLimits(off.d))).status).toBe(501);
    expect((await (await resume(withLimits(off.d))).json()).error).toContain("needs owner setup: SMS_PROVIDER_KEY");
    expect((await resume(withLimits(server().d), "abc")).status).toBe(400);
    expect((await resume(withLimits(server().d), "ABCD2345", null)).status).toBe(401);
    expect((await resume(withLimits(server({ phone: null }).d))).status).toBe(401);
    expect((await resume(withLimits(server({ confirmed: false }).d))).status).toBe(401);
    const bodies = new Set<string>();
    for (const o of [{ phone: "201009998877" }, { rows: [] }, { rows: [{ id: ORG, status: "under_review", data: APP }] }, { ttl: 1 }, { rows: [{ id: ORG, status: "draft", data: { ...APP, profile: { phone: "" } } }] }]) {
      const r = await resume(withLimits(server(o).d));
      expect(r.status).toBe(404);
      bodies.add(await r.text());
    }
    expect(bodies.size).toBe(1);
  });

  it("is rate limited per client and per code", async () => {
    const { d } = server();
    const perClient = { ...d, resumeLimiter: new RateLimiter(2, 0), resumeCodeLimiter: new RateLimiter(100, 0), now: () => NOW };
    expect((await resume(perClient)).status).toBe(200);
    expect((await resume(perClient)).status).toBe(200);
    expect((await resume(perClient)).status).toBe(429);
    const perCode = { ...d, resumeLimiter: new RateLimiter(100, 0), resumeCodeLimiter: new RateLimiter(1, 0), now: () => NOW };
    expect((await resume(perCode)).status).toBe(200);
    expect((await resume(perCode)).status).toBe(429);
    expect((await resume(perCode, "ZZZZ2345")).status).toBe(200); // another code has its own budget (the fake returns the row for any code)
  });
});
