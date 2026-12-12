/**
 * The Partners & Trust daily run on a schedule: /api/partners-daily (Vercel Schedules, vercel.json
 * "schedules.partners-daily", 01:17 UTC = 03:17 Africa/Cairo in winter, 04:17 in summer time).
 *
 *   Authorization: Bearer <CRON_SECRET>  compared in constant time; unset → 501 "needs owner setup: CRON_SECRET"
 *   SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY  read partner_docs, run `runDaily` (the same code as the Control Room
 *                                           button), write back only the rows that changed. Missing → dry run on the
 *                                           demo seed (nothing read or written), reported as "needs owner setup: …".
 *   ?dry=1                                  read and compute, write nothing (and do not claim the day)
 *
 * Idempotent per Cairo day: the run first inserts a claim row (kind audit, id = seedId("partners:daily:<day>"));
 * when that row already exists the day is skipped. A run that fails after claiming removes its claim so a retry can
 * run. Money only moves inside runDaily's rules (escrow releases due, receipts, freezes, agreed settlements).
 * Runs in Node (bundled by scripts/bundle-api.mjs → api/_dist/partnersdaily.cjs). Logs carry counts only.
 */
import type { PartnerDocKind } from "@/data/partnerTypes";
import { seedId } from "@/lib/id";
import { attachWriter, getState, replaceState, setClock } from "./store";
import { seedPartners } from "./seed";
import { diffRows, fromRows, NIL_ORG, type RowDiff, type RowIn } from "./rows";
import { runDaily, type RunReport } from "./service";

