/**
 * DataTable — one table for data screens (after Planet CRM's components/finance/ui/DataTable.tsx).
 *
 *  • Sticky header inside a bounded scroll box, clean rows, amounts `tabular-nums` and aligned to the end.
 *  • Row actions in a last column stuck to the end, so they stay visible when the table scrolls sideways.
 *  • Optional groups (`groups`), each with a foldable header and its totals.
 *  • A toned row (`rowTone`) gets an edge bar on the reading side; every row gets one on hover (src/styles .sf-row).
 *  • On narrow screens it turns into cards (`renderCard`, or a generic card from the columns) — no table to scroll with a finger.
 *  • Sorting: pass `sort` and give columns a `sortKey`; the page sorts, the table only draws.
 *  • Right-click / long-press a row: `rowMenu` (src/lib/ux/ctxMenu).
 *
 * Display only: filtering and sorting stay in the page.
 */
import { Fragment, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp, ChevronsUpDown } from "lucide-react";
import { cn } from "@/lib/cn";
import { useT } from "@/i18n/i18n";
import { ctxProps, type CtxItem } from "@/lib/ux/ctxMenu";
import { EmptyState } from "../EmptyState";
import { Skeleton } from "../Skeleton";
import { ROW_TONE, TONE_DOT, TONE_TEXT, type Tone } from "./tones";

export interface DataColumn<T> {
  key: string;
  header: ReactNode;
  cell: (row: T, index: number) => ReactNode;
  /** `end` = amounts (left in Arabic) */
  align?: "start" | "end" | "center";
  /** makes the header a sort button; passed to `sort.onSort` as is */
  sortKey?: string;
  className?: string;
  headerClassName?: string;
  /** hidden under this width — secondary columns on a small laptop */
  hideBelow?: "md" | "lg" | "xl";
  width?: string;
  /** left out of the generic phone card */
  hideOnCard?: boolean;
}

export interface GroupStat {
  label: ReactNode;
  value: ReactNode;
  tone?: Tone;
}

export interface DataGroup<T> {
  key: string;
  title: ReactNode;
  subtitle?: ReactNode;
  rows: T[];
  stats?: GroupStat[];
  tone?: Tone;
  defaultCollapsed?: boolean;
}

export type SortDir = "asc" | "desc";

const HIDE = { md: "max-md:hidden", lg: "max-lg:hidden", xl: "max-xl:hidden" };
const ALIGN = { start: "text-start", end: "text-end", center: "text-center" };
const BP = {
  sm: { table: "max-sm:hidden", cards: "sm:hidden" },
  md: { table: "max-md:hidden", cards: "md:hidden" },
  lg: { table: "max-lg:hidden", cards: "lg:hidden" },
  never: { table: "", cards: "hidden" },
};

export function GroupHeader({ title, subtitle, count, stats, tone, collapsed, onToggle, className }: { title: ReactNode; subtitle?: ReactNode; count: number; stats?: GroupStat[]; tone?: Tone; collapsed: boolean; onToggle: () => void; className?: string }) {
  return (
    <button type="button" onClick={onToggle} aria-expanded={!collapsed} className={cn("flex w-full flex-wrap items-center gap-x-3 gap-y-1 text-start", className)}>
      <ChevronDown className={cn("size-4 shrink-0 text-muted transition-transform duration-200", collapsed && "-rotate-90 rtl:rotate-90")} aria-hidden />
      {tone ? <span className={cn("size-2 shrink-0 rounded-full", TONE_DOT[tone])} aria-hidden /> : null}
      <span className="min-w-0 text-[13.5px] font-bold text-ink">{title}</span>
      <span className="num rounded-full bg-surface px-2 text-[11.5px] font-bold text-muted">{count}</span>
      {subtitle ? <span className="text-[12px] text-muted">{subtitle}</span> : null}
      {stats?.length ? (
        <span className="ms-auto flex flex-wrap items-center gap-3 text-[12px]">
          {stats.map((s, i) => (
            <span key={i} className="inline-flex items-baseline gap-1">
              <span className="text-faint">{s.label}</span>
              <span className={cn("num font-bold", TONE_TEXT[s.tone ?? "neutral"])}>{s.value}</span>
            </span>
          ))}
        </span>
      ) : null}
    </button>
  );
}

