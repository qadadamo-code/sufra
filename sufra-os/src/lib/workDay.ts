/**
 * يوم الشغل (Saqr 2026-12-05): اليوم بيبدأ من آخر «إقفال اليوم» وبيخلص بالإقفال اللي بعده، مش الساعة 5 الصبح.
 * كل إقفال متسجل بيحدد يومه بالظبط (من / إلى)؛ أي وقت بعد آخر إقفال تابع لليوم المفتوح.
 * الأيام اللي ما اتقفلتش بترجع للقاعدة القديمة: قبل 5 الصبح بتوقيت القاهرة تابع لليوم اللي قبله.
 */
export interface WorkDay {
  day: string;
  fromAt: string;
  toAt: string;
}

const DAY_STARTS_AT = 5;
let closes: WorkDay[] = [];

/** the closed days of the branch in view (set once from the day-close rows) */
export function setWorkDays(list: WorkDay[]) {
  const byDay = new Map<string, WorkDay>();
  for (const w of list) if (w.day && w.fromAt && w.toAt && !byDay.has(w.day)) byDay.set(w.day, w);
  closes = [...byDay.values()].sort((a, b) => (a.toAt < b.toAt ? -1 : 1));
}
export const workDays = () => closes;

function cairoOffsetMin(d: Date): number {
  const v = new Intl.DateTimeFormat("en-US", { timeZone: "Africa/Cairo", timeZoneName: "shortOffset" }).formatToParts(d).find((p) => p.type === "timeZoneName")?.value ?? "GMT+2";
  const m = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(v);
  return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) : 120;
}
/** "YYYY-MM-DD" + n days */
export function addDay(day: string, n = 1): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}
/** the old fixed rule: Cairo day, the night until 5 AM belongs to the day before */
export function fixedDayOf(t: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date(t - DAY_STARTS_AT * 3_600_000));
}
/** the old fixed range of a day: 5 AM Cairo to 5 AM the next day */
export function fixedRange(day: string): { from: string; to: string } {
  const midnightUtc = Date.parse(`${day}T00:00:00Z`);
  const from = midnightUtc - cairoOffsetMin(new Date(midnightUtc + 12 * 3_600_000)) * 60_000 + DAY_STARTS_AT * 3_600_000;
  return { from: new Date(from).toISOString(), to: new Date(from + 24 * 3_600_000).toISOString() };
}

/** the work day ("YYYY-MM-DD") a moment belongs to */
export function workDayOf(at: number | string | Date = Date.now()): string {
  const t = at instanceof Date ? at.getTime() : typeof at === "string" ? Date.parse(at) : at;
  const iso = new Date(t).toISOString();
  for (const c of closes) if (iso >= c.fromAt && iso < c.toAt) return c.day;
  const last = closes[closes.length - 1];
  const d = fixedDayOf(t);
  if (last && iso >= last.toAt && d <= last.day) return addDay(last.day);
  return d;
}

/** the ISO moments a work day starts and ends at (a closed day: its close; the day after a close starts at that close) */
export function workDayRange(day: string): { from: string; to: string } {
  const c = closes.find((w) => w.day === day);
  if (c) return { from: c.fromAt, to: c.toAt };
  const base = fixedRange(day);
  const prev = closes.find((w) => w.day === addDay(day, -1));
  const last = closes[closes.length - 1];
  const from = prev ? prev.toAt : base.from;
  // the open day after the last close runs at least until now
  const to = last && day > last.day && base.to < from ? new Date(Date.parse(from) + 24 * 3_600_000).toISOString() : base.to;
  return { from, to };
}

/** the moment the open work day started (after the last «إقفال اليوم», else 5 AM Cairo) */
export const workDayStart = (now = Date.now()) => workDayRange(workDayOf(now)).from;
