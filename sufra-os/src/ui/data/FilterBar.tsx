/**
 * FilterBar + Linear-style filter tokens (after Planet CRM's finance FilterBar, ui/filters.tsx and filter-token-bar.tsx).
 *
 *   [🔍 search……] [◉ Status | is | Late ▾ | ✕] [▤ Tier | is any of | Gold, Silver ▾ | ✕] [+ Filter] [Clear]      12 results
 *
 *  • An active filter is a split token: field · operator · value(s) · ✕. The value part opens its own list (checkboxes for a
 *    multi field, a search box when the list is long). ✕ removes that filter only.
 *  • "+ Filter" opens a command menu: type to find a field → pick values. Keyboard: ↑↓ ↵, Esc steps back.
 *  • Everything is controlled by the page (search, values): the filtering logic stays in the page; this only draws.
 *  • `children` go next to the search (quick controls: a PeriodPicker, a Segmented…); `trailing` goes to the end (count, export).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, ListFilter, Plus, Search, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { useT } from "@/i18n/i18n";
import { searchScore } from "@/lib/search";
import { Popover } from "../Popover";
import { TONE_DOT, type Tone } from "./tones";

export interface FilterOption {
  value: string;
  label: string;
  tone?: Tone;
  count?: number;
  icon?: ReactNode;
}
export interface FilterField {
  key: string;
  label: string;
  icon?: ReactNode;
  /** several values at once (is any of) */
  multi?: boolean;
  options: FilterOption[];
}
export type FilterValues = Record<string, string | string[] | undefined>;

/** focus once the floating panel is visible (it is hidden for a frame while it measures itself) */
function useLateFocus<T extends HTMLElement>(on = true) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!on) return;
    const t = setTimeout(() => ref.current?.focus({ preventScroll: true }), 40);
    return () => clearTimeout(t);
  }, [on]);
  return ref;
}

function LateInput({ value, onChange, onKeyDown, placeholder }: { value: string; onChange: (v: string) => void; onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void; placeholder: string }) {
  const r = useLateFocus<HTMLInputElement>();
  return <input ref={r} value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} placeholder={placeholder} className="h-9 w-full rounded-lg border border-line bg-surface-2 ps-9 pe-2 text-[13.5px] outline-none focus:border-primary" />;
}

const asList = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []);
/** how many filters are on (pure) */
export const activeFilterCount = (fields: FilterField[], values: FilterValues) => fields.filter((f) => asList(values[f.key]).length > 0).length;

function OptionList({ field, selected, onPick, autoFocus = true }: { field: FilterField; selected: string[]; onPick: (v: string) => void; autoFocus?: boolean }) {
  const { L } = useT();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const list = useMemo(() => (q.trim() ? field.options.filter((o) => searchScore(q, o.label) > 0) : field.options), [q, field.options]);
  const long = field.options.length > 7;
  const inputRef = useLateFocus<HTMLInputElement>(autoFocus && long);
  return (
    <div className="grid gap-1" role="listbox" aria-multiselectable={field.multi || undefined} aria-label={field.label}>
      {long ? (
        <div className="relative px-1 pt-1">
          <Search className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-faint" aria-hidden />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => (setQ(e.target.value), setSel(0))}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") (e.preventDefault(), setSel((s) => Math.min(list.length - 1, s + 1)));
              else if (e.key === "ArrowUp") (e.preventDefault(), setSel((s) => Math.max(0, s - 1)));
              else if (e.key === "Enter" && list[sel]) (e.preventDefault(), onPick(list[sel].value));
            }}
            placeholder={L("دوّر…", "Search…")}
            className="h-9 w-full rounded-lg border border-line bg-surface-2 ps-9 pe-2 text-[13.5px] outline-none focus:border-primary"
          />
        </div>
      ) : null}
      <div className="max-h-72 overflow-y-auto p-0.5 thin-scrollbar">
        {list.map((o, i) => {
          const on = selected.includes(o.value);
          return (
            <button
              key={o.value}
              type="button"
              role="option"
              aria-selected={on}
              onMouseMove={() => setSel(i)}
              onClick={() => onPick(o.value)}
              className={cn("flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-start text-[13.5px]", i === sel && long ? "bg-surface-3" : "hover:bg-surface-3", on && "font-semibold")}
            >
              <span className={cn("grid size-4 shrink-0 place-items-center rounded-[5px] border", on ? "border-primary bg-primary text-primary-ink" : "border-line-strong", !field.multi && "rounded-full")}>{on ? <Check className="size-3" strokeWidth={3} /> : null}</span>
              {o.icon ?? (o.tone ? <span className={cn("size-2 rounded-full", TONE_DOT[o.tone])} aria-hidden /> : null)}
              <span className="min-w-0 flex-1 truncate">{o.label}</span>
              {o.count != null ? <span className="num text-[11.5px] text-faint">{o.count}</span> : null}
            </button>
          );
        })}
        {!list.length ? <p className="px-3 py-4 text-center text-[13px] text-muted">{L("مفيش نتايج", "No matches")}</p> : null}
      </div>
    </div>
  );
}

