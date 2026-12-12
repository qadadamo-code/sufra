/**
 * Unattended voice & WhatsApp jobs (spec voice-conversations 4.10–4.11, 1.6, 3.8, 2.13). Node runtime.
 *
 *   handleCron  — api/voice-cron.ts, run by Vercel Schedules every 15 minutes (vercel.json "schedules"):
 *                 1. WhatsApp automations: events → decide() → send from the restaurant's number (or the central one).
 *                    Idempotent per event: a row in wa_automation_runs (unique restaurant+kind+event+mode) is claimed
 *                    BEFORE sending, so overlapping or repeated runs never send twice. With no WhatsApp keys (or ?dry=1)
 *                    the run is a dry run: it logs what it would send (masked phone) and records mode "dry".
 *                 2. Kept voice-note audio past its retention days: objects deleted from bucket voice-notes, rows cleared.
 *                 3. Voice-session transcripts past chat.transcriptRetentionDays lose their text (counts stay).
 *   handleWarm  — api/voice-warm.ts: pre-generates server TTS for a menu (menu change + manual button), skipping items
 *                 whose text hash is unchanged (voice_tts_manifest), in batches the page keeps calling until done.
 *
 * Environment: CRON_SECRET (schedule auth), SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (data), WHATSAPP_* or a tenant
 * WABA (live sends; otherwise dry run), ELEVENLABS_API_KEY (+ ELEVENLABS_VOICE_ID) for the pre-warm.
 */
import { buildSendPayload } from "../../sufra-os/src/lib/notify/core";
import { collectEvents, consentLookup, decide, eventKey, runActions, type AutoCfg, type AutoDecision, type AutoRows } from "../../sufra-os/src/modules/voice/lib/autoCore";
import { planWarm, validateWarm } from "../../sufra-os/src/modules/voice/lib/warmPlan";
import { credentialsFor, graphSend, json, mask, safeEqual, supabase, type Sb, type WaDeps } from "./wa-server";
import { cacheKey, resolveVoice, synthesize, textHash, ttsStore, type Dialect } from "./voice-server";

const enc = encodeURIComponent;

/* ───────────────────────── auth ───────────────────────── */

/** Vercel Schedules (path target) and manual runs send Authorization: Bearer <CRON_SECRET>. */
export function cronAuthorized(req: Request, secret: string | undefined): "ok" | "not_configured" | "denied" {
  const s = secret?.trim();
  if (!s) return "not_configured";
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization") ?? "");
  return m && safeEqual(m[1].trim(), s) ? "ok" : "denied";
}

/* ───────────────────────── settings → automation config ───────────────────────── */

const AUTO_DEFAULTS: AutoCfg = {
  numberMode: "both",
  automations: { bookingConfirm: true, orderReady: true, driverOnWay: true, reviewAsk: true, reviewDelayMin: 60, reviewMinTotal: 0, supplierNotify: true },
};

/** settings.conversations (any age/shape) → the automation slice, with defaults; same rules as the page */
export function autoCfgOf(raw: unknown): AutoCfg {
  const c = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const a = c.automations && typeof c.automations === "object" ? (c.automations as Record<string, unknown>) : {};
  const D = AUTO_DEFAULTS.automations;
  const bool = (k: keyof typeof D) => (typeof a[k] === "boolean" ? (a[k] as boolean) : (D[k] as boolean));
  const num = (k: keyof typeof D, lo: number, hi: number) => (typeof a[k] === "number" && Number.isFinite(a[k]) ? Math.min(hi, Math.max(lo, a[k] as number)) : (D[k] as number));
  const mode = c.numberMode === "central" || c.numberMode === "own" ? c.numberMode : "both";
  return {
    numberMode: mode,
    automations: { bookingConfirm: bool("bookingConfirm"), orderReady: bool("orderReady"), driverOnWay: bool("driverOnWay"), reviewAsk: bool("reviewAsk"), reviewDelayMin: num("reviewDelayMin", 0, 10080), reviewMinTotal: num("reviewMinTotal", 0, 1e9), supplierNotify: bool("supplierNotify") },
  };
}

