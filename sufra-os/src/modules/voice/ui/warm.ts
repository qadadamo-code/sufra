/**
 * TTS cache pre-warm from the staff app (spec 1.6): builds exactly the lines guests will hear (speakableItem with the
 * restaurant's dialects and reading options) and asks /api/voice-warm to generate the ones whose text changed.
 * Triggered after a menu change (debounced) and by the «جهّز الصوت» button in voice settings.
 */
import type { Repo } from "@/data/repo";
import type { Dialect, VoiceSettings } from "@/data/voiceTypes";
import { GuestService } from "@/modules/guest/api/service";
import { fromGuestMenu } from "../lib/menuMatch";
import { voiceSettingsOf } from "../lib/settings";
import { speakableItem } from "../lib/tts";

export type WarmResult =
  | { status: "done"; generated: number; unchanged: number; failed: number; total: number }
  | { status: "off" | "local" }
  | { status: "needs"; needs: string[] }
  | { status: "error"; error: string };

type AuthClient = { auth?: { getSession(): Promise<{ data: { session: { access_token: string } | null } }> } };

/** the dialects guests can get: the default plus branch overrides */
export const warmDialects = (v: VoiceSettings): Dialect[] => [...new Set([v.dialect, ...Object.values(v.dialectByBranch)])];

export async function warmMenuTts(repo: Repo, p: { restaurantId: string; slug: string; settings: VoiceSettings; onProgress?: (done: number, total: number) => void }): Promise<WarmResult> {
  if (p.settings.ttsProvider !== "server") return { status: "off" };
  if (repo.kind === "local") return { status: "local" };
  const client = (repo as unknown as { client?: AuthClient }).client;
  const token = client?.auth ? (await client.auth.getSession()).data.session?.access_token : null;
  if (!token) return { status: "error", error: "no_session" };
  const menu = await new GuestService(repo).menu(p.slug).catch(() => null);
  if (!menu) return { status: "error", error: "no_menu" };
  const vm = fromGuestMenu(menu);
  let generated = 0;
  let unchanged = 0;
  let failed = 0;
  let total = 0;
  for (const dialect of warmDialects(p.settings)) {
    const items = vm.items
      .map((i) => ({ itemId: i.id, text: speakableItem(i, vm.currency, { dialect, readPrices: p.settings.menu.readPrices, readDescriptions: p.settings.menu.readDescriptions, readAllergens: p.settings.menu.readAllergens }) }))
      .filter((i) => i.text && i.text.length <= 600);
    total += items.length;
    for (let round = 0; round < 20; round++) {
      let res: Response;
      try {
        res = await fetch("/api/voice-warm", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
          body: JSON.stringify({ restaurantId: p.restaurantId, dialect, voiceId: p.settings.serverVoiceId || undefined, rate: p.settings.rate, items }),
        });
      } catch {
        return { status: "error", error: "unreachable" };
      }
      const j = (await res.json().catch(() => ({}))) as { needs?: string[]; error?: string; generated?: number; unchanged?: number; failed?: number; remaining?: number };
      if (res.status === 501) return { status: "needs", needs: j.needs ?? ["ELEVENLABS_API_KEY"] };
      if (!res.ok) return { status: "error", error: j.error ?? `http_${res.status}` };
      generated += j.generated ?? 0;
      failed += j.failed ?? 0;
      if (round === 0) unchanged += j.unchanged ?? 0;
      p.onProgress?.(generated + unchanged, total);
      if (!j.remaining || !j.generated) break;
    }
  }
  return { status: "done", generated, unchanged, failed, total };
}

let timer: ReturnType<typeof setTimeout> | null = null;

/** after a menu edit: warm once things settle (20 s debounce); silent, never blocks the editor */
export function scheduleTtsWarm(repo: Repo, restaurantId: string | null | undefined, slug: string | null | undefined, delayMs = 20_000): void {
  if (!restaurantId || !slug || repo.kind === "local") return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void (async () => {
      const row = (await repo.list("settings", { where: { restaurantId } }))[0] as { voice?: unknown } | undefined;
      const settings = voiceSettingsOf(row);
      if (settings.ttsProvider === "server") await warmMenuTts(repo, { restaurantId, slug, settings });
    })().catch(() => undefined);
  }, delayMs);
}
