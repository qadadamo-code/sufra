/**
 * Depot — Animated Order Button with a Delivery Van, a free piece by Code and Chill.
 * Full version: the checkout card, delivery note and one-line re-skin: https://codeandchill.store/components/depot?utm_source=21st&utm_medium=code
 */
import { useCallback, useEffect, useId, useRef, useState, type RefObject } from "react";

/* =========================================================================
   Depot: the order button that ships the order.

   Press it and the button does not swap a spinner in. It opens: the label
   leaves, the inside of the pill becomes a street, and the parcel you just
   paid for is set down on it. A van pulls up, dips on its nose as it brakes,
   rolls its side shutter up, takes the parcel aboard, shuts the shutter,
   squats on its back axle and leaves. The pill closes behind it as a tick.

   One channel owns one moving number, and every part that has to agree
   reads the SAME number:

     vx       where the van is (viewBox units). The van is translated by it,
              the wheels are ROTATED by it (7.639° per unit = 360 / 2π·7.5,
              the circumference of these wheels) so they can never slip, and
              the parcel subtracts it so it stands still on the road.
     shutter  how far the roller shutter is down, 1 → 0. The curtain scales
              from its top edge (the slats compress as it stacks), and once
              the parcel is aboard it is clipped by exactly as much of itself
              as the curtain covers.
     pitch    nose dip under braking, squat under power.
     bob      the body on its springs when the parcel lands.
     px, py   the parcel's own place.

   This version runs one complete path with no network:
   idle → running → done → (press again) → idle.
   ========================================================================= */

export type DepotPhase = "idle" | "running" | "done";

export interface DepotOrderButtonProps {
  /** The button's words before it is pressed. */
  label?: string;
  /** The words that land with the tick. */
  doneLabel?: string;
  /** What the live region says once the order is placed. */
  doneMessage?: string;
  /** Called when the button is pressed from idle. Hook your own order step here; nothing is sent. */
  onOrder?: () => void;
  className?: string;
}

/* ---- the places, in viewBox units -------------------------------------- */
const OFF_LEFT = -130; // fully clear of the pill's left edge
const PARKED = 50; // side shutter lands on the parcel
const OFF_RIGHT = 350; // fully clear of the pill's right edge
const BAY_X = PARKED + 46; // 96, the middle of the open shutter
const ROAD_X = 89; // between the axles, clear of the rear wheel
const ROAD_Y = 36.5; // parcel centre on the road
const FLOOR_Y = 24.5; // parcel centre on the bay floor
const PARCEL_START_Y = -12; // above the pill's clip, so it drops INTO frame
const WHEEL_DEG = 7.639;
/* van__pitch pivots on the bottom-centre of its own box */
const PITCH_OX = 77.5;
const PITCH_OY = 34.5;
const SHUTTER_TOP = 8;
const BAY_H = 24;

/* ---- easing ------------------------------------------------------------ */
type Ease = (t: number) => number;

/* CSS cubic-bezier(), solved for x then sampled for y. */
function bezier(x1: number, y1: number, x2: number, y2: number): Ease {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sy = (t: number) => ((ay * t + by) * t + cy) * t;
  const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 6; i++) {
      const e = sx(t) - x;
      if (Math.abs(e) < 1e-5) return sy(t);
      const d = dx(t);
      if (Math.abs(d) < 1e-6) break;
      t -= e / d;
    }
    let lo = 0, hi = 1;
    t = x;
    for (let i = 0; i < 24; i++) {
      const v = sx(t);
      if (Math.abs(v - x) < 1e-5) break;
      if (v < x) lo = t; else hi = t;
      t = (lo + hi) / 2;
    }
    return sy(t);
  };
}

const LINEAR: Ease = (t) => t;
const EASE_OUT = bezier(0, 0, 0.58, 1);
/* A brake never overshoots: a van that rolls backwards for two frames on
   arrival is the one thing the eye catches. Arrival is a pure decelerate. */
