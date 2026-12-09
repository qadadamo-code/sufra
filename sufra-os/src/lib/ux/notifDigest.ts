/**
 * Merged notifications — one updated row instead of one per event (after Planet CRM's lib/notifDigest.ts).
 *
 * A notification may carry a group key (`group`). When a new one arrives with the same key while the group was updated within
 * the sliding window, no new row is added: the group's row is replaced by an updated copy — the count goes up, the new line is
 * added to its list, who-did-it is collected, and its time moves forward («٣ طلبات جاهزة — ترابيزة ٤ و٧»).
 * The same text inside `DUP_MS` is a double fire, not a second event: it is folded without counting.
 * A merge never re-alerts (sound/vibration is for the first only): that is the calm.
 *
 * Pure: tested in notifCalm.test.ts.
 */

export const DIGEST_WINDOW_MS = 30_000;
export const DUP_MS = 1_500;
const MAX_LINES = 6;

export interface DigestItem {
  id: number | string;
  group?: string;
  /** the line this event adds (defaults to its title as text) */
  line?: string;
  who?: string;
  /** ms */
  at: number;
  /** merged count */
  count?: number;
  lines?: string[];
  whoList?: string[];
  firstAt?: number;
}

export type MergeResult<T> = { kind: "new"; list: T[]; item: T } | { kind: "merged"; list: T[]; item: T } | { kind: "dup"; list: T[]; item: T };

/**
 * Add `incoming` to `list`. Merges into the newest item with the same group updated within `windowMs`.
 * Returns the new list (the merged item moves to the end — newest) and what happened.
 */
export function mergeNotif<T extends DigestItem>(list: T[], incoming: T, windowMs = DIGEST_WINDOW_MS): MergeResult<T> {
  if (incoming.group) {
    for (let i = list.length - 1; i >= 0; i--) {
      const old = list[i];
      if (old.group !== incoming.group) continue;
      if (incoming.at - old.at > windowMs) break;
      const line = incoming.line ?? "";
      const lastLine = old.lines?.[old.lines.length - 1] ?? old.line ?? "";
      if (incoming.at - old.at <= DUP_MS && line === lastLine) {
        const item = { ...old, at: incoming.at } as T;
        return { kind: "dup", list: [...list.slice(0, i), ...list.slice(i + 1), item], item };
      }
      const count = (old.count ?? 1) + (incoming.count ?? 1);
      const lines = [...(old.lines ?? (old.line ? [old.line] : [])), ...(line ? [line] : [])].slice(-MAX_LINES);
      const whoList = [...new Set([...(old.whoList ?? (old.who ? [old.who] : [])), ...(incoming.who ? [incoming.who] : [])])];
      const item = { ...old, ...incoming, id: old.id, count, lines, whoList, firstAt: old.firstAt ?? old.at } as T;
      return { kind: "merged", list: [...list.slice(0, i), ...list.slice(i + 1), item], item };
    }
  }
  const item = { ...incoming, count: incoming.count ?? 1, lines: incoming.line ? [incoming.line] : [], whoList: incoming.who ? [incoming.who] : [], firstAt: incoming.at } as T;
  return { kind: "new", list: [...list, item], item };
}

const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";
export const arNum = (n: number) => String(Math.max(0, Math.floor(n))).replace(/\d/g, (d) => AR_DIGITS[+d]);

/** «فلان» · «فلان وعلان» · «فلان وعلان و٣ غيرهم» / "A", "A and B", "A, B and 3 others" */
export function whoPhrase(who: string[], lang: "ar" | "en" = "ar"): string {
  const w = who.filter(Boolean);
  if (!w.length) return lang === "ar" ? "الفريق" : "the team";
  if (w.length === 1) return w[0];
  if (w.length === 2) return lang === "ar" ? `${w[0]} و${w[1]}` : `${w[0]} and ${w[1]}`;
  return lang === "ar" ? `${w[0]} و${w[1]} و${arNum(w.length - 2)} غيرهم` : `${w[0]}, ${w[1]} and ${w.length - 2} others`;
}

/** the merged body: newest lines first, then "…and N more" */
export function digestLines(item: Pick<DigestItem, "lines" | "count">, show = 3, lang: "ar" | "en" = "ar"): string[] {
  const lines = [...(item.lines ?? [])].reverse().slice(0, show);
  const n = item.count ?? 1;
  const more = n > lines.length && lines.length ? (lang === "ar" ? `… و${arNum(n - lines.length)} غيرها` : `… and ${n - lines.length} more`) : "";
  return more ? [...lines, more] : lines;
}
