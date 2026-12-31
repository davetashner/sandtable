/**
 * Motion tokens and easing helpers — the single source of truth for timing and
 * reduced-motion across CSS and JavaScript (`sand-neh.4`, `docs/motion.md`).
 *
 * `src/styles/tokens.ts` renders these durations and easings into CSS custom
 * properties (`--dur-*`, `--ease-*`) in `src/styles/tokens.css`, while WebGL
 * camera flights, spotlight crossfades, highlight pulses, and React timers
 * import the same numbers directly so CSS and JS cannot drift.
 *
 * Kept separate from `tokens.ts` (which holds palette tables and contrast
 * helpers for tests and the gallery) so runtime code pulls in only these
 * constants and helpers.
 */

export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/**
 * Cubic-Bézier control points `[x1, y1, x2, y2]` shared by CSS (`--ease-*`)
 * and JavaScript (`easeOut`, `easeInOut`) so both layers evaluate the exact
 * same curve. All `x` and `y` coordinates stay inside `[0, 1]` for monotonic
 * progress with zero overshoot.
 */
export const EASING_CURVES = {
  /** Brisk departure, unhurried settle, zero overshoot — UI transitions, entrances, pulse. */
  out: [0.2, 0.7, 0.2, 1],
  /** Symmetrical ease-in-out, zero velocity at both ends — camera flights & spotlight crossfades. */
  inOut: [0.42, 0, 0.58, 1],
} as const satisfies Record<string, readonly [number, number, number, number]>;

export const MOTION = {
  /** Durations in milliseconds. */
  duration: {
    /** Hover/focus state shifts, tooltip/label fades, popovers, gauge updates. */
    fast: 120,
    /** Surface & panel entrances, bottom-sheet detents, photo tone reveal, map spotlight fade. */
    base: 260,
    /** Per-line stagger on the opening sequence display headline. */
    stagger: 70,
    /** One cycle of the map highlight beacon pulse (finite — see `pulseCount`). */
    pulse: 700,
    /** Deliberate map camera flight (chapter step, battle zoom-in, tour step, opening). */
    camera: 1400,
    /** Slower map camera flight during voice narration choreography. */
    cameraNarrated: 2400,
  },
  /** CSS easing functions derived directly from `EASING_CURVES`. */
  easing: {
    out: `cubic-bezier(${EASING_CURVES.out[0]}, ${EASING_CURVES.out[1]}, ${EASING_CURVES.out[2]}, ${EASING_CURVES.out[3]})`,
    inOut: `cubic-bezier(${EASING_CURVES.inOut[0]}, ${EASING_CURVES.inOut[1]}, ${EASING_CURVES.inOut[2]}, ${EASING_CURVES.inOut[3]})`,
  },
  /**
   * MapLibre `flyTo` / `fitBounds` zoom-arc curve factor: slightly flatter than
   * MapLibre's default 1.42 so flights glide across the theatre instead of
   * swooping up into orbit and plummeting back down.
   */
  cameraCurve: 1.3,
  /** Highlight ring pulses twice and then holds still — never an infinite loop. */
  pulseCount: 2,
} as const;

/**
 * Evaluate the CSS `cubic-bezier(x1, y1, x2, y2)` easing curve at progress `t`
 * in `[0, 1]` using safeguarded Newton-Raphson inversion of `B_x(u) = t`.
 */
function evalCubicBezier(
  t: number,
  [x1, y1, x2, y2]: readonly [number, number, number, number],
): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sampleX = (u: number) => ((ax * u + bx) * u + cx) * u;
  const slopeX = (u: number) => (3 * ax * u + 2 * bx) * u + cx;

  let lo = 0;
  let hi = 1;
  let u = t;
  for (let i = 0; i < 12; i++) {
    const err = sampleX(u) - t;
    if (Math.abs(err) < 1e-10) break;
    if (err < 0) lo = u;
    else hi = u;
    const slope = slopeX(u);
    const next = slope > 1e-6 ? u - err / slope : (lo + hi) / 2;
    u = next > lo && next < hi ? next : (lo + hi) / 2;
  }
  return ((ay * u + by) * u + cy) * u;
}

/**
 * Deceleration curve matching `--ease-out` (`cubic-bezier(0.2, 0.7, 0.2, 1)`)
 * for expanding highlights and elements arriving at rest. Monotonic on [0, 1],
 * zero overshoot.
 */
export function easeOut(t: number): number {
  return evalCubicBezier(t, EASING_CURVES.out);
}

/**
 * Symmetrical ease-in-out curve matching `--ease-in-out`
 * (`cubic-bezier(0.42, 0, 0.58, 1)`) for map camera flights and per-feature
 * spotlight crossfades. Zero velocity at both ends, zero overshoot.
 */
export function easeInOut(t: number): number {
  return evalCubicBezier(t, EASING_CURVES.inOut);
}

/**
 * Live check for `prefers-reduced-motion: reduce`. Read at call time rather
 * than cached at module load, so changing the OS setting takes effect on the
 * next transition. Safe in SSR, Node scripts, and jsdom where `matchMedia` may
 * be absent.
 */
export function prefersReducedMotion(): boolean {
  const mm = (globalThis as { matchMedia?: (q: string) => { matches: boolean } }).matchMedia;
  return typeof mm === 'function' && mm.call(globalThis, REDUCED_MOTION_QUERY).matches;
}

/** Return `0` under `prefers-reduced-motion: reduce` (or for non-positive durations), else `ms`. */
export function motionDuration(ms: number): number {
  if (ms <= 0 || prefersReducedMotion()) return 0;
  return ms;
}
