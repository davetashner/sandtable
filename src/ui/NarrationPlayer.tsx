/**
 * A voice reading the beat or the tour step aloud (sand-vys.15, ADR 0008).
 *
 * It never starts itself, including after an auto-advance: each reading follows
 * a press, and nothing is fetched before the first one. The words are the prose
 * already on screen, so a reader who never presses it misses nothing.
 *
 * A document card plays a recording from the period in the same player, and a
 * reading may have such recordings spliced into it. Those words are not on the
 * page, so while one is heard the player says whose they are and prints them.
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
  type NarrationState,
} from '../engine/narration-context.js';
import { OWNS_KEYS } from '../engine/shortcuts.js';
import type { AudioIndexEntry } from '../packs/audio-index.js';
import type { ArchivalClip } from '../packs/schema/index.js';
import { play, playableSrc } from './audio-element.js';
import { whenLabel } from './when-label.js';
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
  /** The spliced recording being heard, found to the fraction of a second. */
  const [clip, setClip] = useState<ArchivalClip>();
  const [failed, setFailed] = useState(false);

  /** Report on the channel, unless another player has since taken it. */
  const tell = (change: Partial<NarrationState>) => {
    if (channel.get().player === audio.current) channel.set(change);
  };
  /** Both change rarely, so a report on every frame renders nothing. */
  const show = (at: number) => {
    setTime(Math.floor(at));
    setClip(entry.archivalClips?.find((c) => at >= c.startSec && at <= c.endSec));
  };
  const stopped = () => {
    setPlaying(false);
    tell({ reading: false, speaking: false, cue: undefined });
  };

  // A new recording gets a new element (its `key`) and a clean start; the old
  // one is stopped, because an element out of the document plays on. The
  // controls stay mounted, so the keyboard keeps its place across beats.
  useEffect(() => {
    const el = audio.current;
    pendingSeek.current = null;
    setPlaying(false);
    setTime(0);
    setClip(undefined);
    setFailed(false);
    return () => {
      el?.pause();
      if (el && channel.get().player === el)
        channel.set({ reading: false, speaking: false, cue: undefined });
    };
  }, [entry.id, channel]);

  // Two voices at once are neither of them heard.
  useEffect(
    () =>
      channel.subscribe(() => {
        const { player, reading } = channel.get();
        if (playing && reading && player !== audio.current) audio.current?.pause();
      }),
    [channel, playing],
  );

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
    show(to);
    tell({ time: to });
    if (el.readyState === 0) pendingSeek.current = to;
    else el.currentTime = to;
  };

  const noun = entry.role === 'archival' ? 'recording' : 'narration';

  return (
    <section
      className="narration"
      aria-label={entry.role === 'archival' ? 'Archival recording' : 'Narration'}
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
          aria-label={`${playing ? 'Pause' : 'Listen to'} ${noun}`}
        >
          <span aria-hidden="true">{playing ? '❙❙' : '▶'} </span>
          {playing ? 'Pause' : 'Listen'}
        </button>
        <input
          type="range"
          className="narration__scrub"
          aria-label={`Position in the ${noun}`}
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
          aria-label={entry.role === 'archival' ? 'Recording speed' : 'Narration speed'}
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
      {entry.archivalClips && (
        // Always here, because a live region has to be on the page before what it announces.
        <div className="narration__archival" aria-live="polite">
          {clip && (
            <>
              <p className="narration__source">
                Archival recording · {clip.speaker} ({whenLabel(clip.date)}) — {clip.source}
              </p>
              <blockquote lang={clip.language}>{clip.transcript}</blockquote>
              {clip.translation && <p>Translation: {clip.translation}</p>}
            </>
          )}
        </div>
      )}
      <p className="narration__status" role="status">
        {failed &&
          (entry.archivalClips
            ? 'The recording did not load.'
            : 'The narration did not load. Everything it says is in the text below.')}
      </p>
      <audio
        key={entry.id}
        ref={audio}
        preload="none"
        onPlay={(e) => {
          setPlaying(true);
          const el = e.currentTarget;
          const at = pendingSeek.current ?? el.currentTime;
          show(at);
          // Not yet heard, so whatever another player was timing stops here.
          channel.set({ reading: true, player: el, cue: undefined, time: at });
        }}
        // `play` is the request; `playing` is sound, the first time and after
        // each `waiting`, which is the recording running out of data.
        onPlaying={() => tell({ speaking: true, cue: entry.id })}
        onWaiting={() => tell({ speaking: false })}
        onPause={stopped}
        onEnded={() => {
          stopped();
          onFinished?.();
        }}
        onError={() => {
          audio.current?.pause();
          stopped();
          setClip(undefined);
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
          show(at);
          if (Math.abs(at - channel.get().time) >= 0.2) tell({ time: at });
        }}
      />
    </section>
  );
}