const anyOn = (c: AutoCfg) => c.automations.bookingConfirm || c.automations.orderReady || c.automations.driverOnWay || c.automations.reviewAsk;

/* ───────────────────────── data access (service role) ───────────────────────── */

async function rows<T>(sb: Sb, path: string): Promise<T[]> {
  const r = await sb.rest(path);
  if (!r.ok) throw new Error(`${path.split("?")[0]}: ${r.status}`);
  return (await r.json()) as T[];
}

type Snake = Record<string, unknown>;
const s = (x: unknown) => (typeof x === "string" ? x : "");

/** the rows collectEvents needs for one restaurant (snake_case → camelCase) */
export async function loadAutoRows(sb: Sb, rid: string, now: Date): Promise<{ rows: AutoRows; consents: { phone: string; status: string; createdAt: string }[] }> {
  const day = new Date(now.getTime() - 86_400_000).toISOString();
  const r = `restaurant_id=eq.${enc(rid)}`;
  const [res, ords, branches] = await Promise.all([
    rows<Snake>(sb, `reservations?select=id,phone,name,party,starts_at,branch_id,status,created_at&${r}&status=eq.confirmed&starts_at=gte.${enc(now.toISOString())}&created_at=gte.${enc(day)}&limit=300`),
    rows<Snake>(sb, `orders?select=id,number,mode,status,customer_id,delivery_status,driver_id,opened_at,closed_at&${r}&opened_at=gte.${enc(day)}&status=in.(ready,closed,sent,served)&limit=1000`),
    rows<Snake>(sb, `branches?select=id,name&${r}`),
  ]);
  const custIds = [...new Set(ords.map((o) => s(o.customer_id)).filter(Boolean))].slice(0, 500);
  const drvIds = [...new Set(ords.map((o) => s(o.driver_id)).filter(Boolean))].slice(0, 200);
  const [customers, members] = await Promise.all([
    custIds.length ? rows<Snake>(sb, `customers?select=id,phone,name&${r}&id=in.(${custIds.join(",")})`) : Promise.resolve([]),
    drvIds.length ? rows<Snake>(sb, `memberships?select=id,name&${r}&id=in.(${drvIds.join(",")})`) : Promise.resolve([]),
  ]);
  const phones = [...new Set([...res.map((x) => s(x.phone)), ...customers.map((c) => s(c.phone))].filter(Boolean))].slice(0, 500);
  const consents = phones.length ? await rows<Snake>(sb, `messaging_consents?select=phone,status,created_at&${r}&phone=in.(${phones.map((p) => `"${p.replace(/"/g, "")}"`).join(",")})`).catch(() => []) : [];
  return {
    rows: {
      reservations: res.map((x) => ({ id: s(x.id), phone: s(x.phone), name: s(x.name), party: Number(x.party) || 1, startsAt: s(x.starts_at), branchId: s(x.branch_id) || null, status: s(x.status), createdAt: s(x.created_at) })),
      orders: ords.map((o) => ({ id: s(o.id), number: Number(o.number) || 0, mode: (s(o.mode) || "takeaway") as "takeaway", status: s(o.status), customerId: s(o.customer_id) || null, deliveryStatus: s(o.delivery_status) || null, driverId: s(o.driver_id) || null, openedAt: s(o.opened_at), closedAt: s(o.closed_at) || null })),
      customers: customers.map((c) => ({ id: s(c.id), phone: s(c.phone), name: s(c.name) })),
      branches: branches.map((b) => ({ id: s(b.id), name: (b.name as { ar: string; en: string }) ?? "" })),
      members: members.map((m) => ({ id: s(m.id), name: s(m.name) })),
    },
    consents: consents.map((c) => ({ phone: s(c.phone), status: s(c.status), createdAt: s(c.created_at) })),
  };
}

/** insert-if-absent; returns true when this call created the row (i.e. owns the event) */
async function claim(sb: Sb, row: Record<string, unknown>): Promise<boolean> {
  const r = await sb.rest("wa_automation_runs?on_conflict=restaurant_id,kind,event_key,mode", {
    method: "POST",
    headers: { prefer: "resolution=ignore-duplicates,return=representation" },
    body: JSON.stringify(row),
  });
  if (!r.ok) return false;
  const out = (await r.json().catch(() => [])) as unknown[];
  return Array.isArray(out) && out.length > 0;
}

