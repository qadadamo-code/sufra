/**
 * /api/menu-read — قراءة المنيو بالذكاء الاصطناعي (Node runtime).
 *   POST { files?: [{ name, type, data: base64 }] (JPG/PNG/WebP/PDF, ≤10, ≤4.4 MB together), url?: "https://…", restaurantId?, hint? }
 *   → 200 { ok: true, result: MenuExtraction, warnings, model, usage } | { ok: false, error, message: { ar, en } }
 * Claude (vision, structured output) reads photos / PDFs / a menu page into categories → items (Arabic + English names,
 * description, price in EGP, sizes, extras, notes, tags). Nothing is written: the cc menu screen shows the result for review.
 * Auth: staff JWT (owner/admin/manager of restaurantId) when Supabase is configured, else header x-sufra-api-key = SUFRA_API_KEY.
 * 501 when ANTHROPIC_API_KEY is missing. Code: _lib/ai-core.ts + _lib/ai-readers.ts · UI: sufra-os/src/modules/cc/menu/scan.
 */
// Vercel loads Node functions as CommonJS; the library is pre-bundled (scripts/bundle-api.mjs) because it uses
// ES-module code from sufra-os and ESM-only packages.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { handleRead, makeAiDeps, MENU_READER } = require("./_dist/ai.cjs") as typeof import("./_lib/ai-core") & typeof import("./_lib/ai-readers");


export function POST(req: Request): Promise<Response> {
  return handleRead(req, MENU_READER, makeAiDeps(process.env));
}

export function GET(req: Request): Promise<Response> {
  return handleRead(req, MENU_READER, makeAiDeps(process.env));
}

// must be literals here: Vercel reads them statically from the entry file
export const config = { runtime: "nodejs", maxDuration: 120 };
export const maxDuration = 120;
