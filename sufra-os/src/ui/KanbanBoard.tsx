/**
 * KanbanBoard — columns of cards that move with a spring (after Planet CRM's kanban-board).
 * Drag a card to another column (mouse or touch), or focus it and press Alt+← / Alt+→ (RTL-aware) to move it one column.
 * Display + intent only: the page owns the data and gets `onMove(key, toColumn)`.
 *
 *   <KanbanBoard columns={[{ id: "new", title: "جديد" }, …]} items={orders} itemKey={(o) => o.id}
 *     columnOf={(o) => o.stage} renderCard={(o) => <OrderCard o={o} />} onMove={(id, col) => setStage(id, col)} />
 */
import { useState, type ReactNode } from "react";
import { LayoutGroup, motion } from "motion/react";
import { cn } from "@/lib/cn";
import { spring, useReduced } from "./motion";

export interface KanbanColumn {
  id: string;
  title: ReactNode;
  tone?: "neutral" | "primary" | "brass" | "ok" | "warn" | "danger" | "info";
  /** extra content in the column header (a count is added for you) */
  action?: ReactNode;
}

const DOT = { neutral: "bg-faint", primary: "bg-primary", brass: "bg-brass", ok: "bg-ok", warn: "bg-warn", danger: "bg-danger", info: "bg-info" };

export function KanbanBoard<T>({ columns, items, itemKey, columnOf, renderCard, onMove, empty, className, label = "Board" }: {
  columns: KanbanColumn[];
  items: T[];
  itemKey: (t: T) => string;
  columnOf: (t: T) => string;
  renderCard: (t: T) => ReactNode;
  onMove?: (key: string, toColumn: string) => void;
  empty?: ReactNode;
  className?: string;
  label?: string;
}) {
  const reduced = useReduced();
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const move = (key: string, col: string) => {
    if (onMove) onMove(key, col);
  };
  const rtl = typeof document !== "undefined" && document.documentElement.dir === "rtl";
  return (
    <LayoutGroup>
      <div role="list" aria-label={label} className={cn("flex gap-3 overflow-x-auto pb-2 thin-scrollbar", className)}>
        {columns.map((c, ci) => {
          const list = items.filter((t) => columnOf(t) === c.id);
          return (
            <section
              key={c.id}
              aria-label={typeof c.title === "string" ? c.title : c.id}
              onDragOver={(e) => {
                if (!dragKey) return;
                e.preventDefault();
                setOver(c.id);
              }}
              onDragLeave={() => setOver((o) => (o === c.id ? null : o))}
              onDrop={(e) => {
                e.preventDefault();
                const k = e.dataTransfer.getData("text/x-kanban") || dragKey;
                if (k) move(k, c.id);
                setDragKey(null);
                setOver(null);
              }}
              className={cn("flex w-[280px] shrink-0 flex-col rounded-[20px] border border-line bg-surface-2/70 p-2 transition-colors", over === c.id && "border-primary/50 bg-primary-soft/40")}
            >
              <header className="flex items-center gap-2 px-2 pt-1 pb-2">
                <span className={cn("size-2 rounded-full", DOT[c.tone ?? "neutral"])} aria-hidden />
                <h3 className="min-w-0 flex-1 truncate font-sans text-[14px] font-bold">{c.title}</h3>
                <span className="num rounded-full bg-surface px-2 text-[12px] font-bold text-muted">{list.length}</span>
                {c.action}
              </header>
              <div className="grid min-h-16 content-start gap-2">
                {list.map((t) => {
                  const k = itemKey(t);
                  return (
                    <motion.div key={k} layout={!reduced} layoutId={reduced ? undefined : `kb-${k}`} transition={spring.layout} role="listitem">
                      <div
                        tabIndex={0}
                        draggable={!!onMove}
                        onDragStart={(e) => {
                          e.dataTransfer.setData("text/x-kanban", k);
                          e.dataTransfer.effectAllowed = "move";
                          setDragKey(k);
                        }}
                        onDragEnd={() => {
                          setDragKey(null);
                          setOver(null);
                        }}
                        onKeyDown={(e) => {
                          if (!onMove || !e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
                          e.preventDefault();
                          const forward = (e.key === "ArrowLeft") === rtl;
                          const to = columns[ci + (forward ? 1 : -1)];
                          if (to) move(k, to.id);
                        }}
                        className={cn("sf-hover-card cursor-grab rounded-2xl border border-line bg-surface p-3 shadow-sf-sm outline-none focus-visible:ring-2 focus-visible:ring-primary/40 active:cursor-grabbing", dragKey === k && "opacity-50")}
                      >
                        {renderCard(t)}
                      </div>
                    </motion.div>
                  );
                })}
                {!list.length ? <div className="grid h-16 place-items-center rounded-2xl border border-dashed border-line text-[12.5px] text-faint">{empty ?? "—"}</div> : null}
              </div>
            </section>
          );
        })}
      </div>
    </LayoutGroup>
  );
}