const BRAKE = bezier(0.24, 0.62, 0.3, 1);
const LAUNCH = bezier(0.5, 0, 0.74, 0.52);
/* The settle back to level. Calm, critically damped, no overshoot. */
const SETTLE = bezier(0.22, 1, 0.36, 1);
const DROP = bezier(0.42, 0, 0.72, 1);
const SHUTTER_UP = bezier(0.3, 0.85, 0.35, 1);
const SHUTTER_DOWN = bezier(0.45, 0, 0.4, 1);
const HOP_RISE = bezier(0.2, 0.72, 0.4, 1);
const HOP_FALL = bezier(0.5, 0, 0.85, 0.6);

/* One animatable number. It captures `from` when `to()` is called. */
class Channel {
  v: number; a: number; b: number; t = 1; d = 0; e: Ease = LINEAR;
  constructor(v: number) { this.v = this.a = this.b = v; }
  to(b: number, d: number, e: Ease) {
    this.a = this.v; this.b = b; this.d = d; this.e = e; this.t = d > 0 ? 0 : 1;
    if (this.t === 1) this.v = b;
  }
  set(v: number) { this.v = this.a = this.b = v; this.t = 1; }
  tick(dt: number) {
    if (this.t >= 1) return false;
    this.t = Math.min(1, this.t + dt / this.d);
    this.v = this.a + (this.b - this.a) * this.e(this.t);
    return true;
  }
}

const reducedQuery = () =>
  typeof window !== "undefined" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;

