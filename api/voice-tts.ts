/**
 * /api/voice-tts — optional server text-to-speech for the readable & audible menu (Node runtime).
 *   POST { text, dialect, itemId?, voiceId?, restaurantId?, rate? } → audio/mpeg (x-cache: hit | storage | miss)
 *   GET  → provider status { tts: { server, needs }, stt: {...}, cache }
 * 501 { needs: ["ELEVENLABS_API_KEY"] } when no key: the page keeps using the browser voice.
 * Code: _lib/voice-server.ts · spec: docs/spec/voice-conversations.md
 */
// Vercel loads Node functions as CommonJS; the library is pre-bundled (scripts/bundle-api.mjs).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { handleTts, makeVoiceDeps } = require("./_dist/voice.cjs") as typeof import("./_lib/voice-server");

export function POST(req: Request): Promise<Response> {
  return handleTts(req, makeVoiceDeps(process.env));
}

export function GET(req: Request): Promise<Response> {
  return handleTts(req, makeVoiceDeps(process.env));
}

// must be literals here: Vercel reads them statically from the entry file
export const config = { runtime: "nodejs", maxDuration: 30 };
export const maxDuration = 30;
