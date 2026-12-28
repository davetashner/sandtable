import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { ClockProvider } from '../engine/ClockContext.js';
import type {
  CasualtyRecord,
  Route,
  Side,
  SupplyLine,
  Tally,
  Timetable,
} from '../packs/schema/index.js';
import { InstrumentsStrip } from './InstrumentsStrip.js';

const START = Date.UTC(1914, 7, 2);
const END = Date.UTC(1914, 8, 25);

const clocks: Timetable[] = [
  {
    id: '1914:clock-x',
    title: 'The plan',
    origin: '1914-08-02T00:00:00Z',
    assumption: 'a',
    milestones: [{ id: 'liege', label: 'Liège', plannedDay: 12, actualAt: '1914-08-16T00:00:00Z' }],
    sources: [{ source: 'source:x' }],
  },
];

const tallies: Tally[] = [
  {
    id: '1914:tally-x',
    title: 'The right wing',
    unit: 'corps',
    start: { asOf: '1914-08-02T00:00:00Z', value: 16 },
    entries: [{ id: 'e1', at: '1914-08-10T00:00:00Z', delta: -2, label: 'Detached' }],
    sources: [{ source: 'source:x' }],
  },
];

const supplyLines: SupplyLine[] = [
  {
    id: '1914:supply-x',
    title: '1st Army supply',
    army: '1914:army',
    railhead: '1914:rail',
    thresholdKm: 100,
    summary: 'Horses.',
    sources: [{ source: 'source:x' }],
  },
];

const routes: Route[] = [
  {
    id: 'r-army',
    formation: '1914:army',
    waypoints: [
      [5, 50, '1914-08-10T00:00:00Z'],
      [3, 50, '1914-08-14T00:00:00Z'],
    ],
    confidence: 'medium',
    sources: [{ source: 'source:x' }],
  },
  {
    id: 'r-rail',
    formation: '1914:rail',
    waypoints: [
      [6, 50, '1914-08-10T00:00:00Z'],
      [5, 50, '1914-08-14T00:00:00Z'],
    ],
    confidence: 'low',
    sources: [{ source: 'source:x' }],
  },
];

const sides: Side[] = [{ id: 'fr', name: 'France' }];
const records: CasualtyRecord[] = [
  {
    id: '1914:casualties-1',
    title: '22 August',
    timeRange: { start: '1914-08-10T00:00:00Z', end: '1914-08-11T00:00:00Z' },
    figures: [{ side: 'fr', category: 'killed', value: 27000, confidence: 'medium' }],
    sources: [{ source: 'source:x' }],
  },
];

const wrap = (ui: React.ReactNode) => (
  <ClockProvider range={{ start: START, end: END }} initialNow={Date.UTC(1914, 7, 17)}>
    {ui}
  </ClockProvider>
);

describe('<InstrumentsStrip>', () => {
  it('renders nothing when there are no instruments', () => {
    const { container } = render(
      wrap(
        <InstrumentsStrip
          clocks={[]}
          tallies={[]}
          supply={{ lines: [], routes: [], label: () => undefined }}
          casualties={{ records: [], sides: [] }}
        />,
      ),
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('renders compact summary pills that open cards on click, and expands to full bar gauges', () => {
    const onSelect = vi.fn();
    render(
      wrap(
        <InstrumentsStrip
          clocks={clocks}
          tallies={tallies}
          supply={{ lines: supplyLines, routes, label: () => '1. Armee' }}
          casualties={{ records, sides }}
          onSelect={onSelect}
        />,
      ),
    );

    const list = screen.getByRole('list', { name: 'Live instruments' });
    const planPill = within(list).getByRole('button', { name: /The plan: M\+15/ });
    fireEvent.click(planPill);
    expect(onSelect).toHaveBeenCalledWith('1914:clock-x');

    const expand = screen.getByRole('button', { name: /Gauges/ });
    expect(expand).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(expand);
    expect(expand).toHaveAttribute('aria-expanded', 'true');

    const detail = screen.getByRole('region', { name: 'Detailed instruments' });
    const row = within(detail).getByRole('button', { name: /The right wing: 14 of 16 corps/ });
    row.focus();
    fireEvent.click(row);
    expect(onSelect).toHaveBeenCalledWith('1914:tally-x');
    expect(screen.queryByRole('region', { name: 'Detailed instruments' })).toBeNull();
    // The row is gone; the keyboard is back on the control that opened it.
    expect(expand).toHaveFocus();
  });

  it('closes the detailed drawer on Escape and restores focus to the toggle', () => {
    render(
      wrap(
        <InstrumentsStrip
          clocks={clocks}
          tallies={[]}
          supply={{ lines: [], routes: [], label: () => undefined }}
          casualties={{ records: [], sides: [] }}
        />,
      ),
    );
    const expand = screen.getByRole('button', { name: /Gauges/ });
    fireEvent.click(expand);
    const detail = screen.getByRole('region', { name: 'Detailed instruments' });
    fireEvent.keyDown(detail, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'Detailed instruments' })).toBeNull();
    expect(expand).toHaveFocus();
  });

  it('closes the detailed drawer when focus leaves to the strip or outside, without chasing focus', () => {
    const onSelect = vi.fn();
    render(
      wrap(
        <div>
          <button type="button">Outside control</button>
          <InstrumentsStrip
            clocks={clocks}
            tallies={tallies}
            supply={{ lines: [], routes: [], label: () => undefined }}
            casualties={{ records: [], sides: [] }}
            onSelect={onSelect}
          />
        </div>,
      ),
    );

    const expand = screen.getByRole('button', { name: /Gauges/ });
    const outside = screen.getByRole('button', { name: 'Outside control' });
    const list = screen.getByRole('list', { name: 'Live instruments' });
    const planPill = within(list).getByRole('button', { name: /The plan: M\+15/ });

    // Moving focus inside the drawer keeps it open.
    act(() => expand.focus());
    fireEvent.click(expand);
    const detail = screen.getByRole('region', { name: 'Detailed instruments' });
    const closeBtn = within(detail).getByRole('button', { name: 'Close detailed instruments' });
    act(() => closeBtn.focus());
    expect(screen.getByRole('region', { name: 'Detailed instruments' })).toBeInTheDocument();

    // Moving focus back to a compact pill closes the drawer and leaves focus on the pill.
    act(() => planPill.focus());
    expect(screen.queryByRole('region', { name: 'Detailed instruments' })).toBeNull();
    expect(expand).toHaveAttribute('aria-expanded', 'false');
    expect(planPill).toHaveFocus();

    // Moving focus to an element outside the strip also closes the drawer without chasing focus.
    act(() => expand.focus());
    fireEvent.click(expand);
    expect(screen.getByRole('region', { name: 'Detailed instruments' })).toBeInTheDocument();
    act(() => outside.focus());
    expect(screen.queryByRole('region', { name: 'Detailed instruments' })).toBeNull();
    expect(outside).toHaveFocus();

    // Clicking a compact pill while expanded closes the drawer and opens that gauge's card.
    fireEvent.click(expand);
    expect(screen.getByRole('region', { name: 'Detailed instruments' })).toBeInTheDocument();
    fireEvent.click(planPill);
    expect(screen.queryByRole('region', { name: 'Detailed instruments' })).toBeNull();
    expect(onSelect).toHaveBeenCalledWith('1914:clock-x');
  });
});
