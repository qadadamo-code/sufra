/**
 * /api/zatca-onboard — EGS onboarding with ZATCA FATOORA (Node runtime).
 *   POST { restaurantId, egsId, action: "csr" }                 server generates the secp256k1 key (→ Vault) + CSR
 *   POST { restaurantId, egsId, action: "compliance", otp }     OTP (Fatoora portal) + CSR → compliance CSID
 *   POST { restaurantId, egsId, action: "checks" }              signed sample of every document type → /compliance/invoices
 *   POST { restaurantId, egsId, action: "production" }          → production CSID
 *   POST { restaurantId, egsId, action: "renew", otp }          new CSR + OTP → renewed production CSID
 * Auth: Supabase user JWT of an owner/admin. 501 until ZATCA_ENV + Supabase are configured.
 * Logic: _lib/zatca-server.ts · design + sources: sufra-os/src/lib/zatca/DESIGN.md
 */
// Vercel loads Node functions as CommonJS; the library is pre-bundled (scripts/bundle-api.mjs) because it uses
// ES-module code from sufra-os and ESM-only packages.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { handleOnboard, makeZatcaDeps } = require("./_dist/zatca.cjs") as typeof import("./_lib/zatca-server");


export function POST(req: Request): Promise<Response> {
  return handleOnboard(req, makeZatcaDeps(process.env));
}
