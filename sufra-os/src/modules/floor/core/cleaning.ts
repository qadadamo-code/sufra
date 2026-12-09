/** Busser (cleaning & reset) workflow. Pure. */

export const CLEAN_STEPS = ["clear", "wipe", "sanitize", "reset", "chairs", "floor"] as const;
export type CleanStep = (typeof CLEAN_STEPS)[number];

/** a table should be ready again within this many minutes after the guests left */
export const CLEAN_TARGET = 7;

export interface CleanTaskLike {
  status: "open" | "doing" | "done";
  checklist: Record<string, boolean>;
  startedAt: string | null;
}

export interface CleanState {
  /** minutes since the table turned dirty */
  waited: number;
  /** minutes since someone started on it (null = nobody yet) */
  working: number | null;
  /** past the target */
  late: boolean;
  /** steps ticked */
  done: number;
  total: number;
  /** every step ticked: can be marked ready */
  complete: boolean;
}

export function cleanState(task: CleanTaskLike | null, dirtySinceMs: number | null, nowMs: number): CleanState {
  const waited = dirtySinceMs ? Math.max(0, Math.floor((nowMs - dirtySinceMs) / 60000)) : 0;
  const working = task?.startedAt ? Math.max(0, Math.floor((nowMs - Date.parse(task.startedAt)) / 60000)) : null;
  const done = task ? CLEAN_STEPS.filter((s) => task.checklist[s]).length : 0;
  return { waited, working, late: waited > CLEAN_TARGET, done, total: CLEAN_STEPS.length, complete: done === CLEAN_STEPS.length };
}

/** busiest-first order for the busser board: tables with a booking soon, then the longest waiting */
export function cleanOrder<T extends { waited: number; bookingIn: number | null }>(xs: T[]): T[] {
  return [...xs].sort((a, b) => (a.bookingIn ?? 9999) - (b.bookingIn ?? 9999) || b.waited - a.waited);
}