async function patchRun(sb: Sb, rid: string, d: AutoDecision, mode: "live" | "dry", patch: Record<string, unknown>) {
  await sb.rest(`wa_automation_runs?restaurant_id=eq.${enc(rid)}&kind=eq.${enc(d.event.kind)}&event_key=eq.${enc(d.event.key)}&mode=eq.${mode}`, {
    method: "PATCH",
    headers: { prefer: "return=minimal" },
    body: JSON.stringify({ ...patch, updated_at: new Date().toISOString() }),
  });
}

/* ───────────────────────── one restaurant ───────────────────────── */

export interface RestaurantRun {
  restaurantId: string;
  mode: "live" | "dry";
  sent: number;
  failed: number;
  dryRun: number;
  skipped: number;
  later: number;
  wouldSend: { kind: string; to: string; text: string }[];
}

const phoneOk = (p: string) => p.replace(/\D/g, "").length >= 8;

export async function runRestaurant(sb: Sb, d: WaDeps, rid: string, conversations: unknown, opts: { forceDry: boolean; now: Date; maxSends?: number }): Promise<RestaurantRun | null> {
  const cfg = autoCfgOf(conversations);
  if (!anyOn(cfg)) return null;
  const tzRow = await rows<Snake>(sb, `restaurants?select=timezone,active&id=eq.${enc(rid)}`).catch(() => []);
  if (tzRow[0] && tzRow[0].active === false) return null;
  const timeZone = s(tzRow[0]?.timezone) || "Africa/Cairo";
  const creds = opts.forceDry ? null : await credentialsFor(rid, d, sb);
  const mode: "live" | "dry" = creds ? "live" : "dry";
  const { rows: data, consents } = await loadAutoRows(sb, rid, opts.now);
  const since = new Date(opts.now.getTime() - 3 * 86_400_000).toISOString();
  const done = await rows<Snake>(sb, `wa_automation_runs?select=kind,event_key&restaurant_id=eq.${enc(rid)}&mode=eq.${mode}&created_at=gte.${enc(since)}&limit=5000`).catch(() => []);
  const sent = new Set(done.map((x) => `${s(x.kind)}:${s(x.event_key)}`));
  const consent = consentLookup(consents);
  const decisions = collectEvents(data, opts.now)
    .map((e) => (phoneOk(e.phone) ? e : { ...e, phone: "" }))
    .map((e) => decide(e, { now: opts.now, cfg, consent, sent, timeZone }));
  const plan = runActions(decisions, opts.maxSends ?? 50);
  const out: RestaurantRun = { restaurantId: rid, mode, sent: 0, failed: 0, dryRun: 0, skipped: 0, later: plan.later.length, wouldSend: [] };
  const base = (x: AutoDecision) => ({ restaurant_id: rid, kind: x.event.kind, event_key: x.event.key.slice(0, 80), mode });

  for (const x of plan.skip) if (await claim(sb, { ...base(x), status: "skipped", reason: x.reason })) out.skipped++;

  for (const x of plan.send) {
    if (mode === "dry") {
      if (await claim(sb, { ...base(x), status: "dry_run" })) {
        out.dryRun++;
        out.wouldSend.push({ kind: x.event.kind, to: mask(x.event.phone), text: x.text });
        d.log("dry run: would send", { restaurant: rid, event: eventKey(x.event), to: mask(x.event.phone), category: x.category });
      }
      continue;
    }
    // live: claim first — a second (overlapping) run finds the row and never sends again
    if (!(await claim(sb, { ...base(x), status: "claimed", sender: creds!.source === "tenant" ? "own" : "central" }))) continue;
    const lim = d.limiter.take(`auto:${rid}`, d.now());
    if (!lim.ok) {
      // give the event back to the next run
      await sb.rest(`wa_automation_runs?restaurant_id=eq.${enc(rid)}&kind=eq.${enc(x.event.kind)}&event_key=eq.${enc(x.event.key)}&mode=eq.live&status=eq.claimed`, { method: "DELETE" });
      out.later++;
      continue;
    }
    const g = await graphSend(creds!, buildSendPayload({ to: x.event.phone, text: x.text }), d);
    if (g.ok) {
      out.sent++;
      await patchRun(sb, rid, x, "live", { status: "sent", message_id: g.id ?? null });
    } else {
      out.failed++;
      d.log("automation send failed", { restaurant: rid, event: eventKey(x.event), to: mask(x.event.phone), status: g.status, code: g.code });
      await patchRun(sb, rid, x, "live", { status: "failed", error: (g.error ?? `graph_${g.status}`).slice(0, 300) });
    }
  }
  return out;
}

