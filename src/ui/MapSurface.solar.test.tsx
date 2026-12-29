import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { ClockProvider, useClockControls } from '../engine/ClockContext.js';
import { DAY } from '../engine/clock.js';
import type { PackLayer } from '../engine/layers/pack-layers.js';
import type { Branch } from '../packs/schema/index.js';

let capturedLayers: readonly PackLayer[] = [];

vi.mock('../engine/map/MapView.js', () => ({
  MapView: ({
    layers = [],
    label,
    children,
  }: {
    layers?: readonly PackLayer[];
    label?: string;
    children?: ReactNode;
  }) => {
    capturedLayers = layers;
    return (
      <div role="region" aria-label={label ?? 'Map'}>
        {children}
      </div>
    );
  },
}));

const { MapSurface } = await import('./MapSurface.js');

const BRANCH: Branch = {
  id: '1941-pearl-harbor:historical',
  title: 'What happened',
  kind: 'historical',
  summary: 'Historical timeline',
};

const PEARL_RANGE = {
  start: Date.UTC(1941, 10, 25, 12, 0, 0),
  end: Date.UTC(1941, 11, 10, 20, 0, 0),
};

function ClockDriver({ onClock }: { onClock: (seek: (ms: number) => void) => void }) {
  const clock = useClockControls();
  onClock((ms) => clock.seek(ms));
  return null;
}

describe('<MapSurface> solar terminator integration', () => {
  beforeEach(() => {
    capturedLayers = [];
  });

  it('defaults ON for hour-scale / solarTerminator packs, scrubs continuously across sunrise, and toggles cleanly', () => {
    let seek: (ms: number) => void = () => {};
    const sunriseStart = Date.UTC(1941, 11, 7, 16, 56, 0);
    render(
      <ClockProvider range={PEARL_RANGE} initialNow={sunriseStart} syncUrl={false}>
        <ClockDriver onClock={(fn) => (seek = fn)} />
        <MapSurface
          camera={{ center: [-157.96, 21.4], zoom: 9.0 }}
          borderYear={1941}
          solarTerminator
          campaignSpanMs={PEARL_RANGE.end - PEARL_RANGE.start}
          branch={BRANCH}
          movement={{ routes: [], formations: [], sides: [] }}
          region={[99, -12, -155, 52]}
        />
      </ClockProvider>,
    );

    const toggle = screen.getByRole('button', { name: 'Day and night shading' });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    const initialNight = capturedLayers.find((l) => l.id === 'solar-night');
    const initialTwilight = capturedLayers.find((l) => l.id === 'solar-twilight');
    expect(initialNight).toBeDefined();
    expect(initialTwilight).toBeDefined();

    const twilightLatAtOahu = (): number => {
      const twilight = capturedLayers.find((l) => l.id === 'solar-twilight');
      const geom = twilight?.features[0]?.geometry;
      expect(geom?.type).toBe('LineString');
      const coords = (geom as { type: 'LineString'; coordinates: [number, number][] }).coordinates;
      const atOahu = coords.find(([lng]) => lng === -158);
      expect(atOahu).toBeDefined();
      return atOahu![1];
    };

    // Incremental 1-minute scrubbing across Oahu sunrise (16:56 -> 17:04 UTC) updates continuously
    // on every minute with small, monotonic steps rather than freezing and jumping.
    let prevNight = initialNight;
    let prevLat = twilightLatAtOahu();
    expect(prevLat).toBeLessThan(21.35);

    for (let minute = 1; minute <= 8; minute += 1) {
      act(() => seek(sunriseStart + minute * 60_000));
      const nextNight = capturedLayers.find((l) => l.id === 'solar-night');
      expect(nextNight).toBeDefined();
      expect(nextNight).not.toBe(prevNight);
      expect(nextNight!.features[0]!.geometry).not.toEqual(prevNight!.features[0]!.geometry);

      const nextLat = twilightLatAtOahu();
      const stepDeg = nextLat - prevLat;
      expect(stepDeg).toBeGreaterThan(0.35);
      expect(stepDeg).toBeLessThan(0.65);

      prevNight = nextNight;
      prevLat = nextLat;
    }
    // By 17:04 UTC (06:34 HST), the dawn terminator has swept north of Pearl Harbor (21.35°N)
    expect(prevLat).toBeGreaterThan(21.35);

    // Sub-minute scrubbing (10 s) also advances continuously without any quantization freeze
    const preStepLat = prevLat;
    const preStepNight = prevNight;
    act(() => seek(sunriseStart + 8 * 60_000 + 10_000));
    const subMinuteNight = capturedLayers.find((l) => l.id === 'solar-night');
    expect(subMinuteNight).toBeDefined();
    expect(subMinuteNight).not.toBe(preStepNight);
    const subMinuteStepDeg = twilightLatAtOahu() - preStepLat;
    expect(subMinuteStepDeg).toBeGreaterThan(0.05);
    expect(subMinuteStepDeg).toBeLessThan(0.15);

    // Scrubbing to 18:25 UTC (07:55 HST attack) continues advancing the terminator geometry
    act(() => seek(Date.UTC(1941, 11, 7, 18, 25, 0)));
    const attackNight = capturedLayers.find((l) => l.id === 'solar-night');
    expect(attackNight).toBeDefined();
    expect(attackNight).not.toBe(subMinuteNight);
    expect(twilightLatAtOahu()).toBeGreaterThan(48);

    // Toggling off removes both solar layers; toggling back restores them
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(capturedLayers.some((l) => l.id.startsWith('solar-'))).toBe(false);

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(capturedLayers.some((l) => l.id === 'solar-night')).toBe(true);
  });

  it('defaults OFF for multi-month day-scale packs and lets readers opt in via the toggle', () => {
    const longRange = {
      start: Date.UTC(1914, 7, 2, 0, 0, 0),
      end: Date.UTC(1914, 10, 25, 0, 0, 0),
    };
    render(
      <ClockProvider range={longRange} syncUrl={false}>
        <MapSurface
          camera={{ center: [4.2, 49.7], zoom: 6.3 }}
          borderYear={1914}
          campaignSpanMs={115 * DAY}
          branch={BRANCH}
          movement={{ routes: [], formations: [], sides: [] }}
          region={[-1.5, 46, 10.5, 53]}
        />
      </ClockProvider>,
    );

    const toggle = screen.getByRole('button', { name: 'Day and night shading' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(capturedLayers.some((l) => l.id.startsWith('solar-'))).toBe(false);

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(capturedLayers.map((l) => l.id).slice(0, 2)).toEqual(['solar-night', 'solar-twilight']);
  });

  it('persists overrides via the URL layers= slot and keeps default state out of the URL', () => {
    window.history.replaceState(null, '', '/?t=1941-12-07T18:25:00Z');
    render(
      <ClockProvider range={PEARL_RANGE} pack="1941-pearl-harbor">
        <MapSurface
          camera={{ center: [-175, 30], zoom: 2.6 }}
          borderYear={1941}
          solarTerminator
          campaignSpanMs={PEARL_RANGE.end - PEARL_RANGE.start}
          branch={BRANCH}
          movement={{ routes: [], formations: [], sides: [] }}
          region={[99, -12, -155, 52]}
        />
      </ClockProvider>,
    );

    const toggle = screen.getByRole('button', { name: 'Day and night shading' });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(window.location.search).not.toContain('layers=');

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(window.location.search).toContain('layers=-solar');

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(window.location.search).not.toContain('layers=');
  });
});
