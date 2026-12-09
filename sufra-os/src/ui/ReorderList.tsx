/**
 * ReorderList — drag to reorder with a spring, and fully keyboard accessible (after Planet CRM's reorder-list).
 *  • Mouse/touch: drag by the handle.
 *  • Keyboard: focus a row's handle, Space/Enter picks it up, ↑/↓ move it, Space/Enter/Esc drops it; Alt+↑/↓ moves at once.
 *  • Every move is announced to screen readers ("moved to 3 of 8").
 *
 *   <ReorderList items={cats} itemKey={(c) => c.id} onReorder={setCats} renderItem={(c) => c.name.ar} />
 */
import { useRef, useState, type ReactNode } from "react";
import { Reorder, useDragControls } from "motion/react";
import { GripVertical } from "lucide-react";
import { cn } from "@/lib/cn";
import { spring, useReduced } from "./motion";

/** move one item from `from` to `to` (pure; tested in ux tests) */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const next = list.slice();
  if (from < 0 || from >= next.length) return next;
  const [x] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(next.length, to)), 0, x);
  return next;
}

function Row<T>({ item, k, index, total, render, picked, onPick, onMove, label, reduced }: { item: T; k: string; index: number; total: number; render: (t: T, i: number) => ReactNode; picked: boolean; onPick: (k: string | null) => void; onMove: (from: number, to: number) => void; label: string; reduced: boolean }) {
  const controls = useDragControls();
  return (
    <Reorder.Item value={item} dragListener={false} dragControls={controls} transition={reduced ? { duration: 0 } : spring.layout} className={cn("relative flex items-center gap-2 rounded-2xl border bg-surface px-2 py-2 shadow-sf-sm", picked ? "border-primary ring-2 ring-primary/30" : "border-line")} whileDrag={{ scale: 1.02, boxShadow: "var(--sf-shadow)" }}>
      <button
        type="button"
        aria-label={`${label} ${index + 1}/${total}`}
        aria-pressed={picked}
        data-own-arrows
        onPointerDown={(e) => controls.start(e)}
        onKeyDown={(e) => {
          if (e.key === " " || e.key === "Enter") {
            e.preventDefault();
            onPick(picked ? null : k);
          } else if (e.key === "Escape" && picked) {
            e.preventDefault();
            e.stopPropagation();
            onPick(null);
          } else if ((e.key === "ArrowUp" || e.key === "ArrowDown") && (picked || e.altKey)) {
            e.preventDefault();
            onMove(index, index + (e.key === "ArrowUp" ? -1 : 1));
          }
        }}
        className="grid size-9 shrink-0 cursor-grab touch-none place-items-center rounded-lg text-faint hover:bg-surface-3 hover:text-ink active:cursor-grabbing"
      >
        <GripVertical className="size-4" aria-hidden />
      </button>
      <div className="min-w-0 flex-1">{render(item, index)}</div>
    </Reorder.Item>
  );
}

export function ReorderList<T>({ items, itemKey, onReorder, renderItem, className, label = "Move" }: {
  items: T[];
  itemKey: (t: T) => string;
  onReorder: (next: T[]) => void;
  renderItem: (t: T, index: number) => ReactNode;
  className?: string;
  /** handle label prefix for screen readers ("حرّك" / "Move") */
  label?: string;
}) {
  const reduced = useReduced();
  const [picked, setPicked] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const listRef = useRef<HTMLUListElement>(null);
  const move = (from: number, to: number) => {
    if (to < 0 || to >= items.length || from === to) return;
    onReorder(moveItem(items, from, to));
    setMsg(`${to + 1} / ${items.length}`);
    // keep focus on the moved handle
    requestAnimationFrame(() => listRef.current?.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")[to]?.focus());
  };
  return (
    <>
      <Reorder.Group ref={listRef} axis="y" values={items} onReorder={onReorder} className={cn("grid gap-2", className)}>
        {items.map((it, i) => {
          const k = itemKey(it);
          return <Row key={k} item={it} k={k} index={i} total={items.length} render={renderItem} picked={picked === k} onPick={setPicked} onMove={move} label={label} reduced={reduced} />;
        })}
      </Reorder.Group>
      <span className="sf-sr" aria-live="assertive">
        {msg}
      </span>
    </>
  );
}
