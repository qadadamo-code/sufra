/**
 * Is a scanned item already on the menu? Names are compared after folding Arabic letter variants, emoji, case and
 * punctuation (the same `norm` the Bonbell import uses), then by bigram similarity so «شاورما فراخ» finds «شاورمة فراخ»
 * and "Chicken Shawarma Sandwich" finds "Chicken shawarma sandwitch". Pure: tested in dedupe.test.ts.
 */
import { norm } from "../bonbell";

export interface NamedRow { id: string; name: { ar: string; en: string }; price?: number }
export interface DupHit { id: string; score: number; by: "exact" | "similar" }

/** small spelling variations that mean the same dish */
const fold = (s: string) =>
  norm(s)
    .replace(/(^| )ال/g, "$1") // ال التعريف
    .replace(/\b(sandwich|sandwitch|sandwish)\b/g, "sandwich")
    .replace(/ساندوتش|سندوتش|ساندويتش|سندويتش|ساندويش/g, "ساندوتش")
    .replace(/شاورمه/g, "شاورما")
    .replace(/\s+/g, " ")
    .trim();

const bigrams = (s: string) => {
  const t = s.replace(/ /g, "");
  const out = new Map<string, number>();
  for (let i = 0; i < t.length - 1; i++) out.set(t.slice(i, i + 2), (out.get(t.slice(i, i + 2)) ?? 0) + 1);
  return out;
};

/** Sørensen–Dice on letter pairs: 1 = same, 0 = nothing in common */
export function similarity(a: string, b: string): number {
  const x = fold(a);
  const y = fold(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.replace(/ /g, "").length < 2 || y.replace(/ /g, "").length < 2) return 0;
  const A = bigrams(x);
  const B = bigrams(y);
  let both = 0;
  let total = 0;
  for (const [k, n] of A) {
    both += Math.min(n, B.get(k) ?? 0);
    total += n;
  }
  for (const n of B.values()) total += n;
  return total ? (2 * both) / total : 0;
}

export const SIMILAR_AT = 0.86;

/** the best existing row for a scanned name (exact fold first, then similar ≥ SIMILAR_AT), or null */
export function findDuplicate(name: { ar: string; en: string }, rows: NamedRow[], taken: Set<string> = new Set()): DupHit | null {
  const ar = fold(name.ar);
  const en = fold(name.en);
  let best: DupHit | null = null;
  for (const r of rows) {
    if (taken.has(r.id)) continue;
    if ((ar && fold(r.name.ar) === ar) || (en && fold(r.name.en) === en)) return { id: r.id, score: 1, by: "exact" };
    const s = Math.max(ar ? similarity(name.ar, r.name.ar) : 0, en ? similarity(name.en, r.name.en) : 0);
    if (s >= SIMILAR_AT && (!best || s > best.score)) best = { id: r.id, score: Math.round(s * 100) / 100, by: "similar" };
  }
  return best;
}

/** items that appear twice in the scan itself (same page read twice, or two photos overlapping): index → first index */
export function repeatsInScan(names: { ar: string; en: string }[]): Map<number, number> {
  const seen = new Map<string, number>();
  const out = new Map<number, number>();
  names.forEach((n, i) => {
    const k = fold(n.ar) || fold(n.en);
    if (!k) return;
    const first = seen.get(k);
    if (first === undefined) seen.set(k, i);
    else out.set(i, first);
  });
  return out;
}