const STYLES = `
.dp-root{
  --dp-brand:#f2a93b; --dp-cream:#f6f1e7; --dp-lamp:#ffd08a;
  --dp-asphalt-1:#2c2723; --dp-asphalt-2:#191512;
  --dp-shell:#f4eee2; --dp-shell-lit:#fffdf8; --dp-glass:#2a2622; --dp-tyre:#17140f;
  --dp-slat-a:#cfc6b4; --dp-slat-b:#a99e8b;
  --dp-kraft:#c98a4b; --dp-mint:#5be9a8; --dp-forest-1:#14402f; --dp-forest-2:#0b2a1e;
  --dp-ease-out:cubic-bezier(.22,1,.36,1);
  --dp-font:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
  position:relative; width:100%; max-width:356px;
  font-family:var(--dp-font);
}
.dp-cta{
  position:relative; display:grid; place-items:center;
  width:100%; height:62px; padding:0; border:0; border-radius:999px;
  overflow:hidden; isolation:isolate;
  font:inherit; color:var(--dp-cream); cursor:pointer;
  -webkit-tap-highlight-color:transparent;
  transition:transform 220ms var(--dp-ease-out);
}
.dp-cta::before,.dp-cta::after{ content:""; position:absolute; inset:0; z-index:0; border-radius:inherit; }
.dp-cta::before{
  background:linear-gradient(180deg,rgb(255 255 255 / .09),rgb(255 255 255 / 0) 42%),
    linear-gradient(180deg,var(--dp-asphalt-1),var(--dp-asphalt-2));
}
.dp-cta::after{
  background:linear-gradient(180deg,rgb(255 255 255 / .1),rgb(255 255 255 / 0) 44%),
    linear-gradient(180deg,var(--dp-forest-1),var(--dp-forest-2));
  opacity:0; transition:opacity 320ms var(--dp-ease-out);
}
@media (hover:hover){ .dp-cta:hover{ transform:translateY(-1px); } }
.dp-cta:active{ transform:translateY(0) scale(.988); }
.dp-cta:focus-visible{ outline:2px solid var(--dp-brand); outline-offset:3px; }
/* Busy is aria-disabled, not disabled: the button keeps focus while the van is out. */
.dp-cta[aria-disabled="true"]{ cursor:default; }
.dp-cta[aria-disabled="true"]:hover,.dp-cta[aria-disabled="true"]:active{ transform:none; }

.dp-labels{ position:relative; z-index:3; display:grid; grid-template-areas:"l"; place-items:center; }
/* visibility rides the fade so exactly one label is ever in the accessibility tree */
.dp-label{
  grid-area:l; display:flex; align-items:center; gap:9px;
  font-size:15px; font-weight:700; letter-spacing:-.005em; white-space:nowrap;
  transition:opacity 180ms linear, transform 320ms var(--dp-ease-out), visibility 180ms linear;
}
.dp-label--go{ opacity:1; visibility:visible; transform:none; }
.dp-label--done{ opacity:0; visibility:hidden; transform:translateY(9px); }
.dp-tick{
  width:19px; height:19px; flex:none; fill:none; stroke:var(--dp-mint);
  stroke-width:2.6; stroke-linecap:round; stroke-linejoin:round;
  stroke-dasharray:1; stroke-dashoffset:1;
  transition:stroke-dashoffset 420ms var(--dp-ease-out);
}

.dp-scene{ position:absolute; inset:0; z-index:1; opacity:0; transition:opacity 240ms linear; }
.dp-scene svg{ display:block; width:100%; height:100%; }

.dp-road-edge{ stroke:rgb(255 255 255 / .17); stroke-width:1; }
.dp-road-ticks{ stroke:rgb(255 255 255 / .1); stroke-width:1.6; stroke-linecap:round; }
.dp-pool-near{ stop-color:var(--dp-lamp); stop-opacity:.17; }
.dp-pool-far{ stop-color:var(--dp-lamp); stop-opacity:0; }

.dp-tyre{ fill:var(--dp-tyre); }
.dp-rim{ fill:var(--dp-shell); }
.dp-spokes{ stroke:var(--dp-tyre); stroke-width:1.1; stroke-linecap:round; fill:none; }
.dp-shell{ fill:var(--dp-shell); }
.dp-roof{ fill:var(--dp-shell-lit); }
.dp-stripe{ fill:var(--dp-brand); }
.dp-shade{ fill:rgb(23 20 15 / .12); }
.dp-glass{ fill:var(--dp-glass); }
.dp-seam{ stroke:rgb(23 20 15 / .22); stroke-width:.8; }
.dp-handle{ stroke:rgb(23 20 15 / .35); stroke-width:1.1; stroke-linecap:round; }
.dp-mirror{ stroke:var(--dp-glass); stroke-width:1.4; stroke-linecap:round; }
.dp-mark{ fill:#3a332c; font-family:var(--dp-font); font-size:5.4px; font-weight:800; letter-spacing:.5px; }
.dp-bay{ fill:#100d0b; }
.dp-bay-floor{ fill:#4a4038; }
.dp-bay-frame{ fill:none; stroke:rgb(23 20 15 / .3); stroke-width:1; }
.dp-slat{ fill:var(--dp-slat-a); }
.dp-slat-line,.dp-rail{ fill:var(--dp-slat-b); }

.dp-lamp{ fill:var(--dp-lamp); opacity:.34; transition:opacity 160ms linear; }
.dp-lamp--head{ opacity:.5; }
.dp-beam{ opacity:0; transition:opacity 260ms linear; }
.dp-beam-near{ stop-color:var(--dp-lamp); stop-opacity:.5; }
.dp-beam-far{ stop-color:var(--dp-lamp); stop-opacity:0; }
.dp-van.is-driving .dp-beam,.dp-van.is-driving .dp-lamp--head{ opacity:1; }
.dp-van.is-braking .dp-lamp--tail{ opacity:1; }

.dp-speed{ stroke:var(--dp-cream); stroke-width:1.4; stroke-linecap:round; opacity:0; transition:opacity 140ms linear; }
.dp-van.is-launching .dp-speed{ opacity:.5; transition-delay:90ms; }
.dp-dust{ fill:var(--dp-cream); opacity:0; }
.dp-van.is-launching .dp-dust{ animation:dp-dust 620ms var(--dp-ease-out) 40ms 1; }
@keyframes dp-dust{
  0%{ opacity:0; transform:translate(0,0) scale(.4); }
  22%{ opacity:.2; transform:translate(-3px,-1px) scale(.85); }
  100%{ opacity:0; transform:translate(-18px,-5px) scale(1.6); }
}

.dp-parcel-box{ fill:var(--dp-kraft); }
.dp-parcel-tape{ stroke:var(--dp-brand); stroke-width:1.5; }
.dp-parcel-label{ fill:var(--dp-shell); }

/* the phase table */
.dp-root[data-phase="running"] .dp-scene{ opacity:1; }
.dp-root[data-phase="running"] .dp-label--go,
.dp-root[data-phase="done"] .dp-label--go{ opacity:0; visibility:hidden; transform:translateY(-9px); }
.dp-root[data-phase="done"] .dp-cta::after{ opacity:1; }
.dp-root[data-phase="done"] .dp-label--done{ opacity:1; visibility:visible; transform:none; }
.dp-root[data-phase="done"] .dp-tick{ stroke-dashoffset:0; transition-delay:120ms; }

.dp-sr{ position:absolute; width:1px; height:1px; padding:0; margin:-1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; border:0; }

@media (max-width:420px){ .dp-cta{ height:58px; } .dp-label{ font-size:14px; } }
@media (forced-colors:active){ .dp-cta{ border:1px solid ButtonText; } }
/* No street, no van: a plain fade to the tick. */
@media (prefers-reduced-motion:reduce){
  .dp-scene{ display:none; }
  .dp-cta,.dp-cta:hover,.dp-cta:active{ transform:none; transition:none; }
  .dp-label,.dp-root[data-phase] .dp-label--go,.dp-root[data-phase] .dp-label--done{ transform:none; transition:opacity 300ms linear, visibility 300ms linear; }
  .dp-tick{ stroke-dashoffset:0; transition:none; }
}
`;

