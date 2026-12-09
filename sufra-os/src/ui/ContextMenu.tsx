/**
 * The context menu (right-click / long-press) — renders the store in src/lib/ux/ctxMenu.
 *
 *   useCtxItems([{ id: "new", label: { ar: "طلب جديد", en: "New order" }, icon: <Plus/>, perform: openNew }]);   // screen items
 *   <tr {...ctxProps(() => [{ id: "print", label: "اطبع", perform: () => print(o) }])}>                           // element items
 *
 * <GlobalContextMenu /> is mounted once by the shell; it also opens on a right-click anywhere in the page with the screen
 * items + global ones (back, reload, search, copy). Keyboard: ↑↓ move, ↵ runs, Esc closes (overlay stack).
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { cn } from "@/lib/cn";
import { useT } from "@/i18n/i18n";
import { clampMenu, closeCtxMenu, ctxState, groupItems, openCtxMenu, screenItems, setScreenItems, subscribeCtx, wantsNativeMenu, type CtxItem } from "@/lib/ux/ctxMenu";
import { spring, useReduced } from "./motion";
import { useOverlayKeys } from "./useOverlay";

export { ctxProps, openCtxMenu, closeCtxMenu, type CtxItem } from "@/lib/ux/ctxMenu";

/** register items for the screen while mounted */
export function useCtxItems(items: CtxItem[], deps: unknown[] = []) {
  const key = useId();
  useEffect(() => {
    setScreenItems(key, items);
    return () => setScreenItems(key, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ...deps]);
}

export function GlobalContextMenu({ globalItems, scope }: { globalItems?: () => CtxItem[]; /** right-clicks inside this element open the menu (default: #main) */ scope?: string }) {
  const s = useSyncExternalStore(subscribeCtx, ctxState, () => null);
  const { loc } = useT();
  const reduced = useReduced();
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [sel, setSel] = useState(-1);
  const flat = s ? groupItems(s.items).flat() : [];

  // right-click anywhere in the page
  useEffect(() => {
    const on = (e: MouseEvent) => {
      if (e.defaultPrevented || wantsNativeMenu(e)) return;
      const t = e.target as HTMLElement;
      if (!t.closest?.(scope ?? "#main")) return;
      // a link: keep the native menu (open in new tab…) unless the page gave items
      const items = [...screenItems(), ...(globalItems?.() ?? [])];
      if (t.closest("a[href]") && !screenItems().length) return;
      const sel = window.getSelection?.()?.toString();
      if (sel) items.unshift({ id: "copy", label: { ar: "انسخ", en: "Copy" }, group: "sel", perform: () => void navigator.clipboard?.writeText(sel) });
      if (!items.length) return;
      e.preventDefault();
      openCtxMenu({ x: e.clientX, y: e.clientY, items });
    };
    document.addEventListener("contextmenu", on);
    return () => document.removeEventListener("contextmenu", on);
  }, [globalItems, scope]);

  useEffect(() => {
    if (!s) return;
    setSel(-1);
    const close = (e: Event) => {
      if (panel.current?.contains(e.target as Node)) return;
      closeCtxMenu();
    };
    const t = setTimeout(() => {
      document.addEventListener("pointerdown", close);
      window.addEventListener("blur", closeCtxMenu);
      window.addEventListener("resize", closeCtxMenu);
      document.addEventListener("scroll", closeCtxMenu, true);
    }, 0);
    return () => {
      clearTimeout(t);
      document.removeEventListener("pointerdown", close);
      window.removeEventListener("blur", closeCtxMenu);
      window.removeEventListener("resize", closeCtxMenu);
      document.removeEventListener("scroll", closeCtxMenu, true);
    };
  }, [s]);

  useLayoutEffect(() => {
    if (!s || !panel.current) return setPos(null);
    const r = panel.current.getBoundingClientRect();
    setPos(clampMenu(s.x, s.y, r.width, r.height, window.innerWidth, window.innerHeight));
    panel.current.focus({ preventScroll: true });
  }, [s]);

  const run = (it: CtxItem | undefined) => {
    if (!it || it.disabled) return;
    closeCtxMenu();
    setTimeout(it.perform, 0);
  };
  const step = (d: number) => {
    if (!flat.length) return;
    let i = sel;
    for (let n = 0; n < flat.length; n++) {
      i = (i + d + flat.length) % flat.length;
      if (!flat[i].disabled) break;
    }
    setSel(i);
  };
  useOverlayKeys(!!s, { onClose: closeCtxMenu }, panel);

  if (typeof document === "undefined") return null;
  let idx = -1;
  return createPortal(
    <AnimatePresence>
      {s ? (
        <motion.div
          ref={panel}
          role="menu"
          tabIndex={-1}
          aria-label={s.title ?? "menu"}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.preventDefault(), run(flat[sel]));
            else if (e.key === "ArrowDown") (e.preventDefault(), step(1));
            else if (e.key === "ArrowUp") (e.preventDefault(), step(-1));
          }}
          initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.95, filter: "blur(4px)" }}
          animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
          exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.1 } }}
          transition={spring.snappy}
          style={{ position: "fixed", left: pos?.x ?? s.x, top: pos?.y ?? s.y, visibility: pos ? "visible" : "hidden", transformOrigin: "top" }}
          className="z-[120] min-w-52 max-w-72 rounded-2xl border border-line bg-surface/95 p-1.5 shadow-sf-lg outline-none backdrop-blur-xl"
          onContextMenu={(e) => e.preventDefault()}
        >
          {s.title ? <p className="truncate px-2.5 pt-1 pb-1.5 text-[11.5px] font-semibold text-faint">{s.title}</p> : null}
          {groupItems(s.items).map((g, gi) => (
            <div key={gi} className={cn(gi > 0 && "mt-1 border-t border-line pt-1")}>
              {g.map((it) => {
                idx++;
                const i = idx;
                return (
                  <button
                    key={it.id}
                    type="button"
                    role="menuitem"
                    disabled={it.disabled}
                    onMouseMove={() => setSel(i)}
                    onClick={() => run(it)}
                    className={cn("flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-start text-[13.5px] font-medium disabled:opacity-40 [&_svg]:size-4", sel === i && "bg-surface-3", it.danger ? "text-danger" : "text-ink")}
                  >
                    <span className={cn("shrink-0", it.danger ? "text-danger" : "text-muted")}>{it.icon as ReactNode}</span>
                    <span className="min-w-0 flex-1 truncate">{typeof it.label === "string" ? it.label : loc(it.label)}</span>
                    {it.hint ? <span className="text-[11.5px] text-faint" dir="ltr">{it.hint}</span> : null}
                  </button>
                );
              })}
            </div>
          ))}
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}
