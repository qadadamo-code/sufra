/**
 * /api/zatca-clear — Clearance API for standard (B2B) tax invoices and their notes (Node runtime).
 *   POST { restaurantId, invoiceId }  → { outcome: cleared | warning | rejected | reported, qr, warnings, errors }
 * The buyer only receives the invoice ZATCA returns (cleared XML with ZATCA's stamp + QR). If ZATCA answers 303
 * (clearance switched off) the document is stamped here and reported instead. 501 until configured.
 */
// Vercel loads Node functions as CommonJS; the library is pre-bundled (scripts/bundle-api.mjs) because it uses
// ES-module code from sufra-os and ESM-only packages.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { handleClear, makeZatcaDeps } = require("./_dist/zatca.cjs") as typeof import("./_lib/zatca-server");


export function POST(req: Request): Promise<Response> {
  return handleClear(req, makeZatcaDeps(process.env));
}
