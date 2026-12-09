/**
 * DatePicker + PeriodPicker (after Planet CRM's date-time-picker / period-picker), Sufra-styled and RTL-first.
 * Dates are plain "YYYY-MM-DD" strings (local calendar days — no UTC surprises). The week starts on Saturday (Egypt).
 *
 *   <DatePicker value={day} onChange={setDay} />
 *   <PeriodPicker value={{ from, to }} onChange={setRange} />      // presets: today, yesterday, this week, this month, 7/30 days
 */
import { useMemo, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/cn";
import { useT } from "@/i18n/i18n";
import { Popover } from "./Popover";

const AR_MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const EN_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const AR_DAYS = ["س", "ح", "ن", "ث", "ر", "خ", "ج"]; // Sat..Fri
const EN_DAYS = ["Sa", "Su", "Mo", "Tu", "We", "Th", "Fr"];

const pad = (n: number) => String(n).padStart(2, "0");
export const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseDay = (s: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || "");
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(NaN);
};
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

export interface DayRange {
  from: string;
  to: string;
}

/** the presets, relative to `today` (pure; tested) */
export function periodPresets(today: Date = new Date()) {
  const t = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const dow = (t.getDay() + 1) % 7; // Saturday = 0
  return {
    today: { from: isoDay(t), to: isoDay(t) },
    yesterday: { from: isoDay(addDays(t, -1)), to: isoDay(addDays(t, -1)) },
    week: { from: isoDay(addDays(t, -dow)), to: isoDay(t) },
    month: { from: isoDay(new Date(t.getFullYear(), t.getMonth(), 1)), to: isoDay(t) },
    last7: { from: isoDay(addDays(t, -6)), to: isoDay(t) },
    last30: { from: isoDay(addDays(t, -29)), to: isoDay(t) },
    lastMonth: { from: isoDay(new Date(t.getFullYear(), t.getMonth() - 1, 1)), to: isoDay(new Date(t.getFullYear(), t.getMonth(), 0)) },
  } satisfies Record<string, DayRange>;
}

export function formatDay(s: string, lang: "ar" | "en") {
  const d = parseDay(s);
  if (Number.isNaN(+d)) return "—";
  return `${d.getDate()} ${(lang === "ar" ? AR_MONTHS : EN_MONTHS)[d.getMonth()]}${d.getFullYear() !== new Date().getFullYear() ? ` ${d.getFullYear()}` : ""}`;
}

