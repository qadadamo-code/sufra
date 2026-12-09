/**
 * Overlay key stack — one behaviour for every dialog, sheet, drawer, popover and viewer (after Planet CRM's lib/overlayStack).
 *
 *  • Every overlay registers while open (`useOverlayKeys` in src/ui/useOverlay.ts, Dialog/Sheet/palette/drawer do it for you).
 *  • Esc closes the TOP overlay only and stops the key there: the page behind, and any older window listener, never sees it.
 *  • ← → move inside the top overlay when it says it can (a photo viewer, the next order…), following the visual direction:
 *    in Arabic (RTL) → is "previous" and ← is "next"; in an LTR page it flips.
 *  • ↑ ↓ for vertical lists when the overlay asks for them.
 *  • Arrows are never taken from a text box or from a widget that uses them itself (slider, listbox, tabs, menu, video…).
 *  • Page-level shortcuts ask `pageKeysBlocked(e)` and stay quiet while an overlay is open.
 *
 * The listener sits on `document` (bubble): React handlers inside the overlay run first, so an input that wants Esc for itself
 * (closing a suggestion list) calls `preventDefault()` and the overlay stays open. The old window listeners
 * (src/ui/hotkeys) run after it, so stopping propagation here silences them for that key.
 *
 * Pure parts (`resolveOverlayKey`, `createOverlayStack`, `stepIn`) are tested without a browser (overlayStack.test.ts).
 */

export type OverlayAction = "close" | "prev" | "next" | "up" | "down" | null;

export interface OverlayHandlers {
  onClose: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  onUp?: () => void;
  onDown?: () => void;
  /** the overlay's element: orders nested overlays (an inner one is always on top) */
  el?: () => HTMLElement | null;
  /** false = Esc does nothing (a PIN approval that must be answered); the key is still swallowed */
  dismissible?: boolean;
}

export interface OverlayEntry extends OverlayHandlers {
  id: number;
  seq: number;
}

export interface KeyLike {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  isComposing?: boolean;
  defaultPrevented?: boolean;
}

/** What does this key mean for the top overlay? `rtl` = page direction; `typing` = the target is a text box / arrow widget. */
export function resolveOverlayKey(e: KeyLike, top: OverlayHandlers | null | undefined, ctx: { rtl: boolean; typing: boolean }): OverlayAction {
  if (!top || e.isComposing || e.defaultPrevented) return null;
  if (e.key === "Escape" || e.key === "Esc") return "close";
  // arrows with a modifier mean something else (Alt+← back, Shift selects…)
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return null;
  if (ctx.typing) return null;
  if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
    const forward = (e.key === "ArrowLeft") === ctx.rtl; // RTL: ← = next
    if (forward) return top.onNext ? "next" : null;
    return top.onPrev ? "prev" : null;
  }
  if (e.key === "ArrowUp") return top.onUp ? "up" : null;
  if (e.key === "ArrowDown") return top.onDown ? "down" : null;
  return null;
}

/** An independent stack (tests); the app uses the shared `overlayStack` below. */
export function createOverlayStack(contains: (outer: HTMLElement, inner: HTMLElement) => boolean = (a, b) => a !== b && a.contains(b)) {
  let seq = 0;
  const entries: OverlayEntry[] = [];
  const listeners = new Set<() => void>();
  const emit = () =>
    listeners.forEach((f) => {
      try {
        f();
      } catch {
        /* a listener must not break the stack */
      }
    });

  function push(h: OverlayHandlers): OverlayEntry {
    const e: OverlayEntry = { ...h, id: ++seq, seq };
    entries.push(e);
    emit();
    return e;
  }
  function update(entry: OverlayEntry, h: Partial<OverlayHandlers>) {
    Object.assign(entry, h);
  }
  function remove(entry: OverlayEntry) {
    const i = entries.indexOf(entry);
    if (i >= 0) {
      entries.splice(i, 1);
      emit();
    }
  }
  /** top = the last opened, EXCEPT that an overlay inside another in the DOM is always above it (effects run child-first). */
  function top(): OverlayEntry | null {
    let best: OverlayEntry | null = null;
    for (const e of entries) {
      if (!best) {
        best = e;
        continue;
      }
      const a = best.el?.() || null;
      const b = e.el?.() || null;
      if (a && b && contains(b, a)) continue; // best is inside e → best stays on top
      if (a && b && contains(a, b)) {
        best = e;
        continue;
      }
      if (e.seq > best.seq) best = e;
    }
    return best;
  }
  return {
    push,
    update,
    remove,
    top,
    size: () => entries.length,
    all: () => entries.slice(),
    subscribe(f: () => void) {
      listeners.add(f);
      return () => void listeners.delete(f);
    },
  };
}

