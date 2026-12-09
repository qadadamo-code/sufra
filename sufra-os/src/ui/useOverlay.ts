import { useEffect, useRef, type RefObject } from "react";
import { installOverlayKeys, overlayStack, type OverlayEntry, type OverlayHandlers } from "@/lib/ux/overlayStack";

/**
 * Register an open overlay in the global key stack (src/lib/ux/overlayStack): Esc closes the top one only, ← → / ↑ ↓ move inside
 * it when you pass onPrev/onNext/onUp/onDown. Handlers may change every render; the registration stays.
 *
 *   useOverlayKeys(open, { onClose, onNext: () => go(+1), onPrev: () => go(-1) }, panelRef);
 */
export function useOverlayKeys(open: boolean, handlers: Omit<OverlayHandlers, "el">, ref?: RefObject<HTMLElement | null>) {
  const h = useRef(handlers);
  h.current = handlers;
  const entry = useRef<OverlayEntry | null>(null);
  useEffect(() => {
    if (!open) return;
    installOverlayKeys();
    const e = overlayStack.push({
      onClose: () => h.current.onClose(),
      onPrev: handlers.onPrev ? () => h.current.onPrev?.() : undefined,
      onNext: handlers.onNext ? () => h.current.onNext?.() : undefined,
      onUp: handlers.onUp ? () => h.current.onUp?.() : undefined,
      onDown: handlers.onDown ? () => h.current.onDown?.() : undefined,
      dismissible: handlers.dismissible,
      el: () => ref?.current ?? null,
    });
    entry.current = e;
    return () => {
      overlayStack.remove(e);
      entry.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, !!handlers.onPrev, !!handlers.onNext, !!handlers.onUp, !!handlers.onDown]);
  useEffect(() => {
    if (entry.current) overlayStack.update(entry.current, { dismissible: handlers.dismissible });
  }, [handlers.dismissible]);
}
