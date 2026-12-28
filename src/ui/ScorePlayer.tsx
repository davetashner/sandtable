/**
 * The background score (sand-1l0.34, ADR 0008).
 *
 * Rules the ADR sets and this component keeps:
 *   - never autoplay. Off by default; the first sound follows a click, which
 *     is also what browsers require. The choice is remembered.
 *   - crossfade on a stage change, never restart. Changes settle for a moment
 *     first, so scrubbing the timeline across three stages slides rather than
 *     stutters.
 *   - silence is a cue. Where the score declares it — 22 August — the music
 *     fades out and stays out, and the control says so.
 *   - a narrating voice comes first: the score drops 10 dB while one speaks.
 *   - nothing is signalled by audio alone: the control names the cue in text.
 */
import { useCallback, useEffect, useId, useRef, useState, type RefObject } from 'react';
import { useClockSelector, useViewState } from '../engine/ClockContext.js';
import { sameFields } from '../engine/equality.js';
import { createMixer, dbToGain, type Mixer } from '../engine/mixer.js';
import { useNarrationSpeaking } from '../engine/narration-context.js';
import { bedFor, cueFor, type ScoreState } from '../engine/score.js';
import { cueById } from '../packs/audio-index.js';
import type { ScoreEntry } from '../packs/schema/index.js';
import { play, playableSrc } from './audio-element.js';
import { useDismiss } from './useDismiss.js';
import './score.css';

/** Long enough to be inaudible as a change, short enough to keep up. */
const FADE_MS = 3500;
/** Silence is deliberate, so it arrives more slowly than a change of cue. */
const SILENCE_FADE_MS = 6000;
/** A stage change has to hold this long before the score follows it. */
const SETTLE_MS = 600;
/** How far the score drops under a narrating voice, and how fast it goes and returns. */
const DUCK_GAIN = dbToGain(-10);
const DUCK_MS = 400;
const UNDUCK_MS = 1200;
/** Every score cue is normalised to −20 LUFS, so one volume serves. */
const VOLUME = 1;

const KEY = 'sandtable:score';

function remembered(): boolean {
  try {
    return window.localStorage.getItem(KEY) === '1';
  } catch {
    return false; // private mode: silent, never crash
  }
}

function remember(on: boolean) {
  try {
    window.localStorage.setItem(KEY, on ? '1' : '0');
  } catch {
    /* storage unavailable — the choice just does not survive a reload */
  }
}

/**
 * The on/off choice, remembered. It is false on the first render whatever the
 * reader chose last time — the ADR's "never autoplay" rule is that the first
 * sound follows a click — and the remembered value arrives on mount.
 */
function useRemembered(): [boolean, () => void] {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => setEnabled(remembered()), []);
  const toggle = useCallback(() => {
    setEnabled((on) => {
      remember(!on);
      return !on;
    });
  }, []);
  return [enabled, toggle];
}

/**
 * The cue, on two elements so one can come up while the other goes down. It
 * returns the two refs to mount and the id of whatever is up, which is what
 * the control names in text. `bed` is here only because turning the score off
 * silences the bed along with the cue; what the bed plays is `useBed`'s.
 */
