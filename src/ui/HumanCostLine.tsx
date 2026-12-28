/**
 * The human-cost line under the timeline (sand-1l0.24): one quiet row of
 * text — no bar, no needle — that reads what the completed records add up to
 * at the clock, per side. Click opens the most recent record's card. When
 * `compact` is set, renders a `GaugePill` list item for `InstrumentsStrip`.
 */
import { useClockSelector } from '../engine/ClockContext.js';
import { sameItems } from '../engine/equality.js';
import { CATEGORY_LABEL, formatEstimate, recordsToDate, totals } from '../engine/human.js';
import type { Spans } from '../engine/spans.js';
import type { CasualtyRecord, Side } from '../packs/schema/index.js';
import { GaugePill } from './GaugePill.js';
import './clock-gauges.css';
import './human.css';

export interface HumanCostLineProps {
  records: CasualtyRecord[];
  /** The records' periods, already parsed (`PackIndex.spans`); parsed here without it. */
  spans?: Spans | undefined;
  sides: Side[];
  onSelect?: ((id: string) => void) | undefined;
  selected?: string | undefined;
  /** Render a compact pill (list item only) for the live Instruments strip. */
  compact?: boolean;
}

export function HumanCostLine({
  records,
  spans,
  sides,
  onSelect,
  selected,
  compact = false,
}: HumanCostLineProps) {
  const done = useClockSelector((s) => recordsToDate(records, s.now, spans), sameItems);
  if (records.length === 0) return null;
  const latest = done[done.length - 1];
  const order = (side: string) => {
    const i = sides.findIndex((s) => s.id === side);
    return i < 0 ? sides.length : i;
  };
  const sums = totals(done)
    .filter((t) => t.category === 'casualties' || t.category === 'killed')
    .sort(
      (a, b) =>
        order(a.side) - order(b.side) ||
        (a.category === 'casualties' ? -1 : 1) - (b.category === 'casualties' ? -1 : 1),
    );
  const short = (id: string) => {
    const s = sides.find((x) => x.id === id);
    return s?.short ?? s?.name ?? id;
  };
  const text =
    sums.length === 0
      ? 'No recorded losses yet'
      : sums
          .map(
            (t) => `${short(t.side)} ${formatEstimate(t.estimate)} ${CATEGORY_LABEL[t.category]}`,
          )
          .join(' · ');
  const isSelected = latest !== undefined && latest.id === selected;
  const countLabel =
    done.length === 0 ? '—' : `${done.length} recorded ${done.length === 1 ? 'period' : 'periods'}`;

  if (compact) {
    return (
      <li>
        <GaugePill
          label="Human cost"
          readout={countLabel}
          selected={isSelected}
          disabled={!latest}
          onClick={() => latest && onSelect?.(latest.id)}
          ariaLabel={`Human cost to date: ${text}`}
          title={latest ? `Open: ${latest.title}` : 'No recorded period has ended yet'}
        />
      </li>
    );
  }

  return (
    <ul className="clocks clocks--human" aria-label="Human cost">
      <li>
        <button
          type="button"
          className="clocks__gauge clocks__gauge--human"
          data-selected={isSelected || undefined}
          disabled={!latest}
          onClick={() => latest && onSelect?.(latest.id)}
          aria-label={`Human cost to date: ${text}`}
          title={latest ? `Open: ${latest.title}` : 'No recorded period has ended yet'}
        >
          <span className="clocks__title">Human cost</span>
          <span className="human-line__text">{text}</span>
          <span className="clocks__readout human-line__count">{countLabel}</span>
        </button>
      </li>
    </ul>
  );
}
