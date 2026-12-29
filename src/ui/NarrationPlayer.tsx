/**
 * A voice reading the beat or the tour step aloud (sand-vys.15, ADR 0008).
 *
 * It never starts itself, including after an auto-advance: each reading follows
 * a press, and nothing is fetched before the first one. The words are the prose
 * already on screen, so a reader who never presses it misses nothing.
 *
 * It reports on the narration channel: that a reading is under way, which holds
 * a tour on its step; that it can be heard, which ducks the score; and which
 * recording it is and how far in, which moves the map (sand-4ft.5). Until the
 * first sound only the first is true, so the map waits for the voice; if the
 * recording buffers later, the map stays where the voice left it.
 */
import { useEffect, useRef, useState } from 'react';
import {
  NARRATION_RATES,
  useNarrationChannel,
  useNarrationRate,
} from '../engine/narration-context.js';
import { OWNS_KEYS } from '../engine/shortcuts.js';
import type { AudioIndexEntry } from '../packs/audio-index.js';
import { play, playableSrc } from './audio-element.js';
import './narration.css';

const clockTime = (s: number) =>
  `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export interface NarrationPlayerProps {
  entry: AudioIndexEntry;
  /** The reader pressed play. */
  onStart?: () => void;
  /** The recording reached its end; pausing is not this. */
  onFinished?: () => void;
  /** Whether finishing moves the story on. The caller does the moving. */
  autoAdvance?: boolean;
  /** Absent: no toggle, because something else on screen already owns the choice. */
  onSetAutoAdvance?: (on: boolean) => void;
}

export function NarrationPlayer({
  entry,
  onStart,
  onFinished,
  autoAdvance = false,
  onSetAutoAdvance,
}: NarrationPlayerProps) {
  const channel = useNarrationChannel();
  const rate = useNarrationRate();
  const audio = useRef<HTMLAudioElement>(null);
  /** A seek made before the file has loaded, which the element would drop. */
  const pendingSeek = useRef<number | null>(null);
  const [playing, setPlaying] = useState(false);
  /** Whole seconds, which is all that is shown: the element reports far more often. */
  const [time, setTime] = useState(0);
  const [failed, setFailed] = useState(false);

  const stopped = () => {
    setPlaying(false);
    channel.set({ reading: false, speaking: false, cue: undefined });
  };

  // A new recording gets a new element (its `key`) and a clean start; the old
  // one is stopped, because an element out of the document plays on. The
  // controls stay mounted, so the keyboard keeps its place across beats.
  useEffect(() => {
    const el = audio.current;
    pendingSeek.current = null;
    setPlaying(false);
    setTime(0);
    setFailed(false);
    return () => {
      el?.pause();
      channel.set({ reading: false, speaking: false, cue: undefined });
    };
  }, [entry.id, channel]);

  useEffect(() => {
    if (audio.current) audio.current.playbackRate = rate;
  }, [rate]);

  const toggle = () => {
    const el = audio.current;
    if (!el) return;
    if (playing) {
      el.pause();
      return;
    }
    if (!el.hasAttribute('src')) el.setAttribute('src', playableSrc(el, entry));
    else if (failed) {
      pendingSeek.current = time;
      el.load();
    }
    setFailed(false);
    // Loading a file resets the rate to the default, so set both.
    el.defaultPlaybackRate = rate;
    el.playbackRate = rate;
    onStart?.();
    play(el);
  };

  const seek = (to: number) => {
    const el = audio.current;
    if (!el) return;
    setTime(to);
    channel.set({ time: to });
    if (el.readyState === 0) pendingSeek.current = to;
    else el.currentTime = to;
  };

  return (
    <section
      className="narration"
      aria-label="Narration"
      data-playing={playing || undefined}
      // Space on these buttons presses them; the transport would start the clock.
      {...{ [OWNS_KEYS]: '' }}
    >
      <div className="narration__row">
        <button
          type="button"
          className="narration__button narration__button--play"
          onClick={toggle}
          // Begins with the visible word, so asking for it by voice works (WCAG 2.5.3).
          aria-label={playing ? 'Pause narration' : 'Listen to narration'}
        >
          <span aria-hidden="true">{playing ? '❙❙' : '▶'} </span>
          {playing ? 'Pause' : 'Listen'}
        </button>
        <input
          type="range"
          className="narration__scrub"
          aria-label="Position in the narration"
          aria-valuetext={`${clockTime(time)} of ${clockTime(entry.duration)}`}
          min={0}
          max={Math.floor(entry.duration)}
          step={1}
          value={time}
          onChange={(e) => seek(Number(e.target.value))}
        />
        <span className="narration__time" aria-hidden="true">
          {clockTime(time)} / {clockTime(entry.duration)}
        </span>
      </div>
      <div className="narration__row">
        <select
          className="narration__button"
          aria-label="Narration speed"
          value={rate}
          onChange={(e) => channel.set({ rate: Number(e.target.value) })}
        >
          {NARRATION_RATES.map((r) => (
            <option key={r} value={r}>
              {r}×
            </option>
          ))}
        </select>
        {onSetAutoAdvance && (
          <button
            type="button"
            className="narration__button"
            aria-pressed={autoAdvance}
            onClick={() => onSetAutoAdvance(!autoAdvance)}
            title="Go to the next beat when the narration ends"
          >
            <span aria-hidden="true">{autoAdvance ? '◉' : '○'} </span>
            Auto-advance beat
          </button>
        )}
        <p className="narration__credit">{entry.credit}</p>
      </div>
      <p className="narration__status" role="status">
        {failed ? 'The narration did not load. Everything it says is in the text below.' : ''}
      </p>
      <audio
        key={entry.id}
        ref={audio}
        preload="none"
        onPlay={(e) => {
          setPlaying(true);
          channel.set({
            reading: true,
            time: pendingSeek.current ?? e.currentTarget.currentTime,
          });
        }}
        // `play` is the request; `playing` is sound, the first time and after
        // each `waiting`, which is the recording running out of data.
        onPlaying={() => channel.set({ speaking: true, cue: entry.id })}
        onWaiting={() => channel.set({ speaking: false })}
        onPause={stopped}
        onEnded={() => {
          stopped();
          onFinished?.();
        }}
        onError={() => {
          audio.current?.pause();
          stopped();
          setFailed(true);
        }}
        onLoadedMetadata={(e) => {
          if (pendingSeek.current !== null) e.currentTarget.currentTime = pendingSeek.current;
          pendingSeek.current = null;
        }}
        onTimeUpdate={(e) => {
          if (pendingSeek.current !== null) return;
          const at = e.currentTarget.currentTime;
          // Some browsers send this on every frame.
          setTime(Math.floor(at));
          if (Math.abs(at - channel.get().time) >= 0.2) channel.set({ time: at });
        }}
      />
    </section>
  );
}
