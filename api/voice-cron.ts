/**
 * /api/voice-cron — the unattended voice & WhatsApp schedule (Vercel Schedules, vercel.json "schedules.voice-automations",
 * every 15 minutes): WhatsApp automations (idempotent per event; dry run without keys or with ?dry=1), deletion of kept
 * voice-note audio past its retention days, and transcript retention.
 *   Authorization: Bearer <CRON_SECRET>  (501 "needs owner setup: CRON_SECRET" when unset)
 * Code: _lib/voice-jobs.ts · spec: docs/spec/voice-conversations.md
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { handleCron } = require("./_dist/voicejobs.cjs") as typeof import("./_lib/voice-jobs");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { makeWaDeps } = require("./_dist/wa.cjs") as typeof import("./_lib/wa-server");

export function POST(req: Request): Promise<Response> {
  return handleCron(req, makeWaDeps(process.env));
}

export function GET(req: Request): Promise<Response> {
  return handleCron(req, makeWaDeps(process.env));
}

export const config = { runtime: "nodejs", maxDuration: 60 };
export const maxDuration = 60;
