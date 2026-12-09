/**
 * /api/whatsapp-send — send a WhatsApp template / free text / media for a restaurant (Node runtime).
 *   POST { restaurantId, to, template: { name, lang, params[], buttonParams[] } | text | media, messageId? }
 *   GET  → configuration status (no secrets) for Settings → Messaging
 * Auth: Supabase user JWT (owner/admin/manager/cashier of that restaurant) or, without Supabase, header x-sufra-api-key.
 * 501 when WhatsApp is not configured. Logic + env vars: _lib/wa-server.ts · docs: sufra-os/docs/WHATSAPP-SETUP.md
 */
// Vercel loads Node functions as CommonJS; the library is pre-bundled (scripts/bundle-api.mjs) because it uses
// ES-module code from sufra-os and ESM-only packages.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { handleSend, makeWaDeps } = require("./_dist/wa.cjs") as typeof import("./_lib/wa-server");


export function GET(req: Request): Promise<Response> {
  return handleSend(req, makeWaDeps(process.env));
}

export function POST(req: Request): Promise<Response> {
  return handleSend(req, makeWaDeps(process.env));
}
