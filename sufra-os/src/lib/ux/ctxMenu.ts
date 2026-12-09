/**
 * Context menu infrastructure (after Planet CRM's components/ctxMenu): right-click on a desktop, long-press on a touch screen.
 *
 *  • Screen items: a screen registers what makes sense for it (`useCtxItems` in src/ui/ContextMenu.tsx) — they show on a
 *    right-click anywhere in the page, above the global items (back, reload, search, copy).
 *  • Element items: `ctxProps(() => items)` on a row/card gives it its own menu (right-click + long-press), e.g. an order row:
 *    open, reprint, refund.
 *  • Native menu stays where it is useful: inside text boxes, on links with a modifier, with Shift held, and on anything marked
 *    `data-native-ctx`.
 *
 * Pure store (no React here) so the shell and modules share one menu.
 */
import type { ReactNode } from "react";
import type { Localized } from "@/data/types";

export interface CtxItem {
  id: string;
  label: Localized | string;
  icon?: ReactNode;
  /** shown on the end, e.g. "⌘P" */
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  /** items with the same group sit together, separated by a line */
  group?: string;
  perform: () => void;
}

export interface CtxOpen {
  x: number;
  y: number;
  items: CtxItem[];
  title?: string;
}

let state: CtxOpen | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export const ctxState = () => state;
export function subscribeCtx(f: () => void) {
  subs.add(f);
  return () => void subs.delete(f);
}
export function openCtxMenu(o: CtxOpen) {
  state = o.items.length ? o : null;
  emit();
}
export function closeCtxMenu() {
  if (!state) return;
  state = null;
  emit();
}

// ── screen items ─────────────────────────────────────────────────────────────
const screen = new Map<string, CtxItem[]>();
export function setScreenItems(key: string, items: CtxItem[] | null) {
  if (items?.length) screen.set(key, items);
  else screen.delete(key);
}
export const screenItems = (): CtxItem[] => [...screen.values()].flat();

/** group items, dropping empty groups; order of first appearance */
export function groupItems(items: CtxItem[]): CtxItem[][] {
  const out = new Map<string, CtxItem[]>();
  for (const it of items) {
    const g = it.group ?? "";
    if (!out.has(g)) out.set(g, []);
    out.get(g)!.push(it);
  }
  return [...out.values()].filter((g) => g.length);
}

/** keep the menu on screen: flip left/up near the edges */
export function clampMenu(x: number, y: number, w: number, h: number, vw: number, vh: number, pad = 8) {
  return { x: Math.max(pad, Math.min(x, vw - w - pad)), y: Math.max(pad, y + h > vh - pad ? Math.max(pad, y - h) : y) };
}

/** the native menu is better here */
export function wantsNativeMenu(e: { shiftKey?: boolean; target: EventTarget | null }): boolean {
  if (e.shiftKey) return true;
  const el = e.target as HTMLElement | null;
  if (!el || typeof el.closest !== "function") return true;
  if (el.closest("input,textarea,select,[contenteditable=''],[contenteditable='true'],[data-native-ctx]")) return true;
  return false;
}

// ── element items (right-click + long-press) ────────────────────────────────
const LONG_MS = 480;
const MOVE_TOL = 10;

/** spread on a row/card: `<tr {...ctxProps(() => [...])}>` */
export function ctxProps(getItems: () => CtxItem[], title?: string) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let start: { x: number; y: number } | null = null;
  let fired = false;
  const clear = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  return {
    "data-ctx": "",
    onContextMenu(e: { preventDefault(): void; stopPropagation(): void; clientX: number; clientY: number; shiftKey?: boolean; target: EventTarget | null }) {
      if (wantsNativeMenu(e)) return;
      e.preventDefault();
      e.stopPropagation();
      openCtxMenu({ x: e.clientX, y: e.clientY, items: [...getItems(), ...screenItems()], title });
    },
    onTouchStart(e: { touches: ArrayLike<{ clientX: number; clientY: number }> }) {
      const t = e.touches[0];
      if (!t) return;
      fired = false;
      start = { x: t.clientX, y: t.clientY };
      clear();
      timer = setTimeout(() => {
        fired = true;
        try {
          navigator.vibrate?.(12);
        } catch {
          /* no vibration */
        }
        openCtxMenu({ x: start!.x, y: start!.y, items: getItems(), title });
      }, LONG_MS);
    },
    onTouchMove(e: { touches: ArrayLike<{ clientX: number; clientY: number }> }) {
      const t = e.touches[0];
      if (start && t && Math.hypot(t.clientX - start.x, t.clientY - start.y) > MOVE_TOL) clear();
    },
    onTouchEnd(e: { preventDefault(): void }) {
      clear();
      // a long-press must not also click the row underneath
      if (fired) e.preventDefault();
    },
  };
}