/* ───────────────────────── maintenance ───────────────────────── */

export async function purgeExpiredAudio(sb: Sb, d: WaDeps): Promise<{ deleted: number; error?: string }> {
  try {
    const list = await sb.rpc<{ id: string; audio_path: string }[]>("voice_expired_audio", { p_limit: 200 });
    if (!Array.isArray(list) || !list.length) return { deleted: 0 };
    const key = (d.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
    const r = await d.fetch(`${sb.url}/storage/v1/object/voice-notes`, {
      method: "DELETE",
      headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ prefixes: list.map((x) => x.audio_path) }),
    });
    // a missing object is fine (already gone); any other storage failure keeps the rows for the next run
    if (!r.ok && r.status !== 404) return { deleted: 0, error: `storage_${r.status}` };
    const n = await sb.rpc<number>("voice_clear_audio", { p_ids: list.map((x) => x.id) });
    return { deleted: Number(n) || 0 };
  } catch (e) {
    return { deleted: 0, error: (e as Error).message.slice(0, 120) };
  }
}

/* ───────────────────────── GET|POST /api/voice-cron ───────────────────────── */

export async function handleCron(req: Request, d: WaDeps): Promise<Response> {
  if (req.method !== "GET" && req.method !== "POST") return json(405, { error: "method_not_allowed" }, { allow: "GET, POST" });
  const auth = cronAuthorized(req, d.env.CRON_SECRET);
  if (auth === "not_configured") return json(501, { error: "not_configured", needs: ["CRON_SECRET"], message: "needs owner setup: CRON_SECRET — the schedule cannot run without it." });
  if (auth === "denied") return json(401, { error: "unauthorized" });
  const now = new Date(d.now());
  const forceDry = new URL(req.url).searchParams.get("dry") === "1";
  const sb = supabase(d);
  if (!sb) {
    d.log("cron: no database, nothing to read", {});
    return json(200, { ok: true, dryRun: true, needs: ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"], restaurants: [] });
  }
  const started = Date.now();
  const settings = await rows<Snake>(sb, "settings?select=restaurant_id,conversations&conversations=not.is.null&limit=500").catch((e: Error) => {
    d.log("cron: settings read failed", { error: e.message });
    return [] as Snake[];
  });
  const results: RestaurantRun[] = [];
  const errors: { restaurantId: string; error: string }[] = [];
  for (const row of settings) {
    if (Date.now() - started > 45_000) break; // leave room under maxDuration; the next run continues
    const rid = s(row.restaurant_id);
    try {
      const r = await runRestaurant(sb, d, rid, row.conversations, { forceDry, now });
      if (r) results.push({ ...r, wouldSend: r.wouldSend.slice(0, 20) });
    } catch (e) {
      errors.push({ restaurantId: rid, error: (e as Error).message.slice(0, 120) });
    }
  }
  const audio = await purgeExpiredAudio(sb, d);
  const transcripts = await sb.rpc<number>("voice_purge_transcripts", {}).catch(() => -1);
  const totals = results.reduce((a, r) => ({ sent: a.sent + r.sent, failed: a.failed + r.failed, dryRun: a.dryRun + r.dryRun, skipped: a.skipped + r.skipped }), { sent: 0, failed: 0, dryRun: 0, skipped: 0 });
  d.log("cron done", { restaurants: results.length, ...totals, audioDeleted: audio.deleted, transcriptsCleared: transcripts, errors: errors.length });
  return json(200, { ok: true, at: now.toISOString(), forcedDry: forceDry, totals, restaurants: results, errors, audio, transcriptsCleared: transcripts });
}

/* ───────────────────────── POST /api/voice-warm ───────────────────────── */

const WARM_ROLES = ["owner", "admin", "manager"];

export async function handleWarm(req: Request, d: WaDeps): Promise<Response> {
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" }, { allow: "POST" });
  const sb = supabase(d);
  const needs = [...(sb ? [] : ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]), ...(d.env.ELEVENLABS_API_KEY?.trim() ? [] : ["ELEVENLABS_API_KEY"])];
  if (needs.length) return json(501, { error: "not_configured", needs, message: `needs owner setup: ${needs.join(", ")} — guests hear the browser voice meanwhile.` });
  const raw = await req.text();
  if (raw.length > 400_000) return json(413, { error: "too_large" });
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return json(400, { error: "bad_json" });
  }
  const v = validateWarm(body);
  if (!v.ok) return json(400, { error: v.error });
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization") ?? "");
  if (!m) return json(401, { error: "missing_token" });
  const user = await sb!.user(m[1].trim());
  if (!user) return json(401, { error: "bad_token" });
  const mem = await rows<{ role: string }>(sb!, `memberships?select=role&active=eq.true&user_id=eq.${enc(user.id)}&restaurant_id=eq.${enc(v.restaurantId)}`).catch(() => []);
  if (!mem.some((x) => WARM_ROLES.includes(x.role))) return json(403, { error: "not_allowed" });
  const lim = d.limiter.take(`warm:${v.restaurantId}`, d.now());
  if (!lim.ok) return json(429, { error: "rate_limited", retryAfter: lim.retryAfterSec });

  const dialect = v.dialect as Dialect;
  const voice = resolveVoice(d.env, v.voiceId);
  const items = v.items.map((i) => ({ ...i, hash: textHash(i.text) }));
  const manifest = await rows<Snake>(sb!, `voice_tts_manifest?select=item_id,dialect,voice,text_hash,path&restaurant_id=eq.${enc(v.restaurantId)}&dialect=eq.${dialect}&voice=eq.${enc(voice)}`).catch(() => []);
  const plan = planWarm(items, manifest.map((x) => ({ itemId: s(x.item_id), dialect: s(x.dialect), voice: s(x.voice), textHash: s(x.text_hash) })), dialect, voice, 25);
  const store = ttsStore(d);
  if (!store) return json(501, { error: "not_configured", needs: ["SUPABASE_URL"], message: "needs owner setup: SUPABASE_URL" });
  const key = d.env.ELEVENLABS_API_KEY!.trim();
  let generated = 0;
  let failed = 0;
  const started = Date.now();
  for (const it of plan.generate) {
    if (Date.now() - started > 50_000) break;
    const gen = await synthesize(d, { key, voice, text: it.text, dialect, rate: v.rate });
    if (!gen.ok) {
      failed++;
      if (gen.status === 429) break;
      continue;
    }
    const path = `${cacheKey({ itemId: it.itemId, dialect, voice, text: it.text })}.mp3`;
    await store.put(path, gen.audio);
    await sb!.rest("voice_tts_manifest?on_conflict=restaurant_id,item_id,dialect,voice", {
      method: "POST",
      headers: { prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({ restaurant_id: v.restaurantId, item_id: it.itemId, dialect, voice, text_hash: it.hash, path, bytes: gen.audio.byteLength, warmed_at: new Date().toISOString() }),
    });
    generated++;
  }
  if (plan.removed.length)
    await sb!.rest(`voice_tts_manifest?restaurant_id=eq.${enc(v.restaurantId)}&dialect=eq.${dialect}&voice=eq.${enc(voice)}&item_id=in.(${plan.removed.map((x) => `"${x}"`).join(",")})`, { method: "DELETE" });
  const remaining = plan.remaining + (plan.generate.length - generated - failed);
  return json(200, { ok: true, voice, dialect, generated, failed, unchanged: plan.unchanged, removed: plan.removed.length, remaining, total: items.length });
}
