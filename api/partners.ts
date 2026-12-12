/**
 * /api/partners — Partners & Trust: signed upload/download URLs for the private `partner-docs` bucket, and public
 * application upserts. Logic + env: _lib/partners-docs.ts (spec: docs/spec/partners-trust.md).
 */
import { handlePartners, makePartnersDeps } from "./_lib/partners-docs";

export default function handler(req: Request): Promise<Response> {
  return handlePartners(req, makePartnersDeps(process.env));
}
// must be a literal here: Vercel reads the runtime statically from the entry file
export const config = { runtime: "edge" };
