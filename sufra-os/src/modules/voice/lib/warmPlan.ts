/**
 * TTS cache pre-warm (spec 1.6): which menu lines need new server audio. Import-free so the server
 * (api/_lib/voice-jobs.ts) and the staff page share it. An item is unchanged when the manifest already holds audio for the
 * same item + dialect + voice with the same text hash; only changed or new items are generated, removed ones are dropped.
 */
export interface WarmItem {
  itemId: string;
  text: string;
  hash: string;
}
export interface ManifestRow {
  itemId: string;
  dialect: string;
  voice: string;
  textHash: string;
}

export function planWarm(items: readonly WarmItem[], manifest: readonly ManifestRow[], dialect: string, voice: string, max = 40) {
  const have = new Map(manifest.filter((m) => m.dialect === dialect && m.voice === voice).map((m) => [m.itemId, m.textHash]));
  const seen = new Set<string>();
  const todo: WarmItem[] = [];
  let unchanged = 0;
  for (const it of items) {
    if (!it.itemId || !it.text || seen.has(it.itemId)) continue;
    seen.add(it.itemId);
    if (have.get(it.itemId) === it.hash) unchanged++;
    else todo.push(it);
  }
  const removed = [...have.keys()].filter((id) => !seen.has(id));
  return { generate: todo.slice(0, max), remaining: Math.max(0, todo.length - max), unchanged, removed };
}

/** request body validation for POST /api/voice-warm */
export function validateWarm(raw: unknown): { ok: true; restaurantId: string; dialect: string; voiceId: string; rate: number; items: { itemId: string; text: string }[] } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") return { ok: false, error: "bad_body" };
  const b = raw as Record<string, unknown>;
  const restaurantId = typeof b.restaurantId === "string" && /^[0-9a-f-]{36}$/i.test(b.restaurantId) ? b.restaurantId : "";
  if (!restaurantId) return { ok: false, error: "bad_restaurant" };
  const dialect = ["eg", "lev", "gulf", "msa", "en"].includes(b.dialect as string) ? (b.dialect as string) : "eg";
  const voiceId = typeof b.voiceId === "string" && /^[A-Za-z0-9]{8,40}$/.test(b.voiceId) ? b.voiceId : "";
  const rate = typeof b.rate === "number" && Number.isFinite(b.rate) ? Math.min(1.2, Math.max(0.7, b.rate)) : 1;
  if (!Array.isArray(b.items)) return { ok: false, error: "bad_items" };
  if (b.items.length > 500) return { ok: false, error: "too_many_items" };
  const items: { itemId: string; text: string }[] = [];
  for (const x of b.items) {
    if (!x || typeof x !== "object") continue;
    const { itemId, text } = x as Record<string, unknown>;
    if (typeof itemId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(itemId)) continue;
    if (typeof text !== "string") continue;
    const t = text.replace(/\s+/g, " ").trim();
    if (t && t.length <= 600) items.push({ itemId, text: t });
  }
  return { ok: true, restaurantId, dialect, voiceId, rate, items };
}
