/**
 * Browser side of «keep audio» for manager voice notes: a MediaRecorder next to the speech recognizer, upload to the
 * private bucket "voice-notes" (0113), 10-minute signed links for playback, removal on delete / expiry.
 * On the demo copy (no Supabase) the audio is a data URL in the row and the page purges it after the retention days.
 */
import type { Repo } from "@/data/repo";
import { uuid } from "@/lib/id";
import { baseMime, NOTE_AUDIO_BUCKET, NOTE_AUDIO_MAX_BYTES, noteAudioPath, SIGNED_URL_SEC } from "../lib/noteAudio";

type Bucket = {
  upload(p: string, f: Blob, o: object): Promise<{ error: unknown }>;
  createSignedUrl(p: string, sec: number): Promise<{ data: { signedUrl: string } | null }>;
  remove(p: string[]): Promise<{ error: unknown }>;
};
type Client = { storage: { from(b: string): Bucket } };
const clientOf = (repo: Repo) => (repo.kind === "local" ? null : ((repo as unknown as { client?: Client }).client ?? null));

export interface Recorder {
  stop(): Promise<Blob | null>;
  cancel(): void;
}

/** starts recording the microphone; null when the browser can't (the note still saves as text) */
export async function startRecorder(maxSec: number): Promise<Recorder | null> {
  if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices) return null;
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    return null;
  }
  const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"].find((m) => MediaRecorder.isTypeSupported?.(m)) ?? "";
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 24_000 } : undefined);
  const parts: Blob[] = [];
  let size = 0;
  rec.ondataavailable = (e) => {
    if (e.data.size && size + e.data.size <= NOTE_AUDIO_MAX_BYTES) {
      parts.push(e.data);
      size += e.data.size;
    }
  };
  const end = () => stream.getTracks().forEach((t) => t.stop());
  const timer = setTimeout(() => rec.state === "recording" && rec.stop(), Math.max(5, maxSec) * 1000);
  rec.start(1000);
  return {
    stop: () =>
      new Promise<Blob | null>((ok) => {
        clearTimeout(timer);
        const done = () => {
          end();
          ok(parts.length ? new Blob(parts, { type: (rec.mimeType || mime || "audio/webm").split(";")[0] }) : null);
        };
        if (rec.state === "inactive") return done();
        rec.onstop = done;
        rec.stop();
      }),
    cancel: () => {
      clearTimeout(timer);
      if (rec.state !== "inactive") rec.stop();
      end();
    },
  };
}

const toDataUrl = (b: Blob) => new Promise<string>((r) => { const fr = new FileReader(); fr.onload = () => r(String(fr.result)); fr.readAsDataURL(b); });

/** stores the audio; returns the path to save in voice_notes.audio_path (data URL on the demo copy) */
export async function uploadNoteAudio(repo: Repo, restaurantId: string, blob: Blob): Promise<{ path: string } | { error: string }> {
  const mime = baseMime(blob.type);
  if (!mime) return { error: "unsupported_audio" };
  const c = clientOf(repo);
  if (!c) return { path: await toDataUrl(new Blob([blob], { type: mime })) };
  const path = noteAudioPath(restaurantId, uuid(), mime);
  if (!path) return { error: "bad_path" };
  const { error } = await c.storage.from(NOTE_AUDIO_BUCKET).upload(path, blob, { contentType: mime, upsert: false });
  return error ? { error: "upload_failed" } : { path };
}

const signed = new Map<string, { url: string; until: number }>();
/** a short-lived link to play the audio (never a public URL) */
export async function noteAudioUrl(repo: Repo, path: string | null): Promise<string | null> {
  if (!path) return null;
  if (path.startsWith("data:audio/")) return path;
  const hit = signed.get(path);
  if (hit && hit.until > Date.now()) return hit.url;
  const c = clientOf(repo);
  if (!c) return null;
  const { data } = await c.storage.from(NOTE_AUDIO_BUCKET).createSignedUrl(path, SIGNED_URL_SEC);
  if (!data?.signedUrl) return null;
  signed.set(path, { url: data.signedUrl, until: Date.now() + (SIGNED_URL_SEC - 60) * 1000 });
  return data.signedUrl;
}

export async function removeNoteAudio(repo: Repo, path: string | null): Promise<void> {
  if (!path || path.startsWith("data:")) return;
  signed.delete(path);
  const c = clientOf(repo);
  if (c) await c.storage.from(NOTE_AUDIO_BUCKET).remove([path]).catch(() => undefined);
}
