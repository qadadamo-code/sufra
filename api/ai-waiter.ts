/**
 * /api/ai-waiter — «الجرسون الذكي», the AI waiter on the guest QR and online ordering pages (Node runtime).
 *   POST { slug, tableCode?, lang, messages, menu, context } → { ok, reply, suggestions, itemIds, source: "ai" } | { ok: false, error, message }
 * The model answers from the menu with read-only tools and can only *propose* cart additions / service requests; the
 * guest confirms each one on the page. 501 when ANTHROPIC_API_KEY is missing (the page then answers from the menu itself).
 * Code: _lib/ai-waiter.ts + sufra-os/src/modules/guest/waiter/ · UI: sufra-os/src/modules/guest/waiter/WaiterChat.tsx.
 */
// Vercel loads Node functions as CommonJS; the library is pre-bundled (scripts/bundle-api.mjs).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { handleWaiter, makeWaiterDeps } = require("./_dist/waiter.cjs") as typeof import("./_lib/ai-waiter");

export function POST(req: Request): Promise<Response> {
  return handleWaiter(req, makeWaiterDeps(process.env));
}

export function GET(req: Request): Promise<Response> {
  return handleWaiter(req, makeWaiterDeps(process.env));
}

// must be literals here: Vercel reads them statically from the entry file
export const config = { runtime: "nodejs", maxDuration: 60 };
export const maxDuration = 60;
