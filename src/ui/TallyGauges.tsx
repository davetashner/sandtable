/**
 * Strength gauges (sand-1l0.19): one row per tally under the timeline — the
 * running value against its start, a bar that shortens as entries bite, the
 * entries as ticks, and the clock's needle. Click opens the ledger card.
 * When `compact` is set, renders `GaugePill` list items for `InstrumentsStrip`.
 */
import type { Tally } from '../packs/schema/index.js';
import { useClock } from '../engine/ClockContext.js';
import { deltaLabel, tallyStatus } from '../engine/tally.js';
import { GaugePill } from './GaugePill.js';
import './clock-gauges.css';

export interface TallyGaugesProps {
  tallies: Tally[];
  onSelect?: ((id: string) => void) | undefined;
  selected?: string | undefined;
  /** Render compact pills (list items only) for the live Instruments strip. */
  compact?: boolean;
}

export function TallyGauges({ tallies, onSelect, selected, compact = false }: TallyGaugesProps) {
  const { now, range } = useClock();
  if (tallies.length === 0) return null;
  const span = range.end - range.start;
  const x = (at: number) => `${Math.min(100, Math.max(0, ((at - range.start) / span) * 100))}%`;

  const items = tallies.map((c) => {
    const st = tallyStatus(c, now);
    const lost = c.start.value - st.value;
    const grows = c.start.value === 0;
    const tone = lost > 0 ? 'behind' : lost < 0 ? 'ahead' : 'none';
    const ariaLabel = grows
      ? `${c.title}: ${st.value} ${c.unit}${lost < 0 ? `, ${-lost} gained` : ''}`
      : `${c.title}: ${st.value} of ${c.start.value} ${c.unit}${lost > 0 ? `, ${lost} gone` : ''}`;
    if (compact) {
      return (
        <li key={c.id}>
          <GaugePill
            label={c.title.split(' — ')[0] ?? c.title}
            readout={grows ? `${st.value} ${c.unit}` : `${st.value}/${c.start.value}`}
            tone={tone}
            selected={c.id === selected}
            onClick={() => onSelect?.(c.id)}
            ariaLabel={ariaLabel}
            title={c.subtitle ?? c.title}
          />
        </li>
      );
    }
    let running = c.start.value;
    let max = c.start.value;
    for (const e of c.entries) {
      running += e.delta;
      max = Math.max(max, running);
    }
    const pct = max > 0 ? Math.min(100, (st.value / max) * 100) : 0;
    return (
      <li key={c.id}>
        <button
          type="button"
          className="clocks__gauge clocks__gauge--tally"
          data-tone={tone}
          data-selected={c.id === selected || undefined}
          onClick={() => onSelect?.(c.id)}
          aria-label={ariaLabel}
          title={c.subtitle ?? c.title}
        >
          <span className="clocks__title">{c.title}</span>
          <span className="clocks__bars" aria-hidden="true">
            <span className="clocks__row clocks__row--tally">
              <span className="clocks__fill" style={{ width: `${pct}%` }} />
              {c.entries.map((e) => (
                <i
                  key={e.id}
                  className="clocks__tick clocks__tick--entry"
                  data-sign={e.delta < 0 ? 'minus' : e.delta > 0 ? 'plus' : 'zero'}
                  data-reached={Date.parse(e.at) <= now || undefined}
                  style={{ left: x(Date.parse(e.at)) }}
                  title={`${deltaLabel(e.delta)} ${e.label}`}
                />
              ))}
            </span>
            <span className="clocks__needle" style={{ left: x(now) }} />
          </span>
          <span className="clocks__readout">
            <span className="clocks__day">
              {grows ? `${st.value} ${c.unit}` : `${st.value} / ${c.start.value} ${c.unit}`}
            </span>
            <span className="clocks__slip">
              {lost > 0 ? `${lost} gone` : lost < 0 ? `${-lost} gained` : 'at full weight'}
            </span>
          </span>
        </button>
      </li>
    );
  });

  return compact ? (
    <>{items}</>
  ) : (
    <ul className="clocks clocks--tallies" aria-label="Strength">
      {items}
    </ul>
  );
}
