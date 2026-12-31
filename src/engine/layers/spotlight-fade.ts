/**
 * The spotlight's fade (sand-4ft.3): every feature on the map moves between
 * full strength and stepped back at its own pace.
 *
 * Per feature, because the light usually passes from one subject to another
 * rather than going on or off: some features step back while others come
 * forward and the rest hold still. MapLibre transitions only a paint property
 * that is one constant for a whole layer, so the opacity is feature state,
 * moved here a frame at a time.
 */
import { easeInOut } from '../../styles/motion.js';
import {
  RECEDED_OPACITY,
  RECEDING_SOURCES,
  recede,
  recedes,
  syncPackLayers,
  type PackHost,
  type PackLayer,
} from './pack-layers.js';

export interface FadeHost extends PackHost {
  setFeatureState(target: { source: string; id: string }, state: { opacity: number }): unknown;
}

interface Fade {
  /** The opacity on the map now. */
  opacity: number;
  from: number;
  to: number;
  /** How long it has been under way, in ms. */
  elapsed: number;
}

export interface SpotlightFade {
  /** Draw these layers, fading over `duration` ms whatever has changed sides. */
  draw(layers: readonly PackLayer[], duration: number): void;
  /** Let go of the map: it is being removed, or given another style. */
  stop(): void;
}

/**
 * The most one frame can move a fade on, in ms. A new beat re-lays the whole
 * map, and the long frame that costs would otherwise use up the fade unseen.
 */
const LONGEST_FRAME = 50;

/** One per style: a new style has none of the last one's feature state. */
export function createSpotlightFade(map: FadeHost): SpotlightFade {
  /** By feature id. A token, its trail and its label share one, and fade as one. */
  const fades = new Map<string, Fade>();
  let layers: readonly PackLayer[] = [];
  let duration = 0;
  let raf = 0;
  /** The last frame's time, while anything is moving. */
  let last: number | undefined;

  const show = (id: string, fade: Fade, opacity: number) => {
    if (fade.opacity === opacity) return;
    fade.opacity = opacity;
    for (const source of RECEDING_SOURCES) map.setFeatureState({ source, id }, { opacity });
  };
  /**
   * Whatever is not at full strength stays in the receded layers, so a feature
   * coming forward changes layer only once it has arrived.
   */
  const sync = () =>
    syncPackLayers(
      map,
      recede(layers, (id) => {
        const fade = fades.get(id);
        return !fade || (fade.to === 1 && fade.opacity === 1);
      }),
    );

  const step = (now: number) => {
    raf = 0;
    const passed = Math.min(LONGEST_FRAME, now - (last ?? now));
    last = now;
    let moving = false;
    let arrived = false;
    for (const [id, fade] of fades) {
      if (fade.opacity === fade.to) continue;
      fade.elapsed += passed;
      const t = Math.min(1, fade.elapsed / duration);
      show(id, fade, t < 1 ? fade.from + (fade.to - fade.from) * easeInOut(t) : fade.to);
      if (t < 1) moving = true;
      else if (fade.to === 1) arrived = true;
    }
    if (arrived) sync();
    if (moving) raf = requestAnimationFrame(step);
    else last = undefined;
  };

  let present = new Set<string>();
  return {
    draw(next, ms) {
      layers = next;
      duration = ms;
      const targets = new Map<string, number>();
      for (const l of next) {
        if (!recedes(l.id)) continue;
        for (const { properties } of l.features)
          targets.set(String(properties['id']), properties['receded'] ? RECEDED_OPACITY : 1);
      }
      const jumps: [string, Fade, number][] = [];
      let moving = false;
      for (const [id, to] of targets) {
        let fade = fades.get(id);
        if (!fade) fades.set(id, (fade = { opacity: 1, from: 1, to: 1, elapsed: 0 }));
        if (fade.to !== to) {
          fade.from = fade.opacity;
          fade.to = to;
          fade.elapsed = 0;
        }
        if (fade.opacity === to) continue;
        // What was not on the map has nothing to fade from.
        if (ms === 0 || !present.has(id)) jumps.push([id, fade, to]);
        else moving = true;
      }
      present = new Set(targets.keys());
      // Feature state needs its source, which the first draw has yet to add.
      if (!RECEDING_SOURCES.every((s) => map.getSource(s))) syncPackLayers(map, next);
      for (const jump of jumps) show(...jump);
      sync();
      if (moving && !raf) raf = requestAnimationFrame(step);
    },
    stop() {
      cancelAnimationFrame(raf);
      raf = 0;
    },
  };
}