function useCue(
  mixer: Mixer,
  enabled: boolean,
  wanted: string | undefined,
  silent: boolean,
  bed: RefObject<HTMLAudioElement | null>,
) {
  const [playing, setPlaying] = useState<string | undefined>(undefined);
  const a = useRef<HTMLAudioElement | null>(null);
  const b = useRef<HTMLAudioElement | null>(null);
  const active = useRef<'a' | 'b'>('a');
  const cancels = useRef<(() => void)[]>([]);

  const stopFades = useCallback(() => {
    for (const c of cancels.current) c();
    cancels.current = [];
  }, []);

  useEffect(() => {
    if (!enabled) {
      // Fade out whatever is up, then stop both.
      stopFades();
      for (const ref of [a, b, bed]) {
        const el = ref.current;
        if (el && !el.paused) cancels.current.push(mixer.fade(el, 0, FADE_MS, () => el.pause()));
      }
      setPlaying(undefined);
      return;
    }

    const timer = window.setTimeout(() => {
      const current = active.current === 'a' ? a.current : b.current;
      const idle = active.current === 'a' ? b.current : a.current;

      if (!wanted) {
        if (current && !current.paused) {
          stopFades();
          cancels.current.push(
            mixer.fade(current, 0, silent ? SILENCE_FADE_MS : FADE_MS, () => current.pause()),
          );
        }
        setPlaying(undefined);
        return;
      }

      const entry = cueById(wanted);
      if (!entry || !idle) return;
      if (current && !current.paused && current.dataset['cue'] === wanted) {
        setPlaying(wanted);
        return; // already the right cue; leave it alone
      }

      stopFades();
      idle.dataset['cue'] = wanted;
      idle.loop = entry.loop;
      mixer.set(idle, 0);
      const src = playableSrc(idle, entry);
      if (idle.getAttribute('src') !== src) idle.setAttribute('src', src);
      play(idle);
      cancels.current.push(mixer.fade(idle, VOLUME, FADE_MS));
      if (current && !current.paused) {
        cancels.current.push(mixer.fade(current, 0, FADE_MS, () => current.pause()));
      }
      active.current = active.current === 'a' ? 'b' : 'a';
      setPlaying(wanted);
    }, SETTLE_MS);

    return () => window.clearTimeout(timer);
  }, [mixer, enabled, wanted, silent, stopFades, bed]);

  useEffect(() => () => stopFades(), [stopFades]);

  return { a, b, playing };
}

/**
 * The bed rides on top of whatever the cue is doing, and answers only to
 * whether a vignette is on screen.
 */
function useBed(
  mixer: Mixer,
  enabled: boolean,
  wantedBed: string | undefined,
  el: RefObject<HTMLAudioElement | null>,
) {
  const fades = useRef<(() => void)[]>([]);

  useEffect(() => {
    const bed = el.current;
    if (!bed) return;
    for (const c of fades.current) c();
    fades.current = [];

    if (!enabled || !wantedBed) {
      if (!bed.paused) fades.current.push(mixer.fade(bed, 0, FADE_MS, () => bed.pause()));
      return;
    }
    const entry = cueById(wantedBed);
    if (!entry) return;
    bed.loop = entry.loop;
    const src = playableSrc(bed, entry);
    if (bed.getAttribute('src') !== src) {
      bed.setAttribute('src', src);
      mixer.set(bed, 0);
    }
    if (bed.paused) {
      mixer.set(bed, 0);
      play(bed);
    }
    // The -9 dB trim is baked in at encode time, so the element plays at full.
    fades.current.push(mixer.fade(bed, VOLUME, FADE_MS));
    return;
  }, [mixer, enabled, wantedBed, el]);

  useEffect(
    () => () => {
      for (const c of fades.current) c();
    },
    [],
  );
}

/**
 * What the score is doing, on screen for as long as it is on (ADR 0008: nothing
 * is signalled by audio alone). The cue's name, or that the silence is meant,
 * is always in view; pressing it gives the name in full and the pack's reason
 * for a silence, which is a sentence too long for the header.
 */