export function DataTable<T>({
  columns,
  rows,
  groups,
  rowKey,
  onRowClick,
  rowActions,
  rowTone,
  rowClassName,
  rowMenu,
  sort,
  footer,
  mobileFooter,
  renderCard,
  empty,
  loading,
  cardBreakpoint = "md",
  maxHeight = "max-h-[72vh]",
  className,
  minWidth = 640,
  selectedKey,
  dense,
  caption,
}: {
  columns: DataColumn<T>[];
  rows?: T[];
  groups?: DataGroup<T>[];
  rowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  rowActions?: (row: T) => ReactNode;
  rowTone?: (row: T) => Tone | undefined | null | false;
  rowClassName?: (row: T) => string | false | null | undefined;
  /** right-click / long-press menu for a row */
  rowMenu?: (row: T) => CtxItem[];
  sort?: { sortKey: string; sortDir: SortDir; onSort: (k: string) => void };
  /** `<tr>` rows in the table foot (totals) */
  footer?: ReactNode;
  mobileFooter?: ReactNode;
  renderCard?: (row: T) => ReactNode;
  empty?: ReactNode;
  loading?: boolean;
  cardBreakpoint?: keyof typeof BP;
  /** Tailwind class for the scroll box height (the sticky header needs one) — "" to drop it */
  maxHeight?: string;
  className?: string;
  minWidth?: number;
  selectedKey?: string | null;
  dense?: boolean;
  caption?: string;
}) {
  const { L } = useT();
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const sections: DataGroup<T>[] = groups ?? [{ key: "__all", title: "", rows: rows ?? [] }];
  const grouped = !!groups;
  const total = sections.reduce((n, g) => n + g.rows.length, 0);
  const colCount = columns.length + (rowActions ? 1 : 0);
  const isCollapsed = (g: DataGroup<T>) => collapsed[g.key] ?? !!g.defaultCollapsed;
  const toggle = (g: DataGroup<T>) => setCollapsed((c) => ({ ...c, [g.key]: !isCollapsed(g) }));

  const head = (c: DataColumn<T>) => {
    const active = sort && c.sortKey && sort.sortKey === c.sortKey;
    const Icon = !active ? ChevronsUpDown : sort!.sortDir === "asc" ? ChevronUp : ChevronDown;
    return (
      <th
        key={c.key}
        scope="col"
        style={{ width: c.width }}
        aria-sort={active ? (sort!.sortDir === "asc" ? "ascending" : "descending") : undefined}
        className={cn("sticky top-0 z-10 whitespace-nowrap border-b border-line bg-surface-2/95 px-3.5 py-2.5 text-[12px] font-semibold text-muted backdrop-blur", ALIGN[c.align ?? "start"], c.hideBelow && HIDE[c.hideBelow], c.headerClassName)}
      >
        {sort && c.sortKey ? (
          <button type="button" onClick={() => sort.onSort(c.sortKey!)} className={cn("inline-flex items-center gap-1 hover:text-ink", active && "text-ink")}>
            {c.header}
            <Icon className={cn("size-3 shrink-0", active ? "opacity-100" : "opacity-40")} aria-hidden />
          </button>
        ) : (
          c.header
        )}
      </th>
    );
  };

  const tableRow = (r: T, i: number) => {
    const k = rowKey(r);
    const tone = rowTone?.(r) || undefined;
    return (
      <tr
        key={k}
        onClick={onRowClick ? () => onRowClick(r) : undefined}
        onKeyDown={onRowClick ? (e) => (e.key === "Enter" || e.key === " ") && e.target === e.currentTarget && (e.preventDefault(), onRowClick(r)) : undefined}
        tabIndex={onRowClick ? 0 : undefined}
        aria-selected={selectedKey != null ? selectedKey === k : undefined}
        data-tone={tone ? ROW_TONE[tone] : undefined}
        {...(rowMenu ? ctxProps(() => rowMenu(r)) : {})}
        className={cn(
          "sf-row group transition-colors hover:bg-surface-2",
          onRowClick && "cursor-pointer focus-visible:bg-surface-2 focus-visible:outline-none",
          tone === "danger" && "bg-danger-soft/40",
          selectedKey === k && "bg-primary-soft/60",
          rowClassName?.(r),
        )}
      >
        {columns.map((c) => (
          <td key={c.key} className={cn("border-b border-line px-3.5 align-middle text-[14px] text-ink-2", dense ? "py-2" : "py-2.5", ALIGN[c.align ?? "start"], c.align === "end" && "num", c.hideBelow && HIDE[c.hideBelow], c.className)}>
            {c.cell(r, i)}
          </td>
        ))}
        {rowActions ? (
          <td className="sticky end-0 border-b border-line bg-surface px-2 py-1.5 align-middle group-hover:bg-surface-2" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-end gap-1">{rowActions(r)}</div>
          </td>
        ) : null}
      </tr>
    );
  };

  const genericCard = (r: T) => {
    const cols = columns.filter((c) => !c.hideOnCard);
    return (
      <div className="grid gap-1">
        {cols.map((c, i) => (
          <div key={c.key} className={cn(i === 0 ? "text-[14.5px] font-bold text-ink" : "flex items-start justify-between gap-3 text-[13px]")}>
            {i > 0 ? <span className="shrink-0 text-muted">{c.header}</span> : null}
            <div className={cn(i > 0 && "min-w-0 text-end", c.align === "end" && "num")}>{c.cell(r, 0)}</div>
          </div>
        ))}
      </div>
    );
  };

  const card = (r: T) => {
    const k = rowKey(r);
    const tone = rowTone?.(r) || undefined;
    return (
      <div
        key={k}
        onClick={onRowClick ? () => onRowClick(r) : undefined}
        {...(rowMenu ? ctxProps(() => rowMenu(r)) : {})}
        className={cn("sf-card relative rounded-2xl border border-line p-3.5", onRowClick && "cursor-pointer active:scale-[0.99] transition-transform", tone === "danger" && "border-danger/40", selectedKey === k && "ring-2 ring-primary/40")}
      >
        {tone ? <span className={cn("absolute inset-y-3 start-0 w-[3px] rounded-e-full", TONE_DOT[tone])} aria-hidden /> : null}
        <div className="min-w-0">{renderCard ? renderCard(r) : genericCard(r)}</div>
        {rowActions ? (
          <div className="mt-2 flex justify-end gap-1 border-t border-line pt-2" onClick={(e) => e.stopPropagation()}>
            {rowActions(r)}
          </div>
        ) : null}
      </div>
    );
  };

  if (loading) {
    return (
      <div className={cn("sf-card overflow-hidden rounded-[20px] border border-line", className)} aria-busy>
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="flex gap-4 border-b border-line px-4 py-3.5 last:border-0">
            <Skeleton className="h-4 w-1/4" />
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="ms-auto h-4 w-16" />
          </div>
        ))}
      </div>
    );
  }

  if (!total) {
    return <div className={cn("sf-card rounded-[20px] border border-line", className)}>{empty ?? <EmptyState compact title={L("مفيش سجلات", "No records")} />}</div>;
  }

  return (
    <div className={className}>
      <div className={cn(BP[cardBreakpoint].table, "sf-card overflow-hidden rounded-[20px] border border-line")}>
        <div className={cn("overflow-auto thin-scrollbar", maxHeight)}>
          <table className="w-full border-separate border-spacing-0 text-[14px]" style={{ minWidth }}>
            {caption ? <caption className="sr-only">{caption}</caption> : null}
            <thead>
              <tr>
                {columns.map(head)}
                {rowActions ? (
                  <th className="sticky end-0 top-0 z-20 w-px border-b border-line bg-surface-2/95 px-2 py-2.5">
                    <span className="sr-only">{L("إجراءات", "Actions")}</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            {sections.map((g) => (
              <tbody key={g.key}>
                {grouped ? (
                  <tr>
                    <td colSpan={colCount} className="border-b border-line bg-surface-2/70 px-3.5 py-2">
                      <GroupHeader title={g.title} subtitle={g.subtitle} count={g.rows.length} stats={g.stats} tone={g.tone} collapsed={isCollapsed(g)} onToggle={() => toggle(g)} />
                    </td>
                  </tr>
                ) : null}
                {!isCollapsed(g) && g.rows.map((r, i) => tableRow(r, i))}
              </tbody>
            ))}
            {footer ? <tfoot className="bg-surface-2 font-bold">{footer}</tfoot> : null}
          </table>
        </div>
      </div>
      <div className={cn(BP[cardBreakpoint].cards, "grid gap-2.5")}>
        {sections.map((g) => (
          <Fragment key={g.key}>
            {grouped ? (
              <section className="rounded-[20px] border border-line bg-surface-2/60 p-2">
                <GroupHeader title={g.title} subtitle={g.subtitle} count={g.rows.length} stats={g.stats} tone={g.tone} collapsed={isCollapsed(g)} onToggle={() => toggle(g)} className="px-1.5 py-1" />
                {!isCollapsed(g) ? <div className="mt-2 grid gap-2">{g.rows.map(card)}</div> : null}
              </section>
            ) : (
              <div className="grid gap-2">{g.rows.map(card)}</div>
            )}
          </Fragment>
        ))}
        {mobileFooter}
      </div>
    </div>
  );
}
