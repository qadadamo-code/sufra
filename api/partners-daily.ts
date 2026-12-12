/**
 * /api/partners-daily — the Partners & Trust daily run (tiers, timed suspensions, document expiry, receipts, dispute
 * clocks, escrow releases due, agreed settlements, rating reveal, nudges, fraud flags) on Vercel Schedules
 * (vercel.json "schedules.partners-daily": 01:17 UTC daily = 03:17 Cairo in winter). Idempotent per Cairo day.
 *   Authorization: Bearer <CRON_SECRET>  (constant-time; 501 "needs owner setup: CRON_SECRET" when unset)
 *   SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY  (missing → dry run on the demo seed, nothing written) · ?dry=1 → no writes
 * Code: sufra-os/src/modules/partners/cron.ts (bundled: node scripts/bundle-api.mjs) · spec: docs/spec/partners-trust.md
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { handlePartnersDaily } = require("./_dist/partnersdaily.cjs") as {
  handlePartnersDaily(req: Request, deps: { env: Partial<Record<string, string | undefined>>; fetch: typeof fetch }): Promise<Response>;
};

export function GET(req: Request): Promise<Response> {
  return handlePartnersDaily(req, { env: process.env, fetch: globalThis.fetch.bind(globalThis) });
}

export function POST(req: Request): Promise<Response> {
  return handlePartnersDaily(req, { env: process.env, fetch: globalThis.fetch.bind(globalThis) });
}

export const config = { runtime: "nodejs", maxDuration: 120 };
export const maxDuration = 120;