export type CronEnv = Partial<Record<string, string | undefined>>;
export interface CronDeps {
  env: CronEnv;
  fetch: typeof fetch;
  now?: () => Date;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

/** constant-time string compare: the time does not depend on where the strings differ (length is folded in) */
export function safeEqual(a: string, b: string): boolean {
  const n = Math.max(a.length, b.length, 1);
  let diff = a.length ^ b.length;
  for (let i = 0; i < n; i++) diff |= (i < a.length ? a.charCodeAt(i) : 0) ^ (i < b.length ? b.charCodeAt(i) : 0);
  return diff === 0;
}

export function cronAuth(req: Request, secret: string | undefined): "ok" | "not_configured" | "denied" {
  const s = secret?.trim();
  if (!s) return "not_configured";
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization") ?? "");
  return m && safeEqual(m[1].trim(), s) ? "ok" : "denied";
}

/** the calendar day in Cairo (YYYY-MM-DD) — the idempotency key */
export function cairoDay(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
export const claimId = (day: string) => seedId(`partners:daily:${day}`);

/** the kinds the daily run reads (audit rows are append-only and not needed to compute; review / appeal rows untouched) */
const READ_KINDS: PartnerDocKind[] = ["application", "partner", "txn", "escrow", "dispute", "ledger", "rating", "flag", "policy", "meta"];
const PAGE = 1000;
const MAX_PAGES = 200;
const CHUNK = 200;

type Snake = { id: string; kind: PartnerDocKind; data: Record<string, unknown>; created_at: string; org_id: string };
const snake = (r: RowIn) => ({ id: r.id, org_id: r.orgId, branch_id: r.branchId, kind: r.kind, partner_kind: r.partnerKind, code: r.code, name: r.name, status: r.status, data: r.data });

export interface DailyResult {
  report: RunReport;
  diff: RowDiff;
}

/** run the daily rules on a state held in memory (no writer); returns the report and the row difference */
export function computeDaily(rows: Snake[] | null, at: string): DailyResult {
  setClock(() => at);
  try {
    attachWriter(null);
    replaceState(rows ? fromRows(rows.map((r) => ({ id: r.id, kind: r.kind, data: r.data ?? {}, createdAt: r.created_at, orgId: r.org_id }))) : seedPartners(at), false);
    const before = getState();
    const report = runDaily("cron");
    return { report, diff: diffRows(before, getState()) };
  } finally {
    setClock(() => new Date().toISOString());
  }
}

const counts = (d: RowDiff) => ({ inserts: d.inserts.length, updates: d.updates.length, removes: d.removes.length });

export async function handlePartnersDaily(req: Request, deps: CronDeps): Promise<Response> {
  if (req.method !== "GET" && req.method !== "POST") return json(405, { ok: false, error: "method not allowed" });
  const auth = cronAuth(req, deps.env.CRON_SECRET);
  if (auth === "not_configured") return json(501, { ok: false, error: "not_configured", needs: ["CRON_SECRET"], message: "needs owner setup: CRON_SECRET — the schedule cannot run without it." });
  if (auth === "denied") return json(401, { ok: false, error: "unauthorized" });

  const at = (deps.now?.() ?? new Date()).toISOString();
  const day = cairoDay(new Date(at));
  const url = deps.env.SUPABASE_URL?.replace(/\/+$/, "");
  const key = deps.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    const missing = [!url && "SUPABASE_URL", !key && "SUPABASE_SERVICE_ROLE_KEY"].filter(Boolean).join(", ");
    const r = computeDaily(null, at);
    console.log(`[partners-daily] dry-run on the demo seed — needs owner setup: ${missing}`);
    return json(200, { ok: true, mode: "dry-run", day, setup: `needs owner setup: ${missing}`, report: r.report, changes: counts(r.diff) });
  }
  const dry = new URL(req.url).searchParams.get("dry") === "1";
  const h = { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json" };
  const f = deps.fetch;

  // 1) claim the day (insert-if-absent); an existing claim → already ran today
  const claim = claimId(day);
  if (!dry) {
    const row = { id: claim, org_id: NIL_ORG, kind: "audit", status: "posted", data: { id: claim, at, actor: "cron", action: "daily.claim", entity: "system", entityId: day, before: null, after: null, device: "schedule" } };
    const c = await f(`${url}/rest/v1/partner_docs?on_conflict=id`, { method: "POST", headers: { ...h, prefer: "resolution=ignore-duplicates,return=representation" }, body: JSON.stringify(row) });
    if (!c.ok) return json(502, { ok: false, error: "claim_failed", status: c.status });
    const got = (await c.json()) as unknown[];
    if (!Array.isArray(got) || got.length === 0) {
      console.log(`[partners-daily] ${day} already ran — skipped`);
      return json(200, { ok: true, mode: "skipped", day, reason: "already ran today" });
    }
  }
  const unclaim = async () => {
    if (!dry) await f(`${url}/rest/v1/partner_docs?id=eq.${claim}`, { method: "DELETE", headers: h }).catch(() => undefined);
  };

  try {
    // 2) read
    const rows: Snake[] = [];
    for (let p = 0; p < MAX_PAGES; p++) {
      const r = await f(`${url}/rest/v1/partner_docs?select=id,kind,data,created_at,org_id&kind=in.(${READ_KINDS.join(",")})&order=id`, { headers: { ...h, range: `${p * PAGE}-${(p + 1) * PAGE - 1}`, "range-unit": "items" } });
      if (!r.ok) throw new Error(`read ${r.status}`);
      const page = (await r.json()) as Snake[];
      rows.push(...page);
      if (page.length < PAGE) break;
    }
    // 3) compute
    const { report, diff } = computeDaily(rows, at);
    if (dry) return json(200, { ok: true, mode: "dry-run", day, report, changes: counts(diff) });
    // 4) write what changed (upsert inserts + updates, then removes)
    const up = [...diff.inserts, ...diff.updates].map(snake);
    for (let i = 0; i < up.length; i += CHUNK) {
      const r = await f(`${url}/rest/v1/partner_docs?on_conflict=id`, { method: "POST", headers: { ...h, prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(up.slice(i, i + CHUNK)) });
      if (!r.ok) throw new Error(`write ${r.status}`);
    }
    for (let i = 0; i < diff.removes.length; i += CHUNK) {
      const ids = diff.removes.slice(i, i + CHUNK).map((x) => x.id).join(",");
      const r = await f(`${url}/rest/v1/partner_docs?id=in.(${ids})&kind=not.in.(audit,ledger)`, { method: "DELETE", headers: h });
      if (!r.ok) throw new Error(`remove ${r.status}`);
    }
    console.log(`[partners-daily] ${day} done: ${JSON.stringify(report)} rows ${JSON.stringify(counts(diff))}`);
    return json(200, { ok: true, mode: "live", day, report, changes: counts(diff) });
  } catch (e) {
    await unclaim();
    const msg = e instanceof Error ? e.message : String(e);
    console.warn(`[partners-daily] ${day} failed: ${msg}`);
    return json(502, { ok: false, error: "run_failed", detail: msg, day });
  }
}
