/** Money helpers for the back office. Every amount is an integer number of piastres (1 EGP = 100 pt). */
import type { Pt } from "@/data/backOfficeTypes";

/** round half away from zero to a whole piastre */
export const roundPt = (x: number): Pt => (x < 0 ? -Math.round(-x) : Math.round(x));
export const egp = (n: number): Pt => roundPt(n * 100);
export const sumPt = (xs: readonly number[]): Pt => xs.reduce((a, b) => a + b, 0);
export const pct = (part: number, whole: number) => (whole === 0 ? 0 : (part / whole) * 100);
export const round2 = (x: number) => Math.round(x * 100) / 100;

/** 12,345.50 ج.م — Arabic-friendly display (Latin digits, as the rest of Sufra) */
export function fmtEgp(p: Pt, opts: { sign?: boolean; currency?: boolean } = {}): string {
  const neg = p < 0;
  const abs = Math.abs(p);
  const whole = Math.floor(abs / 100).toLocaleString("en-US");
  const frac = String(abs % 100).padStart(2, "0");
  const s = `${neg ? "-" : opts.sign && p > 0 ? "+" : ""}${whole}.${frac}`;
  return opts.currency === false ? s : `${s} ج.م`;
}

/**
 * Split `total` over `weights` so the parts add up exactly (largest-remainder method).
 * Used for cost-centre allocation and splitting a shared bill across branches.
 */
export function allocate(total: Pt, weights: readonly number[]): Pt[] {
  const w = weights.map((x) => Math.max(0, x));
  const sw = w.reduce((a, b) => a + b, 0);
  if (sw === 0 || weights.length === 0) return weights.map((_, i) => (i === 0 ? total : 0));
  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  const raw = w.map((x) => (abs * x) / sw);
  const floor = raw.map(Math.floor);
  let left = abs - floor.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, rem: r - Math.floor(r) })).sort((a, b) => b.rem - a.rem || a.i - b.i);
  for (const o of order) {
    if (left <= 0) break;
    floor[o.i] += 1;
    left -= 1;
  }
  return floor.map((x) => x * sign);
}

/** days between two YYYY-MM-DD (or ISO) dates, b − a */
export function daysBetween(a: string, b: string): number {
  const d = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  return Math.round((d(b) - d(a)) / 86_400_000);
}
export const addDays = (day: string, n: number): string => {
  const t = Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) + n * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
};
export const monthOf = (day: string) => day.slice(0, 7);

/** mean and (sample) standard deviation */
export function stats(xs: readonly number[]): { mean: number; sd: number } {
  if (!xs.length) return { mean: 0, sd: 0 };
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  if (xs.length < 2) return { mean, sd: 0 };
  const v = xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1);
  return { mean, sd: Math.sqrt(v) };
}
