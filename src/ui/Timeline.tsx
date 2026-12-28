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
 * (sand-pmz.12, sand-vys.4): each is a roving `tabindex` — one tab stop, the
 * arrows to move within it. Markers within ~24 px horizontal proximity collapse
 * into a numbered cluster pill (`+N`) that opens an accessible popover list
 * (ADR 0006, sand-vys.6).
 */
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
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
import {
  clusterMarkers,
  formatMarkerDate,
  MARKER_GLYPH,
  type MarkerKind,
  type MarkerSlot,
  type TimelineMarker,
} from './timeline-markers.js';
import { useDismiss } from './useDismiss.js';
import './timeline.css';

export { MARKER_GLYPH, type MarkerKind, type TimelineMarker };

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

/** Where an instant sits on the strip, as a CSS percentage. */
type Position = (t: number) => string;

/** How far ←/→ and Shift+←/→ move the clock at this range. */
type Steps = ReturnType<typeof stepFor>;

export interface TimelineProps {
  /** Phase bands (narrative beats) for the active branch. */
  phases?: TimelinePhase[];
  /** Major events and card glyphs shown along the track. */
  markers?: TimelineMarker[];
  /** Heading shown at the left of the strip, e.g. the pack title. */
  title?: string;
  /** Inline filter control docked in the timeline bar (e.g. `MeanwhileFilter`). */
  filter?: ReactNode;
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
  filter,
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
        <div className="timeline__head-tools">
          {filter}
          <Transport steps={steps} speeds={speeds} />
        </div>
      </div>

      <div className="timeline__track">
        <PhaseBands phases={phases} range={range} onSelect={onSelectPhase} />
        <TickRow range={range} pct={pct} />
        <Progress pct={pct} />
        {/* Before the markers, not after them: the rows no longer overlap, so
            nothing paints over anything, and a keyboard reader reaches the
            control the strip is for without tabbing past events to get to it
            (sand-pmz.4). */}
        <Scrubber title={title} />
        <MarkerRow markers={markers} range={range} onSelect={onSelectMarker} />
      </div>
    </div>
  );
}

/**
 * The phase the clock is standing in, which is also the one band drawn active.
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
 */
function layBands(phases: TimelinePhase[], range: ClockRange) {
  const percent = (t: number) =>
    ((Math.min(range.end, Math.max(range.start, t)) - range.start) / (range.end - range.start)) *
    100;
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
  const phone = usePhone();
  const ticks = useMemo(() => ticksFor(range, phone ? 6 : 12), [range, phone]);
  return (
    <div className="timeline__ticks" aria-hidden="true">
      {ticks.map((t) => (
        <div
          key={t.at}
          className={`timeline__tick${t.major ? ' timeline__tick--major' : ''}`}
          style={{ left: pct(t.at) }}
          data-edge={t.at <= range.start ? 'start' : t.at >= range.end ? 'end' : undefined}
        >
          {t.major && <span className="timeline__tick-label">{t.label}</span>}
        </div>
      ))}
    </div>
  );
}

/** Describe a cluster of markers for screen readers. */
function clusterAriaLabel(slot: MarkerSlot): string {
  const lead = slot.markers
    .slice(0, 2)
    .map((m) => m.title)
    .join(', ');
  const more = slot.markers.length > 2 ? `, and ${slot.markers.length - 2} more` : '';
  return `${slot.markers.length} timeline items: ${lead}${more}`;
}

/**
 * One tab stop for the markers row (sand-pmz.12): markers within ~24 px
 * horizontal proximity group into a numbered cluster pill (`+N`) that opens an
 * accessible popover list (ADR 0006, sand-vys.6).
 */