function MonthGrid({ month, onMonth, isSel, inRange, onPick, min, max }: { month: Date; onMonth: (d: Date) => void; isSel: (s: string) => boolean; inRange?: (s: string) => boolean; onPick: (s: string) => void; min?: string; max?: string }) {
  const { lang, dir } = useT();
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const lead = (first.getDay() + 1) % 7;
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => isoDay(new Date(month.getFullYear(), month.getMonth(), i + 1)))];
  const today = isoDay(new Date());
  const Prev = dir === "rtl" ? ChevronRight : ChevronLeft;
  const Next = dir === "rtl" ? ChevronLeft : ChevronRight;
  return (
    <div className="w-[268px] p-1.5" data-own-arrows>
      <div className="mb-1.5 flex items-center justify-between">
        <button type="button" aria-label="‹" className="grid size-8 place-items-center rounded-lg hover:bg-surface-3" onClick={() => onMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>
          <Prev className="size-4" />
        </button>
        <p className="text-[14px] font-bold">
          {(lang === "ar" ? AR_MONTHS : EN_MONTHS)[month.getMonth()]} <span className="num">{month.getFullYear()}</span>
        </p>
        <button type="button" aria-label="›" className="grid size-8 place-items-center rounded-lg hover:bg-surface-3" onClick={() => onMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>
          <Next className="size-4" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-0.5 text-center text-[11.5px] font-semibold text-faint">
        {(lang === "ar" ? AR_DAYS : EN_DAYS).map((d) => (
          <span key={d} className="py-1">{d}</span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-0.5">
        {cells.map((c, i) =>
          c ? (
            <button
              key={c}
              type="button"
              disabled={(!!min && c < min) || (!!max && c > max)}
              onClick={() => onPick(c)}
              aria-pressed={isSel(c)}
              className={cn(
                "num grid h-9 place-items-center rounded-lg text-[13px] transition-colors disabled:opacity-30",
                isSel(c) ? "bg-primary font-bold text-primary-ink" : inRange?.(c) ? "bg-primary-soft text-primary" : "hover:bg-surface-3",
                c === today && !isSel(c) && "ring-1 ring-brass/60",
              )}
            >
              {+c.slice(8)}
            </button>
          ) : (
            <span key={`e${i}`} />
          ),
        )}
      </div>
    </div>
  );
}

const triggerCls = "sf-press inline-flex h-11 items-center gap-2 rounded-xl border border-line bg-surface px-3.5 text-[14px] font-semibold text-ink hover:border-line-strong";

export function DatePicker({ value, onChange, min, max, placeholder, className, size = "md" }: { value: string | null; onChange: (v: string) => void; min?: string; max?: string; placeholder?: string; className?: string; size?: "sm" | "md" }) {
  const { lang, L } = useT();
  const [month, setMonth] = useState(() => (value ? parseDay(value) : new Date()));
  return (
    <Popover
      width="w-auto"
      trigger={({ props }) => (
        <button type="button" {...props} className={cn(triggerCls, size === "sm" && "h-9 rounded-[10px] text-[13.5px]", className)}>
          <CalendarDays className="size-4 text-muted" aria-hidden />
          <span>{value ? formatDay(value, lang) : (placeholder ?? L("اختار يوم", "Pick a day"))}</span>
        </button>
      )}
    >
      {(close) => (
        <MonthGrid month={month} onMonth={setMonth} isSel={(s) => s === value} min={min} max={max} onPick={(s) => (onChange(s), close())} />
      )}
    </Popover>
  );
}

export function PeriodPicker({ value, onChange, className, size = "md", presets = ["today", "yesterday", "week", "month", "last7", "last30", "lastMonth"] }: {
  value: DayRange;
  onChange: (v: DayRange) => void;
  className?: string;
  size?: "sm" | "md";
  presets?: (keyof ReturnType<typeof periodPresets>)[];
}) {
  const { lang, L } = useT();
  const P = useMemo(() => periodPresets(), []);
  const NAMES: Record<keyof typeof P, string> = { today: L("النهارده", "Today"), yesterday: L("امبارح", "Yesterday"), week: L("الأسبوع ده", "This week"), month: L("الشهر ده", "This month"), last7: L("آخر ٧ أيام", "Last 7 days"), last30: L("آخر ٣٠ يوم", "Last 30 days"), lastMonth: L("الشهر اللي فات", "Last month") };
  const active = presets.find((k) => P[k].from === value.from && P[k].to === value.to);
  const [month, setMonth] = useState(() => parseDay(value.from));
  const [draft, setDraft] = useState<string | null>(null);
  const label = active ? NAMES[active] : value.from === value.to ? formatDay(value.from, lang) : `${formatDay(value.from, lang)} – ${formatDay(value.to, lang)}`;
  return (
    <Popover
      width="w-auto"
      trigger={({ props }) => (
        <button type="button" {...props} className={cn(triggerCls, size === "sm" && "h-9 rounded-[10px] text-[13.5px]", className)}>
          <CalendarDays className="size-4 text-muted" aria-hidden />
          <span className="truncate">{label}</span>
        </button>
      )}
    >
      {(close) => (
        <div className="flex flex-col gap-1 sm:flex-row">
          <div className="grid grid-cols-2 gap-1 p-1 sm:w-36 sm:grid-cols-1">
            {presets.map((k) => (
              <button key={k} type="button" onClick={() => (onChange(P[k]), close())} className={cn("rounded-lg px-2.5 py-2 text-start text-[13px] font-semibold", active === k ? "bg-primary-soft text-primary" : "hover:bg-surface-3")}>
                {NAMES[k]}
              </button>
            ))}
          </div>
          <div className="border-line sm:border-s">
            <MonthGrid
              month={month}
              onMonth={setMonth}
              isSel={(s) => (draft ? s === draft : s === value.from || s === value.to)}
              inRange={(s) => !draft && s > value.from && s < value.to}
              onPick={(s) => {
                if (!draft) return setDraft(s);
                const [from, to] = draft <= s ? [draft, s] : [s, draft];
                setDraft(null);
                onChange({ from, to });
                close();
              }}
            />
            <p className="px-3 pb-2 text-[11.5px] text-muted">{draft ? L("اختار يوم النهاية", "Pick the end day") : L("اختار يوم البداية", "Pick the start day")}</p>
          </div>
        </div>
      )}
    </Popover>
  );
}
