/** api/_lib/voice-jobs — the unattended schedule (auth, dry run, idempotency, live send) and the TTS pre-warm. */
import { describe, expect, it } from "vitest";
import { RateLimiter } from "../../../../../api/_lib/wa-ratelimit";
import { autoCfgOf, cronAuthorized, handleCron, handleWarm } from "../../../../../api/_lib/voice-jobs";
import type { WaDeps } from "../../../../../api/_lib/wa-server";
import { textHash } from "./tts";

const RID = "cccccccc-0000-4000-8000-000000000001";
const NOW = Date.parse("2026-12-12T12:00:00Z");

type Run = Record<string, unknown>;
function fakeDb() {
  const runs: Run[] = [];
  const manifest: Run[] = [];
  const graph: string[] = [];
  const tts: string[] = [];
  const stored: string[] = [];
  const logs: string[] = [];
  const data: Record<string, unknown[]> = {
    settings: [{ restaurant_id: RID, conversations: { numberMode: "both", automations: { orderReady: true, reviewAsk: false, bookingConfirm: true, driverOnWay: true } } }],
    restaurants: [{ timezone: "Africa/Cairo", active: true }],
    reservations: [{ id: "r1", phone: "+201001112233", name: "هبة", party: 3, starts_at: "2026-12-12T18:00:00Z", branch_id: "b1", status: "confirmed", created_at: "2026-12-12T10:00:00Z" }],
    orders: [
      { id: "o1", number: 7, mode: "takeaway", status: "ready", customer_id: "c1", opened_at: "2026-12-12T11:00:00Z" },
      { id: "o2", number: 8, mode: "takeaway", status: "ready", customer_id: "c2", opened_at: "2026-12-12T11:00:00Z" },
    ],
    branches: [{ id: "b1", name: { ar: "الدقي", en: "Dokki" } }],
    customers: [{ id: "c1", phone: "+201005551201", name: "كريم" }, { id: "c2", phone: "+201005551202", name: "منى" }],
    memberships: [{ role: "manager" }],
    messaging_consents: [{ phone: "+201005551202", status: "opted_out", created_at: "2026-12-01T00:00:00Z" }],
  };
  const fetchImpl = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = (init.method ?? "GET").toUpperCase();
    const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (url.hostname === "graph.facebook.com") {
      graph.push(String(init.body));
      return ok({ messages: [{ id: `wamid.${graph.length}` }] });
    }
    if (url.hostname === "api.elevenlabs.io") {
      tts.push(JSON.parse(String(init.body)).text);
      return new Response(new Uint8Array(400), { status: 200 });
    }
    if (url.pathname.startsWith("/storage/v1/object/")) {
      stored.push(`${method} ${url.pathname}`);
      return ok({});
    }
    if (url.pathname === "/auth/v1/user") return ok({ id: "u1" });
    const m = /^\/rest\/v1\/(rpc\/)?([a-z_]+)$/.exec(url.pathname);
    if (!m) return ok({ error: "no route" }, 404);
    const [, rpc, table] = m;
    if (rpc) {
      if (table === "messaging_wa_credentials") return ok([]);
      if (table === "voice_expired_audio") return ok([{ id: "n1", audio_path: `${RID}/a1.webm` }]);
      if (table === "voice_clear_audio") return ok(1);
      if (table === "voice_purge_transcripts") return ok(0);
      return ok(null);
    }
    if (table === "wa_automation_runs") {
      if (method === "GET") return ok(runs.filter((r) => r.mode === url.searchParams.get("mode")?.replace("eq.", "")));
      if (method === "POST") {
        const row = JSON.parse(String(init.body)) as Run;
        const dup = runs.some((r) => r.kind === row.kind && r.event_key === row.event_key && r.mode === row.mode);
        if (dup) return ok([]);
        runs.push(row);
        return ok([row], 201);
      }
      if (method === "PATCH") {
        const patch = JSON.parse(String(init.body)) as Run;
        const key = url.searchParams.get("event_key")?.replace("eq.", "");
        runs.filter((r) => r.event_key === key).forEach((r) => Object.assign(r, patch));
        return new Response(null, { status: 204 });
      }
    }
    if (table === "voice_tts_manifest") {
      if (method === "GET") return ok(manifest);
      if (method === "POST") {
        const row = JSON.parse(String(init.body)) as Run;
        const i = manifest.findIndex((x) => x.item_id === row.item_id);
        if (i >= 0) manifest[i] = row;
        else manifest.push(row);
        return new Response(null, { status: 201 });
      }
      if (method === "DELETE") return new Response(null, { status: 204 });
    }
    return ok(data[table] ?? []);
  }) as typeof fetch;
  return { runs, manifest, graph, tts, stored, logs, fetchImpl };
}

const deps = (env: Record<string, string>, f: ReturnType<typeof fakeDb>): WaDeps => ({ env, fetch: f.fetchImpl, limiter: new RateLimiter(100, 10), now: () => NOW, log: (m) => f.logs.push(m) });
const SB = { SUPABASE_URL: "https://db.test", SUPABASE_SERVICE_ROLE_KEY: "service" };
const cron = (secret = "s3cret-s3cret-s3cret", q = "") => new Request(`https://x/api/voice-cron${q}`, { headers: { authorization: `Bearer ${secret}` } });

