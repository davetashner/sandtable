/**
 * The timeline: one strip that shows "now", lets you scrub it, play it, and
 * read the phases and events around it. Era-agnostic — it renders whatever
 * range, phases and markers it is given.
 *
 * Keyboard (when the strip or a control has focus — and globally unless an
 * input is focused): Space play/pause · ←/→ step · Shift+←/→ big step ·
 * Home/End jump · , and . slower/faster.
 *
 * The markers row and the chapter bands are the exceptions, and they declare it
 * (sand-pmz.12, sand-vys.4): each is one button per item, about fifty of them in
 * the markers' case, so each is a roving `tabindex` — one tab stop, the arrows to
 * move within it — and taking the arrows means taking them off the transport for
 * as long as focus is in the row.
 *
 * The parts below are each one row of the strip and one rule — the phase
 * bands, the date axis, the transport, the markers row — plus the two hooks
 * that are rules with no row of their own: the speed ladder and the keyboard.
 * `Timeline` itself is the frame that holds them, and it does not follow the
 * clock: each part subscribes to what it draws, so a playing clock moves the
 * date, the progress bar and the scrubber and leaves the fifty markers, the
 * axis and the transport alone until something about them changes.
 */
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  type CSSProperties,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import {
  speedLabel,
  speedPresetsFor,
  stepFor,
  type ClockRange,
  type SpeedPreset,
} from '../engine/clock.js';
import {
  useClock,
  useClockControls,
  useClockPlaying,
  useClockRange,
  useClockSelector,
  useClockSpeed,
} from '../engine/ClockContext.js';
import { sameFields } from '../engine/equality.js';
import { usePhone } from '../engine/useMediaQuery.js';
import { labelNow, ticksFor } from '../engine/ticks.js';
import { declaresOwnKeys, ownsKeys, OWNS_KEYS } from '../engine/shortcuts.js';
import { useRoving } from '../engine/roving.js';
import './timeline.css';

export interface TimelinePhase {
  id: string;
  title: string;
  /** Epoch ms. */
  from: number;
  to: number;
  /** The dates in words, for the band's tooltip and name. */
  dateLabel?: string;
  hypothetical?: boolean;
}

export type MarkerKind = 'event' | 'battle' | 'decision' | 'tech' | 'science' | 'document';

export interface TimelineMarker {
  id: string;
  title: string;
  /** Epoch ms. */
  at: number;
  /** Glyph family (ADR 0006): ▲ event · ◆ battle · ◇ decision · ⚙ tech · ✦ science · ▢ document. */
  kind?: MarkerKind;
}

// eslint-disable-next-line react-refresh/only-export-components -- glyph table belongs with the strip
export const MARKER_GLYPH: Record<MarkerKind, string> = {
  event: '▲',
  battle: '◆',
  decision: '◇',
  tech: '⚙',
  science: '✦',
  document: '▢',
};

/** Where an instant sits on the strip, as a CSS percentage. */
type Position = (t: number) => string;

/** How far ←/→ and Shift+←/→ move the clock at this range. */
type Steps = ReturnType<typeof stepFor>;

export interface TimelineProps {
  /** Phase bands (narrative beats) for the active branch. */
  phases?: TimelinePhase[];
  /** Major events shown as ticks with titles. */
  markers?: TimelineMarker[];
  /** Heading shown at the left of the strip, e.g. the pack title. */
  title?: string;
  /** Listen for shortcuts on window as well as on the strip (default true). */
  globalShortcuts?: boolean;
  /** Called when a marker is clicked (after the clock seeks to it). */
  onSelectMarker?: (marker: TimelineMarker) => void;
  /** Called when a chapter band is clicked (after the clock seeks to its start). */
  onSelectPhase?: (phase: TimelinePhase) => void;
}

