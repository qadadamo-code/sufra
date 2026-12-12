/**
 * «Keep audio» for manager voice notes (spec 3.8, setting staff.notesKeepAudio + notesAudioRetentionDays).
 * Audio lives in the private bucket "voice-notes" at <restaurant_id>/<note_id>.<ext>; it is played through short-lived
 * signed URLs and deleted after the retention days (server schedule api/voice-cron.ts; the demo copy purges in the page).
 * The database trigger in 0113 drops the path when the setting is off and stamps audio_expires_at.
 */
export const NOTE_AUDIO_BUCKET = "voice-notes";
export const NOTE_AUDIO_MAX_BYTES = 2_000_000;
/** signed playback links live 10 minutes */
export const SIGNED_URL_SEC = 600;

const EXT: Record<string, string> = { "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/mpeg": "mp3", "audio/aac": "aac" };

/** the base mime ("audio/webm;codecs=opus" → "audio/webm"); null when the bucket would refuse it */
export function baseMime(mime: string): string | null {
  const m = (mime || "").split(";")[0].trim().toLowerCase();
  return EXT[m] ? m : null;
}

export function noteAudioPath(restaurantId: string, noteId: string, mime: string): string | null {
  const m = baseMime(mime);
  if (!m || !/^[0-9a-f-]{8,64}$/i.test(restaurantId) || !/^[0-9a-zA-Z_-]{4,64}$/.test(noteId)) return null;
  return `${restaurantId}/${noteId}.${EXT[m]}`;
}

export const clampRetention = (days: number) => (Number.isFinite(days) ? Math.min(90, Math.max(1, Math.round(days))) : 14);

export function audioExpiresAt(fromIso: string, days: number): string {
  return new Date(Date.parse(fromIso) + clampRetention(days) * 86_400_000).toISOString();
}

export function isAudioExpired(note: { audioPath: string | null; audioExpiresAt?: string | null; createdAt: string }, now: number, days: number): boolean {
  if (!note.audioPath) return false;
  const until = note.audioExpiresAt ? Date.parse(note.audioExpiresAt) : Date.parse(audioExpiresAt(note.createdAt, days));
  return Number.isFinite(until) && until <= now;
}

/** may this recording be kept? (setting on, real audio, not too big) */
export function canKeep(keep: boolean, blob: { size: number; type: string } | null): boolean {
  return !!(keep && blob && blob.size > 200 && blob.size <= NOTE_AUDIO_MAX_BYTES && baseMime(blob.type));
}