const BODY = "M4 34 L4 9 Q4 4 9 4 L80 4 L80 12 L97 12 L107 22 L112 22 Q117 22 117 28 L117 34 Z";
const TICK_XS = [6, 46, 86, 126, 166, 206, 246, 286];

function Wheel({ x, wheelRef }: { x: number; wheelRef: RefObject<SVGGElement> }) {
  return (
    <g transform={`translate(${x} 36.5)`}>
      <g ref={wheelRef}>
        <circle className="dp-tyre" r="7.5" />
        <circle className="dp-rim" r="4.2" />
        <path className="dp-spokes" d="M0 -4.2 L0 4.2 M-3.64 -2.1 L3.64 2.1 M-3.64 2.1 L3.64 -2.1" />
        <circle className="dp-tyre" r="1.5" />
      </g>
    </g>
  );
}

export default function DepotOrderButton({
  label = "Order Now",
  doneLabel = "Order Placed",
  doneMessage = "Order placed. Arriving Thursday 14 August. Tracking has been sent to your email.",
  onOrder,
  className = "",
}: DepotOrderButtonProps) {
  const [phase, setPhase] = useState<DepotPhase>("idle");
  const [said, setSaid] = useState("");

  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const id = (s: string) => `dp${uid}-${s}`;

  const vanRef = useRef<SVGGElement>(null);
  const liftRef = useRef<SVGGElement>(null);
  const pitchRef = useRef<SVGGElement>(null);
  const curtainRef = useRef<SVGRectElement>(null);
  const railRef = useRef<SVGRectElement>(null);
  const wheelARef = useRef<SVGGElement>(null);
  const wheelBRef = useRef<SVGGElement>(null);
  const parcelRef = useRef<SVGGElement>(null);
  const cutRef = useRef<SVGRectElement>(null);

  /* latest props, read by the engine without restarting it */
  const opts = useRef({ doneMessage, onOrder });
  opts.current = { doneMessage, onOrder };

  const api = useRef<{ press: () => void } | null>(null);

  useEffect(() => {
    const vx = new Channel(OFF_LEFT);
    const shutter = new Channel(1);
    const pitch = new Channel(0);
    const bob = new Channel(0);
    const px = new Channel(ROAD_X);
    const py = new Channel(PARCEL_START_Y);
    const all = [vx, shutter, pitch, bob, px, py];

    let state: DepotPhase = "idle";
    let aboard = false;
    let raf = 0, last = 0, alive = true;
    let timers: number[] = [];

    const draw = () => {
      const x = vx.v;
      vanRef.current?.setAttribute("transform", `translate(${x.toFixed(2)} 3.5)`);
      const spin = `rotate(${(x * WHEEL_DEG).toFixed(2)})`;
      wheelARef.current?.setAttribute("transform", spin);
      wheelBRef.current?.setAttribute("transform", spin);
      liftRef.current?.setAttribute("transform", `translate(0 ${bob.v.toFixed(3)})`);
      pitchRef.current?.setAttribute("transform", `rotate(${pitch.v.toFixed(3)} ${PITCH_OX} ${PITCH_OY})`);
      const s = shutter.v;
      curtainRef.current?.setAttribute(
        "transform",
        `translate(0 ${SHUTTER_TOP}) scale(1 ${s.toFixed(4)}) translate(0 ${-SHUTTER_TOP})`,
      );
      railRef.current?.setAttribute("transform", `translate(0 ${((s - 1) * BAY_H).toFixed(3)})`);
      parcelRef.current?.setAttribute("transform", `translate(${(px.v - x).toFixed(2)} ${py.v.toFixed(2)})`);
      /* hidden = (bay top 8 + 24 × shutter) − (parcel top 17). At shutter 1
         that is 15, the parcel's full height, so it is gone the instant the
         shutter is shut and never has to be switched off. */
      const hidden = aboard ? Math.max(0, s * BAY_H - 9) : -40;
      cutRef.current?.setAttribute("y", (-7.5 + hidden).toFixed(3));
    };

    const loop = (t: number) => {
      const dt = last ? Math.min(64, t - last) : 16.7;
      last = t;
      let moving = false;
      for (const c of all) moving = c.tick(dt) || moving;
      draw();
      if (moving) raf = requestAnimationFrame(loop);
      else { raf = 0; last = 0; }
    };
    const kick = () => {
      if (!raf && alive) { last = 0; raf = requestAnimationFrame(loop); }
    };

    const van = (add: string[], remove: string[] = []) => {
      const el = vanRef.current;
      if (!el) return;
      el.classList.remove(...remove);
      el.classList.add(...add);
    };

    const go = (next: DepotPhase) => { state = next; setPhase(next); };
    const clear = () => { timers.forEach(clearTimeout); timers = []; };

    /* Everything back to its mark, with no motion. */
    const reset = () => {
      van([], ["is-driving", "is-braking", "is-launching"]);
      aboard = false;
      vx.set(OFF_LEFT); shutter.set(1); pitch.set(0); bob.set(0);
      px.set(ROAD_X); py.set(PARCEL_START_Y);
      draw();
    };

    /* ---- the score: absolute ms from the press, so a late beat cannot
       push the ones after it out of step ----------------------------------- */
    const SCORE: [number, () => void][] = [
      /* the parcel is set down on the road */
      [80, () => py.to(ROAD_Y, 300, DROP)],

      /* the van arrives, and brakes */
      [260, () => { van(["is-driving"]); vx.to(PARKED, 880, BRAKE); }],
      [940, () => van(["is-braking"])],
      [1140, () => pitch.to(1.8, 150, EASE_OUT)], // nose dips
      [1300, () => { van([], ["is-driving", "is-braking"]); pitch.to(0, 360, SETTLE); }],

      /* the shutter goes up */
      [1380, () => shutter.to(0, 300, SHUTTER_UP)],

      /* the parcel hops aboard: rise, then fall onto the bay floor */
      [1810, () => { px.to(93, 210, LINEAR); py.to(17.5, 210, HOP_RISE); }],
      [2020, () => { px.to(BAY_X, 160, LINEAR); py.to(FLOOR_Y, 160, HOP_FALL); }],
      [2180, () => { aboard = true; bob.to(1.5, 90, EASE_OUT); }], // the springs take the weight
      [2270, () => bob.to(0, 320, SETTLE)],

      /* the shutter comes down over it */
      [2420, () => shutter.to(1, 280, SHUTTER_DOWN)],

      /* squat on the back axle, and go */
      [2760, () => pitch.to(-2, 160, EASE_OUT)],
      [2920, () => {
        van(["is-driving", "is-launching"]);
        vx.to(OFF_RIGHT, 760, LAUNCH);
        pitch.to(0.5, 340, SETTLE);
      }],
      [3260, () => pitch.to(0, 300, EASE_OUT)],

      /* and the pill closes behind it */
      [3700, () => {
        van([], ["is-driving", "is-launching"]);
        go("done");
        setSaid(opts.current.doneMessage);
      }],
    ];

    const runStill = () => {
      clear();
      reset();
      go("done");
      setSaid(opts.current.doneMessage);
    };

    const run = () => {
      reset();
      go("running");
      setSaid("Placing your order…");
      timers = SCORE.map(([at, beat]) =>
        window.setTimeout(() => { if (alive) { beat(); kick(); } }, at),
      );
    };

    const press = () => {
      if (state === "running") return; // the van is already out
      if (state === "done") { clear(); reset(); go("idle"); setSaid(""); return; }
      opts.current.onOrder?.();
      if (reducedQuery()?.matches) runStill();
      else run();
    };

    /* Someone who turns motion off mid-run gets the outcome, not a frozen van. */
    const mq = reducedQuery();
    const onMotion = (e: MediaQueryListEvent) => { if (e.matches && state === "running") runStill(); };
    mq?.addEventListener("change", onMotion);

    api.current = { press };
    reset();

    return () => {
      alive = false;
      clear();
      cancelAnimationFrame(raf);
      mq?.removeEventListener("change", onMotion);
      api.current = null;
    };
  }, []);

  const onClick = useCallback(() => api.current?.press(), []);
  const running = phase === "running";
  /* The name has to be right in all three phases: the visible label when
     idle, a name while the pill is a street with no words in it, and what
     pressing it does next once it is a tick. */
  const name = running
    ? "Placing your order"
    : phase === "done"
      ? `${doneLabel} — start a new order`
      : undefined;

  return (
    <div className={`dp-root ${className}`} data-phase={phase}>
      <style>{STYLES}</style>
      <button
        type="button"
        className="dp-cta"
        aria-label={name}
        aria-disabled={running || undefined}
        aria-busy={running || undefined}
        onClick={onClick}
      >
        {/* The street lives inside the pill's own clip, so the van enters and
            leaves through its rounded ends. One viewBox unit is one CSS pixel
            at the design height; `slice` lets the road run off both sides. */}
        <span className="dp-scene" aria-hidden="true">
          <svg viewBox="0 0 332 62" preserveAspectRatio="xMidYMid slice" focusable="false">
            <defs>
              <clipPath id={id("body")} clipPathUnits="userSpaceOnUse">
                <path d={BODY} />
              </clipPath>
              {/* slats in a pattern, so scaling the curtain compresses them */}
              <pattern id={id("slats")} width="4" height="3.4" patternUnits="userSpaceOnUse">
                <rect className="dp-slat" width="4" height="3.4" />
                <rect className="dp-slat-line" width="4" height="1.1" y="2.3" />
              </pattern>
              <linearGradient id={id("beam")} x1="0" y1="0" x2="1" y2="0">
                <stop className="dp-beam-near" offset="0" />
                <stop className="dp-beam-far" offset="1" />
              </linearGradient>
              <radialGradient id={id("pool")} cx=".5" cy="1" r=".72">
                <stop className="dp-pool-near" offset="0" />
                <stop className="dp-pool-far" offset="1" />
              </radialGradient>
              {/* the parcel's cut, in its own coordinates; moved by the shutter */}
              <clipPath id={id("cut")} clipPathUnits="userSpaceOnUse">
                <rect ref={cutRef} x="-20" y="-47.5" width="40" height="60" />
              </clipPath>
            </defs>

            {/* the road */}
            <g>
              <ellipse cx="128" cy="47.5" rx="86" ry="15" fill={`url(#${id("pool")})`} />
              <line className="dp-road-edge" x1="-20" y1="47.5" x2="352" y2="47.5" />
              <g className="dp-road-ticks">
                {TICK_XS.map((x) => (
                  <line key={x} x1={x} y1="53" x2={x + 18} y2="53" />
                ))}
              </g>
            </g>

            {/* the van: everything below reads its one travel number */}
            <g ref={vanRef} className="dp-van" transform={`translate(${OFF_LEFT} 3.5)`}>
              <g className="dp-speed">
                <line x1="-24" y1="12" x2="-6" y2="12" />
                <line x1="-30" y1="21" x2="-8" y2="21" />
                <line x1="-22" y1="30" x2="-5" y2="30" />
              </g>
              <g className="dp-dust">
                <circle cx="10" cy="41" r="3.4" />
                <circle cx="1" cy="38" r="2.6" />
                <circle cx="-6" cy="42" r="2" />
              </g>

              {/* body: bobs on its springs (lift) and tips on its nose (pitch) */}
              <g ref={liftRef}>
                <g ref={pitchRef}>
                  <path className="dp-shell" d={BODY} />
                  <g clipPath={`url(#${id("body")})`}>
                    <rect className="dp-stripe" x="0" y="26.5" width="122" height="4" />
                    <rect className="dp-shade" x="0" y="30.5" width="122" height="4" />
                    <rect className="dp-roof" x="0" y="4" width="82" height="2.6" />
                  </g>

                  {/* the cargo bay, and the roller shutter that closes it */}
                  <rect className="dp-bay" x="30" y="8" width="32" height="24" rx="1.2" />
                  <rect className="dp-bay-floor" x="30" y="30.6" width="32" height="1.4" />
                  <rect ref={curtainRef} x="30" y="8" width="32" height="24" fill={`url(#${id("slats")})`} />
                  <rect ref={railRef} className="dp-rail" x="29.4" y="30" width="33.2" height="2.2" rx="1.1" />
                  <rect className="dp-bay-frame" x="29.4" y="7.4" width="33.2" height="25.2" rx="1.6" />

                  {/* cab: a door window and a raked windscreen either side of the A-pillar */}
                  <path className="dp-glass" d="M82.5 14 L89.4 14 L89.4 21 L82.5 21 Z" />
                  <path className="dp-glass" d="M91 14 L96 14 L103.6 21 L91 21 Z" />
                  <line className="dp-seam" x1="80.8" y1="12.4" x2="80.8" y2="33" />
                  <line className="dp-handle" x1="83.6" y1="24.4" x2="87.4" y2="24.4" />
                  <path className="dp-mirror" d="M96.6 12.6 L100.4 10.4" />

                  <text className="dp-mark" x="7.5" y="19.4">DEPOT</text>

                  <rect className="dp-lamp dp-lamp--tail" x="4.4" y="24" width="2.6" height="4.4" rx="1.2" />
                  <rect className="dp-lamp dp-lamp--head" x="113.6" y="23.8" width="3.4" height="3.6" rx="1.4" />
                  <path className="dp-beam" d="M116 24 L155 16 L155 34 L116 29 Z" fill={`url(#${id("beam")})`} />
                </g>
              </g>

              {/* wheels: the outer g places them, the inner g only turns */}
              <Wheel x={22} wheelRef={wheelARef} />
              <Wheel x={99} wheelRef={wheelBRef} />

              {/* The parcel is a child of the van but cancels its travel, so it
                  stands still on the road while the van drives to it. Drawn last:
                  on a side view the thing on the pavement is in front. */}
              <g ref={parcelRef} transform={`translate(${ROAD_X - OFF_LEFT} ${PARCEL_START_Y})`}>
                <g clipPath={`url(#${id("cut")})`}>
                  <rect className="dp-parcel-box" x="-7.5" y="-7.5" width="15" height="15" rx="1.4" />
                  <path className="dp-parcel-tape" d="M-7.5 -1.4 L7.5 -1.4 M1.2 -7.5 L1.2 7.5" />
                  <rect className="dp-parcel-label" x="-5.4" y="-6" width="5.2" height="3.6" rx=".8" />
                </g>
              </g>
            </g>
          </svg>
        </span>

        {/* Both labels share one grid cell: the pill is the same size in every phase. */}
        <span className="dp-labels">
          <span className="dp-label dp-label--go">{label}</span>
          <span className="dp-label dp-label--done">
            <svg className="dp-tick" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M4.6 12.7 L9.6 17.6 L19.4 7.2" pathLength={1} />
            </svg>
            {doneLabel}
          </span>
        </span>
      </button>
      <p className="dp-sr" role="status" aria-live="polite">{said}</p>
    </div>
  );
}
