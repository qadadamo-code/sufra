/**
 * /api/journeys-run — hourly runner for الولاء والنمو journeys (win-back, birthday, review ask, welcome, tier grace).
 * Triggered by the Vercel schedule "growth-journeys" (design + vercel.json snippet: docs/spec/loyalty-growth.md §8.4).
 *
 * Safety: does nothing real unless the owner set everything up —
 *   CRON_SECRET                         required; the request must carry "Authorization: Bearer <CRON_SECRET>"
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   to read lg_docs and queue sends
 *   JOURNEYS_LIVE=1                     otherwise every run is a dry run
 *   WHATSAPP_TOKEN/WHATSAPP_PHONE_ID, SMS_API_KEY/SMS_SENDER_ID, EMAIL_API_KEY, VAPID_*   per channel; a channel
 *                                       without keys is logged as "would send … needs owner setup: <ENV>"
 * Live mode appends `send` rows (status "queued") to lg_docs — idempotent on (restaurant_id, kind, key); the messaging
 * pipeline delivers them. Logs carry ids only (no phone numbers, no names).
 */
import { CHANNEL_SETUP, describeItem, inputFromDocs, planJourneyRun, type JourneyRunItem } from "../sufra-os/src/modules/loyalty/journeyRunner";

export const config = { runtime: "edge" };

const PAGE = 1000;
const MAX_PAGES = 200;
const LOG_LINES = 300;

const json = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

type Row = { restaurant_id: string; kind: string; data: Record<string, unknown> };

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== "POST" && req.method !== "GET") return json(405, { ok: false });
  const env = (typeof process !== "undefined" ? process.env : {}) as Record<string, string | undefined>;
  if (env.CRON_SECRET && req.headers.get("authorization") !== `Bearer ${env.CRON_SECRET}`) return json(401, { ok: false });

  const core = ["CRON_SECRET", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"].filter((k) => !env[k]);
  if (core.length) {
    const setup = `needs owner setup: ${core.join(", ")}`;
    console.log(`[journeys] dry-run: nothing read — ${setup}`);
    return json(200, { ok: true, mode: "dry-run", setup, counts: { send: 0, dry_run: 0, skipped: 0 } });
  }

  const base = env.SUPABASE_URL!.replace(/\/$/, "");
  const headers = { apikey: env.SUPABASE_SERVICE_ROLE_KEY!, authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` };
  const live = env.JOURNEYS_LIVE === "1" && new URL(req.url).searchParams.get("dry") !== "1";
  const configured = new Set(Object.values(CHANNEL_SETUP).flat().filter((k) => !!env[k]));
  const now = new Date().toISOString();

  // read the docs the runner needs, all restaurants, paged
  const rows: Row[] = [];
  for (let p = 0; p < MAX_PAGES; p++) {
    const res = await fetch(`${base}/rest/v1/lg_docs?select=restaurant_id,kind,data&kind=in.(settings,member,tier,send,journey)&order=restaurant_id,id`, {
      headers: { ...headers, range: `${p * PAGE}-${(p + 1) * PAGE - 1}`, "range-unit": "items" },
    });
    if (!res.ok) return json(502, { ok: false, error: "read_failed", status: res.status });
    const page = (await res.json()) as Row[];
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  const byRestaurant = new Map<string, Row[]>();
  for (const r of rows) (byRestaurant.get(r.restaurant_id) ?? byRestaurant.set(r.restaurant_id, []).get(r.restaurant_id)!).push(r);

  const all: JourneyRunItem[] = [];
  let queued = 0;
  for (const [rid, list] of byRestaurant) {
    const input = inputFromDocs(rid, list);
    if (!input) continue;
    const plan = planJourneyRun(input, now, { env: configured, dryRun: !live });
    all.push(...plan.items);
    const toQueue = plan.items.filter((i) => i.status === "send");
    if (!toQueue.length) continue;
    const res = await fetch(`${base}/rest/v1/lg_docs?on_conflict=restaurant_id,kind,key`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json", prefer: "resolution=ignore-duplicates,return=minimal" },
      body: JSON.stringify(toQueue.map((i) => ({ restaurant_id: rid, kind: "send", key: i.key, status: "queued", customer_id: i.customerId, data: { ...i.send, status: "queued", text: i.text } }))),
    });
    if (res.ok) queued += toQueue.length;
    else console.log(`[journeys] queue failed for restaurant ${rid}: ${res.status}`);
  }

  all.slice(0, LOG_LINES).forEach((i) => console.log(describeItem(i)));
  const counts = { send: 0, dry_run: 0, skipped: 0 };
  for (const i of all) counts[i.status]++;
  console.log(`[journeys] ${live ? "live" : "dry-run"} at ${now}: ${counts.send} queued, ${counts.dry_run} would send, ${counts.skipped} skipped across ${byRestaurant.size} restaurants`);
  return json(200, { ok: true, mode: live ? "live" : "dry-run", counts, queued, ...(live ? {} : { setup: env.JOURNEYS_LIVE === "1" ? undefined : "needs owner setup: JOURNEYS_LIVE=1" }) });
}