export const overlayStack = createOverlayStack();

/** The neighbour in an ordered list (a viewer moving with the arrows) — no wrap-around at the ends. */
export function stepIn<T>(list: readonly T[], current: T | null | undefined, dir: 1 | -1): T | null {
  if (current == null) return null;
  const i = list.indexOf(current);
  if (i < 0) return null;
  const n = i + dir;
  return n >= 0 && n < list.length ? list[n] : null;
}

// ───────────────────────── DOM ─────────────────────────

const ARROW_WIDGETS =
  '[role="slider"],[role="listbox"],[role="menu"],[role="menubar"],[role="tablist"],[role="combobox"],[role="grid"],[role="spinbutton"],[role="radiogroup"],[role="tree"],[data-own-arrows]';

/** a target the user types into — its arrows and page shortcuts are left alone */
export function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || typeof el.tagName !== "string") return false;
  const tag = el.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const type = ((el as HTMLInputElement).type || "text").toLowerCase();
    return !["button", "submit", "reset", "checkbox", "radio", "color", "file", "image"].includes(type);
  }
  return !!el.isContentEditable;
}

function usesArrows(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || typeof el.tagName !== "string") return false;
  if (isTypingTarget(el)) return true;
  if (el.tagName === "VIDEO" || el.tagName === "AUDIO" || el.tagName === "INPUT") return true;
  return !!el.closest?.(ARROW_WIDGETS);
}

function docRtl(): boolean {
  if (typeof document === "undefined") return true;
  return (document.documentElement.getAttribute("dir") || "rtl").toLowerCase() !== "ltr";
}

/** an overlay (registered) is open now */
export function anyOverlayOpen(): boolean {
  return overlayStack.size() > 0;
}

/** For PAGE-level shortcuts: quiet while typing and while an overlay is open — unless the listener lives inside that overlay. */
export function pageKeysBlocked(e: { target: EventTarget | null }, inside?: HTMLElement | null): boolean {
  if (isTypingTarget(e.target)) return true;
  if (!overlayStack.size()) return false;
  const t = overlayStack.top()?.el?.();
  return !(inside && t && (t === inside || t.contains(inside)));
}

function onKeyDown(e: KeyboardEvent) {
  const top = overlayStack.top();
  if (!top) return;
  const action = resolveOverlayKey(e, top, { rtl: docRtl(), typing: usesArrows(e.target) });
  if (!action) return;
  e.preventDefault();
  e.stopPropagation();
  e.stopImmediatePropagation();
  if (action === "close" && top.dismissible === false) return;
  const fn = action === "close" ? top.onClose : action === "prev" ? top.onPrev : action === "next" ? top.onNext : action === "up" ? top.onUp : top.onDown;
  try {
    fn?.();
  } catch (err) {
    console.error("[overlay]", err);
  }
}

let installed = false;
/** installed once for the page (useOverlayKeys calls it) */
export function installOverlayKeys() {
  if (installed || typeof document === "undefined") return;
  installed = true;
  document.addEventListener("keydown", onKeyDown);
}
