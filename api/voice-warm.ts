/**
 * /api/voice-warm — pre-generates the menu's server voice (TTS cache) for a restaurant: called by the staff app after a
 * menu change and by the «warm now» button. POST { restaurantId, dialect, voiceId?, rate?, items: [{ itemId, text }] }
 * with the member's Supabase JWT (owner/admin/manager). Unchanged items (same text hash) are skipped; answers
 * { generated, unchanged, remaining } — the page calls again while remaining > 0.
 * 501 needs owner setup: ELEVENLABS_API_KEY / SUPABASE_* when not configured.
 * Code: _lib/voice-jobs.ts · spec: docs/spec/voice-conversations.md
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { handleWarm } = require("./_dist/voicejobs.cjs") as typeof import("./_lib/voice-jobs");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { makeWaDeps } = require("./_dist/wa.cjs") as typeof import("./_lib/wa-server");

export function POST(req: Request): Promise<Response> {
  return handleWarm(req, makeWaDeps(process.env));
}

export const config = { runtime: "nodejs", maxDuration: 60 };
export const maxDuration = 60;