function MarkerRow({
  markers,
  range,
  onSelect,
}: {
  markers: TimelineMarker[];
  range: ClockRange;
  onSelect: ((marker: TimelineMarker) => void) | undefined;
}) {
  const clock = useClockControls();
  const phone = usePhone();
  const fallbackWidth = phone ? 350 : 1200;
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const [openClusterId, setOpenClusterId] = useState<string | null>(null);
  const popoverId = useId();
  const rowRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = rowRef.current;
    if (!el) return;
    const update = (w: number) => {
      if (w > 0) setMeasuredWidth(w);
    };
    update(el.getBoundingClientRect().width || el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) =>
      update(entries[0]?.contentRect.width || el.clientWidth),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const width = measuredWidth > 0 ? measuredWidth : fallbackWidth;
  const slots = useMemo(() => clusterMarkers(markers, range, width), [markers, range, width]);
  const openSlot = useMemo(
    () => slots.find((s) => s.id === openClusterId && s.markers.length > 1),
    [slots, openClusterId],
  );

  const closePopover = useCallback((returnFocus = false) => {
    setOpenClusterId(null);
    if (returnFocus) triggerRef.current?.focus();
  }, []);
  useDismiss(openSlot !== undefined, closePopover, [triggerRef, popoverRef]);

  const reached = useClockSelector((s) =>
    markers.reduce((at, m) => (m.at <= s.now && m.at > at ? m.at : at), -Infinity),
  );
  const entry = useMemo(() => {
    let i = 0;
    for (let k = 0; k < slots.length; k++) {
      if (slots[k]!.markers.some((m) => m.at <= reached)) i = k;
    }
    return i;
  }, [slots, reached]);
  const roving = useRoving<HTMLDivElement>(slots.length, { orientation: 'horizontal', entry });

  const setGroupRef = useCallback(
    (node: HTMLDivElement | null) => {
      rowRef.current = node;
      roving.ref.current = node;
    },
    [roving.ref],
  );

  return (
    <div
      className="timeline__markers"
      role="group"
      aria-label="Events — walk them with the arrow keys"
      ref={setGroupRef}
      onKeyDown={(e) => {
        // Keep roving arrows off the popover list so normal navigation works inside it.
        if (e.target instanceof Element && e.target.closest('.timeline__cluster-popover')) return;
        roving.onKeyDown(e);
      }}
      {...{ [OWNS_KEYS]: '' }}
    >
      {slots.map((slot, i) => {
        if (slot.markers.length === 1) {
          const m = slot.markers[0]!;
          const kind = m.kind ?? 'event';
          return (
            <button
              type="button"
              key={slot.id}
              {...roving.itemProps(i)}
              className="timeline__marker"
              data-kind={kind}
              data-past={m.at <= reached || undefined}
              style={{ left: `${slot.pct}%` }}
              onClick={() => {
                setOpenClusterId(null);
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
        }

        const isOpen = openSlot?.id === slot.id;
        return (
          <button
            type="button"
            key={slot.id}
            {...roving.itemProps(i)}
            ref={isOpen ? triggerRef : undefined}
            className="timeline__marker timeline__cluster"
            data-past={slot.markers.some((m) => m.at <= reached) || undefined}
            aria-expanded={isOpen}
            aria-controls={isOpen ? popoverId : undefined}
            style={{ left: `${slot.pct}%` }}
            onClick={(e) => {
              triggerRef.current = e.currentTarget;
              setOpenClusterId((prev) => (prev === slot.id ? null : slot.id));
            }}
            title={slot.markers.map((m) => m.title).join(' · ')}
            aria-label={clusterAriaLabel(slot)}
          >
            <span className="timeline__cluster-count">+{slot.markers.length}</span>
          </button>
        );
      })}

      {openSlot && (
        <div
          id={popoverId}
          ref={popoverRef}
          className="timeline__cluster-popover"
          role="region"
          aria-label={`${openSlot.markers.length} timeline items`}
          style={{ '--cluster-x': `${openSlot.pct}%` } as CSSProperties}
        >
          <p className="timeline__cluster-head">
            <span>{openSlot.markers.length} items</span>
            <button
              type="button"
              className="timeline__cluster-close"
              onClick={() => closePopover(true)}
              aria-label="Close cluster list"
            >
              ✕
            </button>
          </p>
          <ul className="timeline__cluster-list">
            {openSlot.markers.map((m) => {
              const kind = m.kind ?? 'event';
              return (
                <li key={m.id}>
                  <button
                    type="button"
                    className="timeline__cluster-item"
                    data-kind={kind}
                    data-past={m.at <= reached || undefined}
                    aria-label={`${kind === 'event' ? 'Jump to' : 'Open'} ${m.title}`}
                    onClick={() => {
                      // The item unmounts with the list: hand focus back to
                      // the pill first, or the arrows fall through to the clock.
                      closePopover(true);
                      clock.seek(m.at);
                      onSelect?.(m);
                    }}
                  >
                    <span className="timeline__cluster-glyph" aria-hidden="true">
                      {MARKER_GLYPH[kind]}
                    </span>
                    <span className="timeline__cluster-title">{m.title}</span>
                    <span className="timeline__cluster-date">{formatMarkerDate(m, range)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

interface SpeedLadder {
  /** What the select offers, slowest first. */
  options: SpeedPreset[];
  /** One rung slower (-1) or faster (1); the ends are ends, not a wrap. */
  change: (dir: 1 | -1) => void;
}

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
      if (ownsKeys(e.target)) return;
      if (e.target instanceof Node && strip.current?.contains(e.target)) return;
      onKey(e);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [globalShortcuts, onKey, strip]);

  return onKey;
}
