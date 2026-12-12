/**
 * /api/voice-stt — optional server speech-to-text for the voice waiter and staff dictation (Node runtime).
 *   POST raw audio body (audio/webm|ogg|mp4|wav, ≤ 2 MB), ?dialect=eg → { ok, text, provider }
 *   GET  → provider status
 * Audio is never stored. 501 { needs: ["ELEVENLABS_API_KEY"] | ["OPENAI_API_KEY"] } → the page uses the browser recognizer.
 * Code: _lib/voice-server.ts · spec: docs/spec/voice-conversations.md
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { handleStt, makeVoiceDeps } = require("./_dist/voice.cjs") as typeof import("./_lib/voice-server");

export function POST(req: Request): Promise<Response> {
  return handleStt(req, makeVoiceDeps(process.env));
}

export function GET(req: Request): Promise<Response> {
  return handleStt(req, makeVoiceDeps(process.env));
}

export const config = { runtime: "nodejs", maxDuration: 30 };
export const maxDuration = 30;