/** one active filter as a split token */
function Token({ field, values, onChange }: { field: FilterField; values: string[]; onChange: (next: string | string[]) => void }) {
  const { L } = useT();
  const labels = values.map((v) => field.options.find((o) => o.value === v)?.label ?? v);
  const shown = labels.length > 2 ? `${labels.slice(0, 1).join("، ")} +${labels.length - 1}` : labels.join("، ");
  const pick = (v: string) => {
    if (!field.multi) return onChange(values[0] === v ? "" : v);
    onChange(values.includes(v) ? values.filter((x) => x !== v) : [...values, v]);
  };
  return (
    <div className="sf-pop inline-flex h-9 max-w-full items-stretch overflow-hidden rounded-[10px] border border-line bg-surface text-[13px] shadow-sf-sm">
      <span className="inline-flex items-center gap-1.5 px-2.5 font-semibold text-ink-2 [&_svg]:size-3.5">
        {field.icon}
        {field.label}
      </span>
      <span className="inline-flex items-center border-s border-line px-2 text-muted">{field.multi && values.length > 1 ? L("أي من", "is any of") : L("هو", "is")}</span>
      <Popover
        width="w-64"
        trigger={({ props }) => (
          <button type="button" {...props} className="inline-flex min-w-0 items-center gap-1 border-s border-line px-2.5 font-semibold text-ink hover:bg-surface-2">
            <span className="truncate">{shown}</span>
            <ChevronDown className="size-3.5 shrink-0 text-muted" aria-hidden />
          </button>
        )}
      >
        {(close) => <OptionList field={field} selected={values} onPick={(v) => (pick(v), !field.multi && close())} />}
      </Popover>
      <button type="button" aria-label={L(`شيل فلتر ${field.label}`, `Remove ${field.label} filter`)} onClick={() => onChange(field.multi ? [] : "")} className="grid w-8 place-items-center border-s border-line text-muted hover:bg-danger-soft hover:text-danger">
        <X className="size-3.5" />
      </button>
    </div>
  );
}

