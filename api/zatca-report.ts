/**
 * /api/zatca-report — Reporting API for simplified tax invoices and their credit/debit notes (Node runtime).
 *   POST { restaurantId, invoiceId? }   staff (JWT): report one document, or this restaurant's due queue
 *   GET/POST with Authorization: Bearer <CRON_SECRET>   Vercel Cron: every due document of every restaurant
 * Unsigned documents (built + chained offline by the POS) are stamped here with the Vault key first — same hash.
 * Simplified documents must be reported within 24 h of issue. 501 until ZATCA_ENV + Supabase are configured.
 */
// Vercel loads Node functions as CommonJS; the library is pre-bundled (scripts/bundle-api.mjs) because it uses
// ES-module code from sufra-os and ESM-only packages.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { handleReport, makeZatcaDeps } = require("./_dist/zatca.cjs") as typeof import("./_lib/zatca-server");


export function GET(req: Request): Promise<Response> {
  return handleReport(req, makeZatcaDeps(process.env));
}
export function POST(req: Request): Promise<Response> {
  return handleReport(req, makeZatcaDeps(process.env));
}