describe("voice cron", () => {
  it("refuses without CRON_SECRET (owner setup) and with a wrong one", async () => {
    const f = fakeDb();
    const a = await handleCron(cron(), deps({}, f));
    expect(a.status).toBe(501);
    expect((await a.json()).needs).toEqual(["CRON_SECRET"]);
    expect((await handleCron(cron("nope"), deps({ CRON_SECRET: "s3cret-s3cret-s3cret" }, f))).status).toBe(401);
    expect(cronAuthorized(new Request("https://x"), "k")).toBe("denied");
  });
  it("no database: a harmless dry run naming what is missing", async () => {
    const r = await handleCron(cron(), deps({ CRON_SECRET: "s3cret-s3cret-s3cret" }, fakeDb()));
    expect(await r.json()).toMatchObject({ ok: true, dryRun: true, needs: ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"] });
  });
  it("no WhatsApp keys: dry run logs what it would send, once per event", async () => {
    const f = fakeDb();
    const d = deps({ CRON_SECRET: "s3cret-s3cret-s3cret", ...SB }, f);
    const j = await (await handleCron(cron(), d)).json();
    expect(j.restaurants[0].mode).toBe("dry");
    expect(j.totals).toMatchObject({ sent: 0, dryRun: 2, skipped: 1 });
    expect(j.restaurants[0].wouldSend.map((w: { to: string }) => w.to)).not.toContain("+201005551201");
    expect(f.graph).toHaveLength(0);
    expect(f.runs.find((r) => r.event_key === "o2")).toMatchObject({ status: "skipped", reason: "opted_out" });
    expect(f.logs.filter((l) => l.startsWith("dry run"))).toHaveLength(2);
    const again = await (await handleCron(cron(), d)).json();
    expect(again.totals).toMatchObject({ dryRun: 0, skipped: 0 });
    expect(f.runs).toHaveLength(3);
    // maintenance ran: expired note audio deleted from the bucket, rows cleared
    expect(j.audio).toEqual({ deleted: 1 });
    expect(f.stored).toContain("DELETE /storage/v1/object/voice-notes");
  });
  it("with keys: sends each event exactly once, even when runs repeat", async () => {
    const f = fakeDb();
    const d = deps({ CRON_SECRET: "s3cret-s3cret-s3cret", ...SB, WHATSAPP_TOKEN: "t", WHATSAPP_PHONE_NUMBER_ID: "123" }, f);
    const [a, b] = await Promise.all([handleCron(cron(), d), handleCron(cron(), d)]);
    const ta = (await a.json()).totals;
    const tb = (await b.json()).totals;
    expect(ta.sent + tb.sent).toBe(2);
    expect(f.graph).toHaveLength(2);
    expect(f.graph.join()).toContain("طلبك رقم 7 جاهز");
    expect(f.graph.join()).toContain("الساعة 8 م");
    expect(f.runs.filter((r) => r.status === "sent").map((r) => r.sender)).toEqual(["central", "central"]);
    await handleCron(cron(), d);
    expect(f.graph).toHaveLength(2);
    // ?dry=1 forces a dry run even with keys (separate idempotency per mode)
    const dry = await (await handleCron(cron(undefined, "?dry=1"), d)).json();
    expect(dry.restaurants[0].mode).toBe("dry");
    expect(f.graph).toHaveLength(2);
  });
  it("settings normalisation", () => {
    expect(autoCfgOf(null).automations.orderReady).toBe(true);
    expect(autoCfgOf({ numberMode: "x", automations: { orderReady: false, reviewDelayMin: -5 } })).toMatchObject({ numberMode: "both", automations: { orderReady: false, reviewDelayMin: 0 } });
  });
});

describe("TTS pre-warm", () => {
  const warm = (body: unknown, auth = true) => new Request("https://x/api/voice-warm", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", ...(auth ? { authorization: "Bearer jwt" } : {}) } });
  const body = { restaurantId: RID, dialect: "eg", items: [{ itemId: "i1", text: "كشري. بخمسة وسبعين جنيه." }, { itemId: "i2", text: "فول." }] };
  it("names the owner setup when keys are missing", async () => {
    const r = await handleWarm(warm(body), deps({}, fakeDb()));
    expect(r.status).toBe(501);
    expect((await r.json()).needs).toEqual(["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "ELEVENLABS_API_KEY"]);
  });
  it("needs a manager's token", async () => {
    const r = await handleWarm(warm(body, false), deps({ ...SB, ELEVENLABS_API_KEY: "k" }, fakeDb()));
    expect(r.status).toBe(401);
  });
  it("generates new items, then skips them while the text is unchanged", async () => {
    const f = fakeDb();
    const d = deps({ ...SB, ELEVENLABS_API_KEY: "k" }, f);
    const a = await (await handleWarm(warm(body), d)).json();
    expect(a).toMatchObject({ generated: 2, unchanged: 0, remaining: 0 });
    expect(f.manifest.map((m) => m.text_hash)).toEqual([textHash(body.items[0].text), textHash(body.items[1].text)]);
    expect(f.stored.filter((s) => s.startsWith("POST /storage/v1/object/tts-cache/"))).toHaveLength(2);
    const b = await (await handleWarm(warm(body), d)).json();
    expect(b).toMatchObject({ generated: 0, unchanged: 2 });
    const c = await (await handleWarm(warm({ ...body, items: [{ itemId: "i1", text: "كشري. بتمانين جنيه." }, body.items[1]] }), d)).json();
    expect(c).toMatchObject({ generated: 1, unchanged: 1 });
    expect(f.tts).toHaveLength(3);
  });
});
