import { useReducedMotion, type Transition } from "motion/react";

/** Shared motion vocabulary: quick, springy, never bouncy enough to feel toy-like. */
export const spring = {
  snappy: { type: "spring", stiffness: 520, damping: 38, mass: 0.8 } as Transition,
  soft: { type: "spring", stiffness: 300, damping: 32 } as Transition,
  sheet: { type: "spring", stiffness: 380, damping: 40 } as Transition,
  layout: { type: "spring", stiffness: 420, damping: 36 } as Transition,
};
export const fade = { duration: 0.18, ease: [0.22, 1, 0.36, 1] } as Transition;

/** Transition that collapses to instant when the user asked for reduced motion. */
export function useTransition(t: Transition = spring.snappy): Transition {
  return useReducedMotion() ? { duration: 0 } : t;
}

export function useReduced() {
  return !!useReducedMotion();
}

/** Motion tokens — the same values as the CSS (--sf-ease-out / --sf-dur-press / --sf-dur-hover in src/styles). */
export const EASE_OUT = [0.22, 1, 0.36, 1] as const;
export const DUR = { press: 0.12, hover: 0.22, pop: 0.26, popup: 0.34 } as const;
/** popIn with the blur clearing — for panels, cards and toasts */
export const popIn = {
  initial: { opacity: 0, y: 8, scale: 0.94, filter: "blur(4px)" },
  animate: { opacity: 1, y: 0, scale: 1, filter: "blur(0px)" },
  exit: { opacity: 0, scale: 0.96, filter: "blur(2px)", transition: { duration: 0.14 } },
};
