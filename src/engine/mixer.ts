/**
 * Volume for the score's audio elements, as two numbers multiplied: the level
 * each element's own fades have reached, and one gain over all of them. Ducking
 * moves only the second, so a crossfade that runs while a voice is speaking
 * lands where it should, and lifting the duck needs no memory of what was up.
 *
 * The product goes to `el.volume`, except where the platform ignores that, as
 * iOS does. There each element is routed through a Web Audio GainNode instead,
 * from inside a reader's gesture, because a context made outside one is silent.
 */
const STEP_MS = 50;
/** iOS can report a volume it is about to discard, so the probe looks again after this. */
const PROBE_MS = 100;
/** Smooths each step of a ramp; a bare jump in gain can click. */
const SMOOTH_S = 0.015;

export const dbToGain = (db: number): number => 10 ** (db / 20);

const clamp = (v: number) => Math.min(1, Math.max(0, v));

/**
 * Step a value to `to` over `ms`, then run `done`. Returns a cancel function.
 * It goes by the clock and not by counting steps, because a page busy drawing
 * the map runs its timers late and a duck has to beat the voice.
 */
function ramp(from: number, to: number, ms: number, step: (v: number) => void, done?: () => void) {
  const start = performance.now();
  const id = window.setInterval(() => {
    const part = Math.min(1, (performance.now() - start) / ms);
    step(from + (to - from) * part);
    if (part === 1) {
      window.clearInterval(id);
      done?.();
    }
  }, STEP_MS);
  return () => window.clearInterval(id);
}

export interface Mixer {
  /** Put an element at a level now. */
  set: (el: HTMLMediaElement, level: number) => void;
  /** Fade an element to a level. Returns a cancel function. */
  fade: (el: HTMLMediaElement, to: number, ms: number, done?: () => void) => () => void;
  /** Ramp the gain over everything. Returns a cancel function. */
  duck: (gain: number, ms: number) => () => void;
  /** Find out whether this platform honours `volume`. Returns the clean-up. */
  open: () => () => void;
  /**
   * Call from a user gesture, with every element that will play. Does nothing
   * where `volume` works; elsewhere it routes them through Web Audio, and
   * resumes the context if the system has suspended it. It never plays anything.
   */
  activate: (els: (HTMLMediaElement | null)[]) => void;
}

export function createMixer(): Mixer {
  const levels = new Map<HTMLMediaElement, number>();
  const nodes = new Map<HTMLMediaElement, GainNode>();
  let gain = 1;
  let fixedVolume = false;
  let ctx: AudioContext | undefined;

  const set = (el: HTMLMediaElement, level: number) => {
    levels.set(el, clamp(level));
    const out = clamp(clamp(level) * gain);
    const node = nodes.get(el);
    if (node) node.gain.setTargetAtTime(out, node.context.currentTime, SMOOTH_S);
    else el.volume = out;
  };

  const route = (el: HTMLMediaElement, context: AudioContext) => {
    const node = context.createGain();
    node.gain.value = clamp((levels.get(el) ?? 0) * gain);
    context.createMediaElementSource(el).connect(node).connect(context.destination);
    nodes.set(el, node);
    // Loading inside the gesture is what lets a later crossfade play this
    // element from a timer. One that is already playing needs no permission.
    if (el.paused) el.load();
  };

  return {
    set,
    fade: (el, to, ms, done) => ramp(levels.get(el) ?? el.volume, to, ms, (v) => set(el, v), done),
    duck(to, ms) {
      if (to === gain) return () => {};
      return ramp(gain, to, ms, (v) => {
        gain = v;
        for (const [el, level] of levels) set(el, level);
      });
    },
    open() {
      const probe = document.createElement('audio');
      probe.volume = 0.5;
      const look = () => {
        fixedVolume = probe.volume !== 0.5;
      };
      look();
      const id = window.setTimeout(look, PROBE_MS);
      return () => {
        window.clearTimeout(id);
        nodes.clear();
        ctx?.close().catch(() => {});
        ctx = undefined;
      };
    },
    activate(els) {
      if (!fixedVolume || typeof AudioContext === 'undefined') return;
      try {
        ctx ??= new AudioContext();
        if (ctx.state !== 'running') ctx.resume().catch(() => {});
        for (const el of els) if (el && !nodes.has(el)) route(el, ctx);
      } catch {
        /* no context to be had: the score plays on at its own level */
      }
    },
  };
}
