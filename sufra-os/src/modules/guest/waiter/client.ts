/**
 * Client side of the smart waiter: owner settings → rules, and one ask() that talks to /api/ai-waiter and falls back
 * to the local, menu-only waiter on 501 (no key), busy, network errors or anything unexpected. Pure apart from fetch.
 */
import type { AiWaiterSettings } from "../../../data/guestTypes";
import { localAnswer } from "./fallback";
import { ERR_MSG, parseRules, validateSuggestions, type L2, type WaiterReply, type WaiterRequest, type WaiterRules } from "./protocol";

export const WAITER_ENDPOINT = "/api/ai-waiter";

export function rulesFromSettings(w: AiWaiterSettings): WaiterRules {
  return parseRules({
    upsell: w.upsell,
    maxUpsell: w.maxUpsellPerReply,
    promoted: w.promotedItemIds,
    excluded: w.excludedItemIds,
    disclaimer: w.allergenDisclaimer,
    services: w.serviceActions,
    tone: w.tone,
    budgetHelper: w.budgetHelper,
    houseNote: w.houseNote,
  });
}

/** the waiter is shown on this page? */
export function waiterOn(w: AiWaiterSettings, mode: "table" | "online"): boolean {
  return w.enabled && (mode === "table" ? w.onTable : w.onOnline);
}

export interface AskResult {
  reply: WaiterReply;
  /** a short notice to show once (e.g. "answering from the menu") */
  notice: L2 | null;
}

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ status: number; json(): Promise<unknown> }>;

export async function askWaiter(req: WaiterRequest, fetchFn: FetchLike, signal?: AbortSignal): Promise<AskResult> {
  const local = (notice: L2 | null): AskResult => ({ reply: localAnswer({ messages: req.messages, lang: req.lang, menu: req.menu, context: req.context }), notice });
  let res: { status: number; json(): Promise<unknown> };
  try {
    res = await fetchFn(WAITER_ENDPOINT, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(req), signal });
  } catch {
    return local(ERR_MSG.ai_error);
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* not JSON (e.g. dev server without the function) */
  }
  const b = body as Partial<WaiterReply> & { error?: keyof typeof ERR_MSG };
  if (res.status === 200 && b?.ok === true && typeof b.reply === "string") {
    // never trust the wire: re-validate suggestions against the menu and the owner's rules
    const suggestions = validateSuggestions(b.suggestions ?? [], req.menu, req.context.mode, req.context.rules);
    const itemIds = Array.isArray(b.itemIds) ? b.itemIds.filter((id): id is string => typeof id === "string" && req.menu.items.some((i) => i.id === id)).slice(0, 6) : [];
    return { reply: { ok: true, reply: b.reply.slice(0, 1400), suggestions, itemIds, source: "ai", model: typeof b.model === "string" ? b.model : undefined }, notice: null };
  }
  if (res.status === 422 || b?.error === "refusal") {
    const msg = ERR_MSG.refusal[req.lang];
    return { reply: { ok: true, reply: msg, suggestions: [], itemIds: [], source: "local" }, notice: null };
  }
  if (res.status === 429) return { reply: { ok: true, reply: ERR_MSG.rate_limited[req.lang], suggestions: [], itemIds: [], source: "local" }, notice: null };
  if (res.status === 501) return local(ERR_MSG.no_key);
  return local(res.status === 503 ? ERR_MSG.ai_busy : ERR_MSG.ai_error);
}