function ScoreReadout({ label, note }: { label: string; note: string | undefined }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useId();
  const close = useCallback((returnFocus?: boolean) => {
    setOpen(false);
    if (returnFocus) trigger.current?.focus();
  }, []);
  useDismiss(open, close, root);

  return (
    <div className="score__readout" ref={root}>
      <button
        ref={trigger}
        type="button"
        className="score__now"
        aria-label={`Now in the score: ${label}`}
        aria-expanded={open}
        aria-controls={open ? panel : undefined}
        onClick={() => setOpen((was) => !was)}
      >
        <span className="score__now-label">{label}</span>
        <span aria-hidden="true">{open ? '▴' : '▾'}</span>
      </button>
      {open ? (
        <div className="score__panel" id={panel}>
          <p className="score__cue">{label}</p>
          {note ? <p className="score__note">{note}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

export interface ScorePlayerProps {
  score: ScoreEntry[];
  /** True while the opening sequence is on screen. */
  opening?: boolean;
  /** True while a first-person vignette is on screen; brings the bed in. */
  vignette?: boolean;
}

export function ScorePlayer({ score, opening, vignette }: ScorePlayerProps) {
  const { focus, branch } = useViewState();
  const [enabled, toggle] = useRemembered();
  const [mixer] = useState(createMixer);

  // The music steps back while a voice is reading and returns when it stops.
  const speaking = useNarrationSpeaking();
  useEffect(
    () => (speaking ? mixer.duck(DUCK_GAIN, DUCK_MS) : mixer.duck(1, UNDUCK_MS)),
    [mixer, speaking],
  );

  const at = (t: number): ScoreState => ({ t, focus, branch, opening, vignette });
  const verdict = useClockSelector((s) => cueFor(score, at(s.now)), sameFields);
  const wanted = verdict.cue;
  const wantedBed = useClockSelector((s) => bedFor(score, at(s.now)));

  // A bed joins the cue rather than replacing it, so it gets its own element —
  // and it is declared here because both hooks reach for it: the bed follows
  // the vignette, and turning the score off silences cue and bed together.
  const bed = useRef<HTMLAudioElement | null>(null);
  const { a, b, playing } = useCue(mixer, enabled, wanted, verdict.silent, bed);
  useBed(mixer, enabled, wantedBed, bed);

  // Where `volume` is ignored the mixer needs a gesture before it can fade or
  // duck. Turning the score on is one; for a remembered choice, or after a phone
  // call has suspended the audio, it is the reader's next click or key.
  const activate = useCallback(
    () => mixer.activate([a.current, b.current, bed.current]),
    [mixer, a, b],
  );
  useEffect(() => mixer.open(), [mixer]);
  useEffect(() => {
    if (!enabled) return;
    document.addEventListener('click', activate, true);
    document.addEventListener('keydown', activate, true);
    return () => {
      document.removeEventListener('click', activate, true);
      document.removeEventListener('keydown', activate, true);
    };
  }, [enabled, activate]);

  const nowPlaying = playing ? cueById(playing) : undefined;
  const label = !enabled
    ? 'Score off'
    : verdict.silent
      ? 'Silent here'
      : nowPlaying
        ? nowPlaying.title
        : 'Score on';
  const note = enabled && verdict.silent ? verdict.entry?.note : undefined;

  return (
    <div className="score">
      <button
        type="button"
        className="score__toggle"
        // The name says what the control is; the state is aria-pressed and the
        // cue is announced separately. A name that changed to the cue title
        // would leave a screen reader user with a button that renames itself.
        aria-label="Background score"
        aria-pressed={enabled}
        onClick={() => {
          if (!enabled) activate();
          toggle();
        }}
        title={
          enabled ? 'Turn the background score off' : 'Play the background score (off by default)'
        }
      >
        <span aria-hidden="true" className="score__glyph">
          ♪
        </span>
        {enabled ? null : (
          <span aria-hidden="true" className="score__label">
            {label}
          </span>
        )}
      </button>
      {enabled ? <ScoreReadout label={label} note={note} /> : null}
      {/* The readout shows what the score is doing; this announces it. */}
      <p className="score__status" role="status">
        <span>{label}</span>
        {note ? <span> {note}</span> : null}
      </p>
      {/* Two elements, so a cue can come up while the last one goes down. */}
      <audio ref={a} preload="none" />
      <audio ref={b} preload="none" />
      <audio ref={bed} preload="none" />
    </div>
  );
}

export default ScorePlayer;
