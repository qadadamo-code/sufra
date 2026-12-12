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
    expect(await g.json()).toEqual({ configured: false, bucket: null });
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