/** "+ Filter": a command menu — field first, then its values */
function AddFilter({ fields, values, onChange, label }: { fields: FilterField[]; values: FilterValues; onChange: (key: string, next: string | string[]) => void; label?: string }) {
  const { L } = useT();
  const [field, setField] = useState<FilterField | null>(null);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const list = useMemo(() => (q.trim() ? fields.filter((f) => searchScore(q, f.label) > 0 || f.options.some((o) => searchScore(q, o.label) > 0)) : fields), [q, fields]);
  return (
    <Popover
      width="w-72"
      trigger={({ props, open }) => (
        <button
          type="button"
          {...props}
          onClick={() => {
            if (!open) (setField(null), setQ(""), setSel(0));
            props.onClick();
          }}
          className="sf-press inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-dashed border-line-strong px-3 text-[13px] font-semibold text-ink-2 hover:border-primary hover:text-primary"
        >
          {activeFilterCount(fields, values) ? <Plus className="size-4" aria-hidden /> : <ListFilter className="size-4" aria-hidden />}
          {label ?? L("فلتر", "Filter")}
        </button>
      )}
    >
      {(close) =>
        field ? (
          <div className="grid gap-1">
            <button type="button" onClick={() => setField(null)} className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-start text-[12.5px] font-semibold text-muted hover:bg-surface-3">
              <ChevronDown className="size-3.5 rotate-90 rtl:-rotate-90" aria-hidden />
              {field.label}
            </button>
            <OptionList
              field={field}
              selected={asList(values[field.key])}
              onPick={(v) => {
                const cur = asList(values[field.key]);
                if (field.multi) onChange(field.key, cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v]);
                else (onChange(field.key, v), close());
              }}
            />
          </div>
        ) : (
          <div className="grid gap-1">
            <div className="relative px-1 pt-1">
              <Search className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-faint" aria-hidden />
              <LateInput
                value={q}
                onChange={(v) => (setQ(v), setSel(0))}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") (e.preventDefault(), setSel((s) => Math.min(list.length - 1, s + 1)));
                  else if (e.key === "ArrowUp") (e.preventDefault(), setSel((s) => Math.max(0, s - 1)));
                  else if (e.key === "Enter" && list[sel]) (e.preventDefault(), setField(list[sel]));
                }}
                placeholder={L("فلتر بـ…", "Filter by…")}
              />
            </div>
            <div className="max-h-72 overflow-y-auto p-0.5 thin-scrollbar" role="listbox">
              {list.map((f, i) => {
                const n = asList(values[f.key]).length;
                return (
                  <button key={f.key} type="button" role="option" aria-selected={i === sel} onMouseMove={() => setSel(i)} onClick={() => setField(f)} className={cn("flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-start text-[13.5px] [&_svg]:size-4", i === sel ? "bg-surface-3" : "hover:bg-surface-3")}>
                    <span className="text-muted">{f.icon ?? <ListFilter />}</span>
                    <span className="min-w-0 flex-1 truncate font-semibold">{f.label}</span>
                    {n ? <span className="num rounded-full bg-primary-soft px-1.5 text-[11px] font-bold text-primary">{n}</span> : null}
                    <ChevronDown className="size-3.5 -rotate-90 text-faint rtl:rotate-90" aria-hidden />
                  </button>
                );
              })}
            </div>
          </div>
        )
      }
    </Popover>
  );
}

export function FilterBar({ search, onSearch, searchPlaceholder, fields = [], values = {}, onFilterChange, onClear, children, trailing, className, filterLabel }: {
  search?: string;
  onSearch?: (v: string) => void;
  searchPlaceholder?: string;
  fields?: FilterField[];
  values?: FilterValues;
  onFilterChange?: (key: string, next: string | string[]) => void;
  /** clears search + every filter; shown when something is on */
  onClear?: () => void;
  children?: ReactNode;
  trailing?: ReactNode;
  className?: string;
  filterLabel?: string;
}) {
  const { L } = useT();
  const active = fields.filter((f) => asList(values[f.key]).length);
  const set = onFilterChange ?? (() => {});
  const showClear = !!onClear && (!!search?.trim() || active.length > 0);
  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)} role="search">
      {onSearch ? (
        <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-faint" aria-hidden />
          <input
            type="search"
            value={search ?? ""}
            onChange={(e) => onSearch(e.target.value)}
            placeholder={searchPlaceholder ?? L("دوّر…", "Search…")}
            className="h-9 w-full rounded-[10px] border border-line bg-surface ps-9 pe-8 text-[14px] text-ink outline-none transition-[border-color,box-shadow] placeholder:text-faint focus:border-primary focus:shadow-[var(--sf-glow)] [&::-webkit-search-cancel-button]:hidden"
          />
          {search ? (
            <button type="button" onClick={() => onSearch("")} aria-label={L("امسح البحث", "Clear search")} className="absolute end-2 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-md text-faint hover:text-ink">
              <X className="size-3.5" />
            </button>
          ) : null}
        </div>
      ) : null}
      {children}
      {active.map((f) => (
        <Token key={f.key} field={f} values={asList(values[f.key])} onChange={(n) => set(f.key, n)} />
      ))}
      {fields.length ? <AddFilter fields={fields} values={values} onChange={set} label={filterLabel} /> : null}
      {showClear ? (
        <button type="button" onClick={onClear} className="h-9 rounded-[10px] px-2.5 text-[13px] font-semibold text-muted hover:bg-surface-3 hover:text-ink">
          {L("امسح الكل", "Clear all")}
        </button>
      ) : null}
      {trailing ? <div className="ms-auto flex items-center gap-2 text-[13px] text-muted">{trailing}</div> : null}
    </div>
  );
}
