/**
 * Navigation progress — the thin bar at the top that moves the INSTANT you click, so a lazy screen never feels frozen.
 *  • `navStart()` on a link press / route change; the bar runs to ~80% on its own.
 *  • a Suspense fallback holds it (`navHold()` → release) while a screen's code loads.
 *  • `navDone()` finishes and fades it. Pure store; the bar is src/shell/NavProgress.tsx.
 */
type State = { active: boolean; started: number; holds: number };
let state: State = { active: false, started: 0, holds: 0 };
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
let doneTimer: ReturnType<typeof setTimeout> | null = null;

export const navState = () => state;
export function subscribeNav(f: () => void) {
  subs.add(f);
  return () => void subs.delete(f);
}
export function navStart() {
  if (doneTimer) clearTimeout(doneTimer);
  state = { active: true, started: Date.now(), holds: state.holds };
  emit();
  // nothing held it (the screen was already loaded): finish on the next frames
  doneTimer = setTimeout(() => state.holds === 0 && navDone(), 180);
}
export function navDone() {
  if (doneTimer) clearTimeout(doneTimer);
  doneTimer = null;
  if (!state.active) return;
  state = { ...state, active: false };
  emit();
}
/** a loading screen holds the bar; the returned function releases it */
export function navHold(): () => void {
  state = { ...state, holds: state.holds + 1, active: true, started: state.active ? state.started : Date.now() };
  emit();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    state = { ...state, holds: Math.max(0, state.holds - 1) };
    if (state.holds === 0) navDone();
    else emit();
  };
}
