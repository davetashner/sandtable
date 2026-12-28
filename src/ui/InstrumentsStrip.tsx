/**
 * Live Instruments strip (sand-vys.6): collapses the stacked timetable,
 * strength, supply and human-cost rows into one sleek row of clickable summary
 * pills docked to the timeline footer, with an expandable detail drawer showing
 * the full bar-and-needle gauges.
 *
 * Available on both desktop and phone viewports (replacing the old mobile
 * `display: none` rule in `clock-gauges.css`). Does not subscribe to the clock
 * itself — each gauge component inside subscribes to what it draws so ticking
 * stays isolated (sand-vys.3).
 */
import { useCallback, useId, useRef, useState } from 'react';
import type { Spans } from '../engine/spans.js';
import type {
  CasualtyRecord,
  Route,
  Side,
  SupplyLine,
  Tally,
  Timetable,
} from '../packs/schema/index.js';
import { ClockGauges } from './ClockGauges.js';
import { HumanCostLine } from './HumanCostLine.js';
import { SupplyGauges } from './SupplyGauges.js';
import { TallyGauges } from './TallyGauges.js';
import { useDismiss } from './useDismiss.js';
import './instruments.css';

export interface InstrumentsStripProps {
  clocks: Timetable[];
  tallies: Tally[];
  supply: {
    lines: SupplyLine[];
    routes: Route[];
    label: (id: string) => string | undefined;
  };
  casualties: {
    records: CasualtyRecord[];
    spans?: Spans | undefined;
    sides: Side[];
  };
  selected?: string | undefined;
  onSelect?: ((id: string) => void) | undefined;
  /** Open the full gauge detail drawer on mount (gallery / tests). */
  defaultExpanded?: boolean;
}

export function InstrumentsStrip({
  clocks,
  tallies,
  supply,
  casualties,
  selected,
  onSelect,
  defaultExpanded = false,
}: InstrumentsStripProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const toggle = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();

  const close = useCallback((returnFocus = false) => {
    setExpanded(false);
    if (returnFocus) toggle.current?.focus();
  }, []);
  useDismiss(expanded, close, [toggle, panel]);

  const count =
    clocks.length + tallies.length + supply.lines.length + (casualties.records.length > 0 ? 1 : 0);
  if (count === 0) return null;

  const selectFromDetail = (id: string) => {
    // The pressed row unmounts with the drawer, so focus goes back to the toggle.
    close(true);
    onSelect?.(id);
  };

  const renderGauges = (compact: boolean, handleSelect?: (id: string) => void) => (
    <>
      <ClockGauges clocks={clocks} selected={selected} onSelect={handleSelect} compact={compact} />
      <TallyGauges
        tallies={tallies}
        selected={selected}
        onSelect={handleSelect}
        compact={compact}
      />
      <SupplyGauges
        lines={supply.lines}
        routes={supply.routes}
        label={supply.label}
        selected={selected}
        onSelect={handleSelect}
        compact={compact}
      />
      <HumanCostLine
        records={casualties.records}
        spans={casualties.spans}
        sides={casualties.sides}
        selected={selected}
        onSelect={handleSelect}
        compact={compact}
      />
    </>
  );

  return (
    <div className="instruments">
      <div className="instruments__bar">
        <ul className="instruments__list" aria-label="Live instruments">
          {renderGauges(true, onSelect)}
        </ul>
        <button
          type="button"
          ref={toggle}
          className="instruments__expand"
          aria-expanded={expanded}
          aria-controls={expanded ? panelId : undefined}
          onClick={() => setExpanded((v) => !v)}
          title={expanded ? 'Hide detailed gauges' : 'Show detailed bar gauges'}
        >
          <span className="instruments__expand-label">Gauges</span>
          <span aria-hidden="true">{expanded ? '▾' : '▸'}</span>
        </button>
      </div>

      {expanded && (
        <div
          id={panelId}
          ref={panel}
          className="instruments__detail"
          role="region"
          aria-label="Detailed instruments"
        >
          <div className="instruments__detail-head">
            <span className="instruments__detail-title">Live instruments</span>
            <button
              type="button"
              className="instruments__close"
              onClick={() => close(true)}
              aria-label="Close detailed instruments"
            >
              ✕
            </button>
          </div>
          {renderGauges(false, selectFromDetail)}
        </div>
      )}
    </div>
  );
}
