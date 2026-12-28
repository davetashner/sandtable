/**
 * The pack's index of campaign beats, chapters and zoom-ins (ADR 0013,
 * amended by sand-vys.6 to open as a floating overlay popover without shifting
 * the map).
 *
 * Closed, it is a single pill in the compact header bar. Open, it floats over
 * the workspace — listing the main campaign beats (when provided) alongside
 * the pack's battle zoom-ins and chapters in campaign order, each dated by
 * what its window means (ADR 0015). Escape or an outside click dismisses it
 * and returns focus to the toggle.
 */
import { useCallback, useId, useMemo, useRef, useState } from 'react';
import { battleRange, isChapter } from '../engine/focus.js';
import { labelSpan } from '../engine/ticks.js';
import type { Battle } from '../packs/schema/index.js';
import { useDismiss } from './useDismiss.js';
import './chapter-index.css';

/** What a battle is called, from what it carries. Shared with the trail. */
// eslint-disable-next-line react-refresh/only-export-components -- one word about a Battle, wanted by the breadcrumb beside it
export const kindLabel = (b: Battle): string => (isChapter(b) ? 'Chapter' : 'Zoom-in');

/** "Open the chapter Liège" / "Zoom in to Liège" — the accessible name. */
const openLabel = (b: Battle): string =>
  isChapter(b) ? `Open the chapter ${b.title}` : `Zoom in to ${b.title}`;

const PLACED = 'dates inside';

/** What an entry shows for "when": a real span, or why there isn't one. */
const whenLabel = (b: Battle): string =>
  b.window === 'placed' ? PLACED : labelSpan(battleRange(b));

/**
 * A counterfactual beat's own words often say "Hypothetical" already — every
 * `dateLabel` opens with it, and one title does. The entry says it once.
 */
const beatWhen = (b: ChapterBeat): string =>
  b.hypothetical ? b.dateLabel.replace(/^hypothetical\s*[—–:·-]\s*/i, '') : b.dateLabel;

const needsHypotheticalLabel = (b: ChapterBeat): boolean =>
  b.hypothetical === true && !/^hypothetical\b/i.test(b.title);

const plural = (n: number, word: string) => `${n} ${n === 1 ? word : `${word}s`}`;

/**
 * What the closed control says. A pack of one kind is named by that kind; a
 * pack of both names both. A pack with only campaign beats names those.
 */
function summaryLabel(battles: Battle[], beatCount: number): string {
  if (battles.length === 0) return plural(beatCount, 'chapter');
  const chapters = battles.filter(isChapter).length;
  const zoomIns = battles.length - chapters;
  if (!zoomIns) return plural(chapters, 'chapter');
  if (!chapters) return plural(zoomIns, 'zoom-in');
  return `${battles.length} chapters and zoom-ins`;
}

export interface ChapterBeat {
  id: string;
  title: string;
  dateLabel: string;
  hypothetical?: boolean;
}

export interface ChapterIndexProps {
  battles: Battle[];
  onEnter: (battleId: string) => void;
  /** Main campaign beats for the active branch; listed above battles when provided. */
  beats?: ChapterBeat[] | undefined;
  /** Currently active beat id, highlighted in the campaign list. */
  activeBeatId?: string | undefined;
  /** Jump to a main campaign beat. */
  onSelectBeat?: ((beatId: string) => void) | undefined;
  /** Open on mount. The app starts closed; the gallery shows the list. */
  defaultOpen?: boolean;
}

export function ChapterIndex({
  battles,
  onEnter,
  beats = [],
  activeBeatId,
  onSelectBeat,
  defaultOpen = false,
}: ChapterIndexProps) {
  const [open, setOpen] = useState(defaultOpen);
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  const close = useCallback((returnFocus = false) => {
    setOpen(false);
    if (returnFocus) toggle.current?.focus();
  }, []);

  useDismiss(open, close, root);

  const ordered = useMemo(
    () =>
      [...battles].sort((a, b) => Date.parse(a.timeRange.start) - Date.parse(b.timeRange.start)),
    [battles],
  );

  const hasBeats = beats.length > 0 && onSelectBeat !== undefined;
  if (battles.length === 0 && !hasBeats) return null;

  return (
    <div className="chapter-index" ref={root}>
      <button
        type="button"
        ref={toggle}
        className="chapter-index__toggle"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((v) => !v)}
        title="Campaign chapters, battles and zoom-ins"
      >
        <span aria-hidden="true" className="chapter-index__caret">
          {open ? '▾' : '▸'}
        </span>
        {summaryLabel(battles, beats.length)}
      </button>
      {open && (
        <div id={panelId} className="chapter-index__panel">
          {hasBeats && (
            <div className="chapter-index__section">
              <p className="chapter-index__heading">Campaign beats</p>
              <ul className="chapter-index__list" aria-label="Campaign beats">
                {beats.map((b) => {
                  const active = b.id === activeBeatId;
                  return (
                    <li key={b.id}>
                      <button
                        type="button"
                        className="chapter-index__entry"
                        data-active={active || undefined}
                        aria-current={active ? 'step' : undefined}
                        aria-label={`Go to ${needsHypotheticalLabel(b) ? 'Hypothetical · ' : ''}${b.title}, ${beatWhen(b)}`}
                        onClick={() => {
                          close(true);
                          onSelectBeat(b.id);
                        }}
                      >
                        <span className="chapter-index__title">{b.title}</span>
                        <span aria-hidden="true" className="chapter-index__meta">
                          {needsHypotheticalLabel(b) && (
                            <>
                              <span className="chapter-index__kind">Hypothetical</span>
                              <span className="chapter-index__sep">·</span>
                            </>
                          )}
                          <span className="chapter-index__when">{beatWhen(b)}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {ordered.length > 0 && (
            <div className="chapter-index__section">
              {hasBeats && <p className="chapter-index__heading">Chapters and zoom-ins</p>}
              <ul className="chapter-index__list" aria-label="Chapters and zoom-ins">
                {ordered.map((b) => (
                  <li key={b.id}>
                    <button
                      type="button"
                      className="chapter-index__entry"
                      aria-label={`${openLabel(b)}, ${whenLabel(b)}`}
                      title={b.summary}
                      onClick={() => {
                        // Entering a level takes this whole control away; the
                        // breadcrumb then moves focus on to the level's name.
                        close(true);
                        onEnter(b.id);
                      }}
                    >
                      <span className="chapter-index__title">{b.title}</span>
                      <span aria-hidden="true" className="chapter-index__meta">
                        <span className="chapter-index__kind">{kindLabel(b)}</span>
                        <span className="chapter-index__sep">·</span>
                        <span className="chapter-index__when">{whenLabel(b)}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
