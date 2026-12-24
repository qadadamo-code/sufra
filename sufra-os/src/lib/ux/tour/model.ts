/**
 * Guided tour engine — the pure part (after Planet CRM's lib/tour/model.ts). The runner (src/shell/TourRunner.tsx) is a thin
 * layer on top.
 *
 *  • Steps are scoped by PERMISSION, not by person: each step says what it needs (roles, a screen path that must be in the
 *    person's menu) and the engine asks the same menu the sidebar shows.
 *  • A step points at an element with `target` (a CSS selector, usually `[data-tour="…"]`). The first VISIBLE match wins; a
 *    target that is not on the screen (a phone hides the sidebar) falls back to `mobileTarget`, then to a centred card —
 *    a tour never gets stuck on a missing element.
 *  • Progress is one row per person on the device (done / skipped / where they stopped).
 *
 * Tested in tour.test.ts.
 */
import type { Localized } from "@/data/types";

export interface TourStep {
  id: string;
  title: Localized;
  body: Localized;
  /** CSS selector of the element to highlight */
  target?: string;
  /** used instead of `target` when that is not visible (phones) */
  mobileTarget?: string;
  /** the step needs this screen in the person's menu (it is skipped otherwise) */
  path?: string;
  /** navigate here before showing the step */
  goTo?: string;
  /** only for these roles */
  roles?: string[];
  placement?: "auto" | "top" | "bottom" | "start" | "end";
}

export interface Tour {
  id: string;
  title: Localized;
  /** who gets it offered automatically (empty = everyone) */
  roles?: string[];
  steps: TourStep[];
}

export interface TourCtx {
  role: string;
  /** paths available in the person's menu */
  paths: string[];
}

export function tourAppliesTo(t: Tour, role: string): boolean {
  return !t.roles?.length || t.roles.includes(role);
}

const pathAllowed = (p: string, paths: string[]) => paths.some((x) => p === x || p.startsWith(`${x}/`) || (x !== "/" && x.startsWith(`${p}/`)));

/** the steps this person can follow */
export function stepsFor(t: Tour, ctx: TourCtx): TourStep[] {
  return t.steps.filter((s) => (!s.roles?.length || s.roles.includes(ctx.role)) && (!s.path || pathAllowed(s.path, ctx.paths)));
}

export function toursFor(all: Tour[], ctx: TourCtx): Tour[] {
  return all.filter((t) => tourAppliesTo(t, ctx.role) && stepsFor(t, ctx).length > 0);
}

export interface RectLike {
  width: number;
  height: number;
  top: number;
  left: number;
  bottom: number;
  right: number;
}
export interface ElLike {
  getBoundingClientRect(): RectLike;
}
export interface DocLike {
  querySelectorAll(sel: string): ArrayLike<ElLike>;
}

const visible = (r: RectLike, vw: number, vh: number) => r.width > 2 && r.height > 2 && r.bottom > 0 && r.right > 0 && r.top < vh && r.left < vw;

/** the element a step points at: first visible `target`, then first visible `mobileTarget`, else null (centred card) */
export function resolveTarget<E extends ElLike>(step: TourStep, doc: DocLike, vw: number, vh: number): E | null {
  for (const sel of [step.target, step.mobileTarget]) {
    if (!sel) continue;
    let list: ArrayLike<ElLike>;
    try {
      list = doc.querySelectorAll(sel);
    } catch {
      continue; // a bad selector must not break the tour
    }
    for (let i = 0; i < list.length; i++) if (visible(list[i].getBoundingClientRect(), vw, vh)) return list[i] as E;
  }
  return null;
}

/** where the card goes around a target rect: below when there is room, else above, else beside */
export function placeCard(r: RectLike | null, card: { w: number; h: number }, vw: number, vh: number, pad = 12): { top: number; left: number; side: "top" | "bottom" | "center" } {
  if (!r) return { top: Math.max(pad, (vh - card.h) / 2), left: Math.max(pad, (vw - card.w) / 2), side: "center" };
  const left = Math.min(Math.max(pad, r.left + r.width / 2 - card.w / 2), vw - card.w - pad);
  if (r.bottom + pad + card.h <= vh) return { top: r.bottom + pad, left, side: "bottom" };
  if (r.top - pad - card.h >= 0) return { top: r.top - pad - card.h, left, side: "top" };
  return { top: Math.max(pad, vh - card.h - pad), left, side: "bottom" };
}

// ── progress ────────────────────────────────────────────────────────────────

export type TourStatus = "done" | "skipped" | "in_progress";
export interface TourProgress {
  [tourId: string]: { status: TourStatus; step: number; at: number };
}

/** should the tour be offered automatically? not when done or skipped */
export function shouldAutoStart(t: Tour, progress: TourProgress, role: string): boolean {
  if (!tourAppliesTo(t, role)) return false;
  // offered by itself ONCE per person and device: a tour left half-way (navigated away, signed out) is not pushed again
  // on every sign-in (QA SUF-05) — it can be resumed from the user menu / ⌘K «جولة تعريفية»
  return !progress[t.id];
}

export function resumeStep(t: Tour, progress: TourProgress, count: number): number {
  const p = progress[t.id];
  return p?.status === "in_progress" ? Math.min(Math.max(0, p.step), Math.max(0, count - 1)) : 0;
}
