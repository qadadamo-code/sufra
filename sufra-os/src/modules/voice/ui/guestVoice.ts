/**
 * Guest pages read the restaurant's real voice settings through guest_voice_settings (0113; non-sensitive allow-list,
 * branch dialect for the table) and fall back to currency defaults when the restaurant never saved any, the call fails,
 * or the app runs on the demo copy. One request per slug+table per page load (the speak buttons share it).
 * Session logging: counts/intents through guest_voice_log (rate-limited server side, throttled on the device).
 */
import { useEffect, useState } from "react";
import type { Repo } from "@/data/repo";
import { useRepo } from "@/data/hooks";
import type { VoiceSettings } from "@/data/voiceTypes";
import { loadJSON, saveJSON } from "@/lib/storage";
import { guestLogPayload, throttle, type GuestSessionStats } from "../lib/guestLog";
import { guestVoiceDefaults, publicVoiceFrom, voiceSettingsOf } from "../lib/settings";

type RpcClient = { rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }> };
const clientOf = (repo: Repo): RpcClient | null => (repo.kind === "local" ? null : ((repo as unknown as { client?: RpcClient }).client ?? null));

const cache = new Map<string, Promise<VoiceSettings>>();

export async function loadGuestVoice(repo: Repo, slug: string, tableCode: string | null, currency: string): Promise<VoiceSettings> {
  const c = clientOf(repo);
  if (!c) {
    // demo copy: the browser holds the rows; read the restaurant's own settings (still only what a guest needs)
    try {
      const r = (await repo.list("restaurants", { where: { slug } }))[0];
      const row = r ? (await repo.list("settings", { where: { restaurantId: r.id } }))[0] : null;
      if (!row || !(row as { voice?: unknown }).voice) return guestVoiceDefaults(currency);
      const v = voiceSettingsOf(row as { voice?: unknown });
      return publicVoiceFrom({ configured: true, ...v }, currency);
    } catch {
      return guestVoiceDefaults(currency);
    }
  }
  try {
    const { data, error } = await c.rpc("guest_voice_settings", { p_slug: slug, p_table_code: tableCode });
    return error ? guestVoiceDefaults(currency) : publicVoiceFrom(data, currency);
  } catch {
    return guestVoiceDefaults(currency);
  }
}

export function useGuestVoiceSettings(slug: string, tableCode: string | null, currency: string): VoiceSettings {
  const repo = useRepo();
  const [v, setV] = useState<VoiceSettings>(() => guestVoiceDefaults(currency));
  useEffect(() => {
    let off = false;
    const k = `${repo.kind}|${slug}|${tableCode ?? ""}|${currency}`;
    let p = cache.get(k);
    if (!p) {
      p = loadGuestVoice(repo, slug, tableCode, currency);
      cache.set(k, p);
    }
    void p.then((x) => !off && setV(x));
    return () => {
      off = true;
    };
  }, [repo, slug, tableCode, currency]);
  return v;
}

const THROTTLE_KEY = "sufra.voice.guestlog";

/** fire-and-forget; never throws, never blocks leaving the page */
export function logGuestSession(repo: Repo, slug: string, tableCode: string | null, stats: GuestSessionStats, allowTranscript: boolean): void {
  const payload = guestLogPayload(stats, allowTranscript);
  if (!payload) return;
  const raw = loadJSON<unknown>(THROTTLE_KEY, []);
  const times = Array.isArray(raw) ? raw.filter((x): x is number => typeof x === "number") : [];
  const t = throttle(times, Date.now());
  saveJSON(THROTTLE_KEY, t.times);
  if (!t.ok) return;
  const c = clientOf(repo);
  if (c) {
    void Promise.resolve(c.rpc("guest_voice_log", { p_slug: slug, p_table_code: tableCode, ...payload })).catch(() => undefined);
    return;
  }
  // demo copy: the browser rows
  void (async () => {
    const r = (await repo.list("restaurants", { where: { slug } }))[0];
    if (!r) return;
    await repo.insert("voiceSessions", { restaurantId: r.id, branchId: null, surface: "guest", mode: payload.p_mode, turns: payload.p_turns, intents: payload.p_intents, ordersPlaced: payload.p_orders, durationSec: payload.p_duration, transcript: payload.p_transcript, audioStored: false });
  })().catch(() => undefined);
}