export function Timeline({
  phases = [],
  markers = [],
  title,
  globalShortcuts = true,
  onSelectMarker,
  onSelectPhase,
}: TimelineProps) {
  const range = useClockRange();
  const playing = useClockPlaying();
  const stripRef = useRef<HTMLDivElement>(null);

  const span = range.end - range.start;
  const pct = useCallback<Position>(
    (t) => `${((Math.min(range.end, Math.max(range.start, t)) - range.start) / span) * 100}%`,
    [range, span],
  );
  const steps = useMemo(() => stepFor(range), [range]);
  const speeds = useSpeedLadder(range);
  const onKey = useTransportKeys({ steps, speeds, globalShortcuts, strip: stripRef });

  return (
    <div className="timeline" ref={stripRef} onKeyDown={onKey} data-playing={playing || undefined}>
      <div className="timeline__head">
        <NowReadout phases={phases} />
        <Transport steps={steps} speeds={speeds} />
      </div>

      <div className="timeline__track">
        <PhaseBands phases={phases} range={range} onSelect={onSelectPhase} />
        <TickRow range={range} pct={pct} />
        <Progress pct={pct} />
        {/* Before the markers, not after them: the rows no longer overlap, so
            nothing paints over anything, and a keyboard reader reaches the
            control the strip is for without tabbing past fifty events to get
            to it (sand-pmz.4). */}
        <Scrubber title={title} />
        <MarkerRow markers={markers} pct={pct} onSelect={onSelectMarker} />
      </div>
    </div>
  );
}

/**
 * The phase the clock is standing in, which is also the one band drawn active.
 *
 * A phase holds `now` up to but not including its end, so two touching phases
 * cannot both be active — except at the very end of the range, where the clock
 * can sit on `range.end` for good and would otherwise be in no phase at all.
 */
function activePhaseAt(phases: TimelinePhase[], now: number, range: ClockRange) {
  return phases.find(
    (p) => now >= p.from && (now < p.to || (now >= range.end && p.to >= range.end)),
  );
}

/** …as a subscription: the caller re-renders when the phase changes. */
const useActivePhase = (phases: TimelinePhase[]) =>
  useClockSelector((s) => activePhaseAt(phases, s.now, s.range));

/** Where the clock is, in words: the day count, the date and the phase. */
function NowReadout({ phases }: { phases: TimelinePhase[] }) {
  const label = useClockSelector((s) => labelNow(s.now, s.range), sameFields);
  const phase = useActivePhase(phases);
  return (
    <div className="timeline__now" aria-live="off">
      <span className="timeline__counter">{label.counter}</span>
      <span className="timeline__date">
        {label.weekday}, {label.date}
      </span>
      {phase && (
        <span className="timeline__phase" data-hypothetical={phase.hypothetical || undefined}>
          {phase.hypothetical ? 'Hypothetical · ' : ''}
          {phase.title}
        </span>
      )}
    </div>
  );
}

/** The part of the strip already played; moves on every tick. */
function Progress({ pct }: { pct: Position }) {
  const width = useClockSelector((s) => pct(s.now));
  return <div className="timeline__progress" style={{ width }} aria-hidden="true" />;
}

/** The control the strip is for; follows every tick. */
function Scrubber({ title }: { title: string | undefined }) {
  const { now, range } = useClock();
  const clock = useClockControls();
  const id = useId();
  return (
    <input
      id={`${id}-scrubber`}
      className="timeline__scrubber"
      type="range"
      min={range.start}
      max={range.end}
      step={Math.max(1000, Math.round((range.end - range.start) / 2000))}
      value={now}
      onChange={(e) => clock.seek(Number(e.target.value))}
      aria-label={title ? `Time — ${title}` : 'Time'}
      aria-valuetext={labelNow(now, range).aria}
    />
  );
}

/** ⏮ ▶ ⏭ and the speed select — everything the transport does with a pointer. */
function Transport({ steps, speeds }: { steps: Steps; speeds: SpeedLadder }) {
  const range = useClockRange();
  const playing = useClockPlaying();
  const speed = useClockSpeed();
  const clock = useClockControls();
  return (
    <div className="timeline__controls" role="group" aria-label="Playback">
      <button
        type="button"
        className="timeline__button"
        onClick={() => clock.seek(range.start)}
        aria-label="Jump to start"
        title="Jump to start (Home)"
      >
        ⏮
      </button>
      <button
        type="button"
        className="timeline__button timeline__button--play"
        onClick={() => clock.toggle()}
        aria-pressed={playing}
        aria-label={playing ? 'Pause' : 'Play'}
        title={playing ? 'Pause (Space)' : 'Play (Space)'}
      >
        {playing ? '❚❚' : '▶'}
      </button>
      <button
        type="button"
        className="timeline__button"
        onClick={() => clock.step(steps.large)}
        aria-label="Step forward"
        title="Step forward (Shift+→)"
      >
        ⏭
      </button>
      <label className="timeline__speed">
        <span className="visually-hidden">Speed</span>
        <select
          value={speed}
          onChange={(e) => clock.setSpeed(Number(e.target.value))}
          aria-label="Playback speed"
          title="Playback speed (, and .)"
        >
          {speeds.options.map((p) => (
            <option key={p.speed} value={p.speed}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

/** Under this share of the strip a band is a few pixels wide on a phone. */
const BRIEF_PERCENT = 2;
/** The width such a band is drawn at when its own is less. */
const BRIEF_PX = 6;

/**
 * Where each band is drawn, as CSS lengths measured against the row (`cqw`).
 *
 * To scale, with one exception. Pearl Harbor's morning, Washington's afternoon
 * and the days either side are three bands inside five pixels of a phone, so a
 * brief band has a least width and starts no nearer than that to the brief band
 * before it. On a desktop strip the real positions are already further apart
 * and nothing moves.
 */
function layBands(phases: TimelinePhase[], range: ClockRange) {
  const percent = (t: number) =>
    ((Math.min(range.end, Math.max(range.start, t)) - range.start) / (range.end - range.start)) *
    100;
  /** The starts of the unbroken run of brief bands before this one. */
  let run: number[] = [];
  return phases.map((p) => {
    const from = percent(p.from);
    const width = percent(p.to) - from;
    const brief = width < BRIEF_PERCENT;
    const starts = [
      `${from}cqw`,
      ...run.map((start, i) => `${start}cqw + ${(run.length - i) * BRIEF_PX}px`),
    ];
    run = brief ? [...run, from] : [];
    return brief
      ? {
          brief,
          at: `min(max(${starts.join(', ')}), 100cqw - ${BRIEF_PX}px)`,
          width: `max(${BRIEF_PX}px, ${width}cqw)`,
        }
      : { brief, at: `${from}cqw`, width: `${width}cqw` };
  });
}

/**
 * The narrative beats as bands along the top of the strip, each a button that
 * goes to the start of its beat (sand-vys.4).
 *
 * A band is as wide as its beat is long, and a day in a five-month campaign is a
 * few pixels. So the button and the band are two boxes: the button keeps the
 * 24px target floor whatever the beat's length, and the band inside it is drawn
 * to scale. Neighbouring buttons may overlap; `timeline.css` puts every band
 * above every button, so a click on a band always means that band.
 */
function PhaseBands({
  phases,
  range,
  onSelect,
}: {
  phases: TimelinePhase[];
  range: ClockRange;
  onSelect: ((phase: TimelinePhase) => void) | undefined;
}) {
  const clock = useClockControls();
  const active = useActivePhase(phases);
  const roving = useRoving<HTMLDivElement>(phases.length, {
    orientation: 'horizontal',
    entry: active ? phases.indexOf(active) : 0,
  });
  const bands = useMemo(() => layBands(phases, range), [phases, range]);
  if (phases.length === 0) return null;
  return (
    <div
      className="timeline__phases"
      role="group"
      aria-label="Chapters — walk them with the arrow keys"
      ref={roving.ref}
      onKeyDown={roving.onKeyDown}
      {...{ [OWNS_KEYS]: '' }}
    >
      {phases.map((p, i) => {
        const name = `${p.hypothetical ? 'Hypothetical · ' : ''}${p.title}`;
        const dated = p.dateLabel ? `${name} — ${p.dateLabel}` : name;
        return (
          <button
            type="button"
            key={p.id}
            {...roving.itemProps(i)}
            className="timeline__band"
            data-active={p === active || undefined}
            data-hypothetical={p.hypothetical || undefined}
            data-brief={bands[i]!.brief || undefined}
            aria-current={p === active ? 'step' : undefined}
            style={{ '--at': bands[i]!.at, '--width': bands[i]!.width } as CSSProperties}
            onClick={() => {
              clock.seek(p.from);
              onSelect?.(p);
            }}
            title={dated}
            aria-label={`Go to ${dated}`}
          >
            <span className="timeline__band-fill" />
          </button>
        );
      })}
    </div>
  );
}

/** The date axis. */
function TickRow({ range, pct }: { range: ClockRange; pct: Position }) {
  // The date labels read at the type floor like everything else (ADR 0010);
  // twelve of them at 11.5px collide on a 330px strip, so a phone gets half
  // as many rather than half-size type (sand-pmz.4).
  const phone = usePhone();
  const ticks = useMemo(() => ticksFor(range, phone ? 6 : 12), [range, phone]);
  return (
    <div className="timeline__ticks" aria-hidden="true">
      {ticks.map((t) => (
        <div
          key={t.at}
          className={`timeline__tick${t.major ? ' timeline__tick--major' : ''}`}
          style={{ left: pct(t.at) }}
          // A label is centred on its tick, so one sitting exactly on an
          // edge hangs half of itself off the strip and gives the page a
          // horizontal scrollbar. That happens whenever a range ends on a
          // round step — a two-day chapter window, a seven-day zoom-in —
          // so the edge labels align inwards instead of centring.
          data-edge={t.at <= range.start ? 'start' : t.at >= range.end ? 'end' : undefined}
        >
          {t.major && <span className="timeline__tick-label">{t.label}</span>}
        </div>
      ))}
    </div>
  );
}

/**
 * One button per event, and one tab stop for all of them (sand-pmz.12): the
 * row owns ←/→ while the keyboard is inside it, which is what `data-owns-keys`
 * keeps the transport's hands off.
 *
 * The glyph families are ADR 0006's: an event is a plain dot, and everything
 * that opens a card carries its family's mark.
 */
function MarkerRow({
  markers,
  pct,
  onSelect,
}: {
  markers: TimelineMarker[];
  pct: Position;
  onSelect: ((marker: TimelineMarker) => void) | undefined;
}) {
  const clock = useClockControls();
  // The latest marker instant the clock has reached. It stands in for `now`
  // everywhere in the row — a marker is past this exactly when it is past the
  // clock — and it changes only when the clock passes a marker.
  const reached = useClockSelector((s) =>
    markers.reduce((at, m) => (m.at <= s.now && m.at > at ? m.at : at), -Infinity),
  );
  // Where Tab lands in the row before the reader has moved: the last event the
  // clock has passed, so entering the row puts them at "now" rather than at the
  // outbreak of the war.
  const entry = useMemo(() => {
    let i = 0;
    for (let k = 0; k < markers.length; k++) if (markers[k]!.at <= reached) i = k;
    return i;
  }, [markers, reached]);
  const roving = useRoving<HTMLDivElement>(markers.length, { orientation: 'horizontal', entry });
  return (
    <div
      className="timeline__markers"
      role="group"
      aria-label="Events — walk them with the arrow keys"
      ref={roving.ref}
      onKeyDown={roving.onKeyDown}
      {...{ [OWNS_KEYS]: '' }}
    >
      {markers.map((m, i) => {
        const kind = m.kind ?? 'event';
        return (
          <button
            type="button"
            key={m.id}
            {...roving.itemProps(i)}
            className="timeline__marker"
            data-kind={kind}
            data-past={m.at <= reached || undefined}
            style={{ left: pct(m.at) }}
            onClick={() => {
              clock.seek(m.at);
              onSelect?.(m);
            }}
            title={m.title}
            aria-label={`${kind === 'event' ? 'Jump to' : 'Open'} ${m.title}`}
          >
            {kind === 'event' ? (
              <span className="timeline__marker-dot" />
            ) : (
              <span className="timeline__marker-glyph" aria-hidden="true">
                {MARKER_GLYPH[kind]}
              </span>
            )}
            <span className="timeline__marker-label">{m.title}</span>
          </button>
        );
      })}
    </div>
  );
}

interface SpeedLadder {
  /** What the select offers, slowest first. */
  options: SpeedPreset[];
  /** One rung slower (-1) or faster (1); the ends are ends, not a wrap. */
  change: (dir: 1 | -1) => void;
}

/**
 * The speeds this range offers, and stepping along them with , and .
 *
 * A tour step, or a speed carried in from a wider range, can sit off the
 * ladder. Show it rather than mislabelling what is actually running.
 */
function useSpeedLadder(range: ClockRange): SpeedLadder {
  const speed = useClockSpeed();
  const clock = useClockControls();
  const presets = useMemo(() => speedPresetsFor(range), [range]);
  const options = useMemo(
    () =>
      presets.some((p) => p.speed === speed)
        ? presets
        : [...presets, { speed, label: speedLabel(speed) }].sort((a, b) => a.speed - b.speed),
    [presets, speed],
  );
  const index = Math.max(
    0,
    options.findIndex((p) => p.speed === speed),
  );
  const change = useCallback(
    (dir: 1 | -1) => {
      const next = options[Math.min(options.length - 1, Math.max(0, index + dir))];
      if (next) clock.setSpeed(next.speed);
    },
    [clock, options, index],
  );
  return { options, change };
}

/**
 * The transport's keyboard, in both of the places it listens.
 *
 * On the strip it is an ordinary `onKeyDown`; on `window` it is the same
 * handler with two exemptions in front of it, because the arrows are scarce.
 * Returns the handler for the strip.
 */
function useTransportKeys({
  steps,
  speeds,
  globalShortcuts,
  strip,
}: {
  steps: Steps;
  speeds: SpeedLadder;
  globalShortcuts: boolean;
  strip: RefObject<HTMLDivElement | null>;
}) {
  const range = useClockRange();
  const clock = useClockControls();
  const changeSpeed = speeds.change;

  const onKey = useCallback(
    (e: KeyboardEvent | globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      // A row inside the strip that took its own keys — the markers
      // (sand-pmz.12). `declaresOwnKeys` rather than `ownsKeys` on purpose:
      // the scrubber is an `<input>` and would own its keys by that rule,
      // and ←/→ on the scrubber are the clock's step, not the range's.
      if (declaresOwnKeys(e.target)) return;
      const big = e.shiftKey;
      switch (e.key) {
        case ' ':
        case 'k':
          clock.toggle();
          break;
        case 'ArrowRight':
          clock.step(big ? steps.large : steps.small);
          break;
        case 'ArrowLeft':
          clock.step(-(big ? steps.large : steps.small));
          break;
        case 'Home':
          clock.seek(range.start);
          break;
        case 'End':
          clock.seek(range.end);
          break;
        case ',':
          changeSpeed(-1);
          break;
        case '.':
          changeSpeed(1);
          break;
        default:
          return;
      }
      e.preventDefault();
    },
    [clock, steps, range, changeSpeed],
  );

  useEffect(() => {
    if (!globalShortcuts) return;
    const handler = (e: globalThis.KeyboardEvent) => {
      // A text field, or a surface with keys of its own — the map (sand-pmz.4).
      if (ownsKeys(e.target)) return;
      if (e.target instanceof Node && strip.current?.contains(e.target)) return; // handled by onKeyDown
      onKey(e);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [globalShortcuts, onKey, strip]);

  return onKey;
}
