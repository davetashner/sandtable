import { act, fireEvent, render, screen } from '@testing-library/react';
import { useImperativeHandle, type ReactNode, type Ref } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClockProvider } from '../engine/ClockContext.js';
import { BATTLE_PITCH_DEG } from '../engine/map/terrain.js';
import type { Branch, Camera } from '../packs/schema/index.js';

interface CapturedMapViewProps {
  terrainTilesUrl?: string | undefined;
  terrain3d?: boolean | undefined;
  onTerrainAvailable?: ((available: boolean) => void) | undefined;
}

class FakeNavigationMap {
  moving = false;
  listeners = new Map<string, Set<() => void>>();
  isMoving = () => this.moving;
  on = (ev: string, fn: () => void) => {
    let set = this.listeners.get(ev);
    if (!set) {
      set = new Set();
      this.listeners.set(ev, set);
    }
    set.add(fn);
  };
  off = (ev: string, fn: () => void) => {
    this.listeners.get(ev)?.delete(fn);
  };
  finishMove() {
    this.moving = false;
    for (const fn of [...(this.listeners.get('moveend') ?? [])]) fn();
  }
}

let lastViewProps: CapturedMapViewProps = {};
let fakeMap = new FakeNavigationMap();
const flyTo = vi.fn((opts?: { duration?: number }) => {
  if (opts?.duration !== 0) fakeMap.moving = true;
});
const fitRegion = vi.fn((_region: unknown, opts?: { duration?: number }) => {
  if (opts?.duration !== 0) fakeMap.moving = true;
});

vi.mock('../engine/map/MapView.js', () => ({
  MapView: ({
    terrainTilesUrl,
    terrain3d,
    onTerrainAvailable,
    ref,
    children,
  }: CapturedMapViewProps & { ref?: Ref<unknown>; children?: ReactNode }) => {
    lastViewProps = { terrainTilesUrl, terrain3d, onTerrainAvailable };
    useImperativeHandle(ref, () => ({ flyTo, fitRegion, getMap: () => fakeMap }));
    return <>{children}</>;
  },
}));

const { MapSurface } = await import('./MapSurface.js');

const RANGE = {
  start: Date.UTC(1941, 11, 7, 16, 0, 0),
  end: Date.UTC(1941, 11, 7, 22, 0, 0),
};
const BRANCH: Branch = {
  id: '1941-pearl-harbor:historical',
  title: 'What happened',
  kind: 'historical',
  summary: 'Historical',
};
const CAMPAIGN_REGION: [number, number, number, number] = [99, -12, -155, 52];
const OAHU_REGION: [number, number, number, number] = [-158.35, 21.15, -157.55, 21.8];
const MIDWAY_REGION: [number, number, number, number] = [-177.5, 28.1, -177.2, 28.35];
const LIEGE_REGION: [number, number, number, number] = [5.25, 50.45, 5.95, 50.85];

const mountSurface = (props: Partial<Parameters<typeof MapSurface>[0]> = {}, syncUrl = false) => (
  <ClockProvider range={RANGE} initialNow={RANGE.start} syncUrl={syncUrl}>
    <MapSurface
      camera={{ center: [-157.96, 21.42], zoom: 9 } as Camera}
      borderYear={1941}
      branch={BRANCH}
      movement={{ routes: [], formations: [], sides: [] }}
      region={CAMPAIGN_REGION}
      {...props}
    />
  </ClockProvider>
);

describe('<MapSurface> 3D terrain toggle & pitched battle zoom-ins (sand-4ft.7)', () => {
  beforeEach(() => {
    lastViewProps = {};
    fakeMap = new FakeNavigationMap();
    flyTo.mockClear();
    fitRegion.mockClear();
  });

  afterEach(() => {
    delete (window as { matchMedia?: unknown }).matchMedia;
  });

  it('hides the 2D/3D toggle and leaves camera unpitched when terrainTiles is omitted', () => {
    render(mountSurface({ focusRegion: OAHU_REGION }));
    expect(lastViewProps.terrainTilesUrl).toBeUndefined();
    expect(screen.queryByRole('button', { name: '3D terrain' })).toBeNull();
    expect(flyTo).not.toHaveBeenCalled();
  });

  it('defers pitch easing until an active battle fit completes so navigation is never interrupted', () => {
    const { rerender } = render(mountSurface());
    expect(fitRegion).not.toHaveBeenCalled();

    // Enter battle zoom-in: starts the 1400 ms fitRegion animation to Oahu
    rerender(
      mountSurface({
        focusRegion: OAHU_REGION,
        focusTerrainTiles: 'oahu-dem-z12',
      }),
    );
    expect(fitRegion).toHaveBeenCalledTimes(1);
    expect(fitRegion).toHaveBeenCalledWith(OAHU_REGION, { padding: 48, maxZoom: 11, pitch: 0 });
    expect(fakeMap.isMoving()).toBe(true);
    expect(lastViewProps.terrainTilesUrl).toBe('/assets/tiles/oahu-dem-z12.pmtiles');

    // Battle-specific DEM probe resolves asynchronously while fitBounds is still in flight
    act(() => {
      lastViewProps.onTerrainAvailable?.(true);
    });
    expect(screen.getByRole('button', { name: '3D terrain' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // Must NOT start a pitch-only easeTo that would cancel the active fitBounds
    expect(flyTo).not.toHaveBeenCalled();

    // Once the battle fit reaches Oahu and emits moveend, pitch eases smoothly to 40°
    act(() => {
      fakeMap.finishMove();
    });
    expect(flyTo).toHaveBeenCalledTimes(1);
    expect(flyTo).toHaveBeenCalledWith({ pitch: BATTLE_PITCH_DEG, duration: 600 });

    // Leaving a battle with battle-only focusTerrainTiles still flattens back to pitch 0
    flyTo.mockClear();
    fitRegion.mockClear();
    rerender(mountSurface());
    expect(fitRegion).toHaveBeenCalledWith(CAMPAIGN_REGION, expect.objectContaining({ pitch: 0 }));
    expect(flyTo).not.toHaveBeenCalled();
  });

  it('cancels deferred pitch if the reader leaves the battle or switches to 2D before moveend', () => {
    const { rerender } = render(mountSurface());

    // Enter battle zoom-in and resolve DEM availability during the fit
    rerender(
      mountSurface({
        focusRegion: OAHU_REGION,
        focusTerrainTiles: 'oahu-dem-z12',
      }),
    );
    act(() => {
      lastViewProps.onTerrainAvailable?.(true);
    });
    expect(flyTo).not.toHaveBeenCalled();

    // Reader toggles 2D before the fit finishes
    fireEvent.click(screen.getByRole('button', { name: '3D terrain' }));
    act(() => {
      fakeMap.finishMove();
    });
    expect(flyTo).not.toHaveBeenCalled();

    // Re-enter 3D, start another battle fit, resolve DEM, then leave battle before moveend
    fireEvent.click(screen.getByRole('button', { name: '3D terrain' }));
    act(() => {
      fakeMap.finishMove();
    });
    flyTo.mockClear();
    rerender(mountSurface());
    act(() => {
      fakeMap.finishMove();
    });
    act(() => {
      lastViewProps.onTerrainAvailable?.(false);
    });

    rerender(
      mountSurface({
        focusRegion: OAHU_REGION,
        focusTerrainTiles: 'oahu-dem-z12',
      }),
    );
    act(() => {
      lastViewProps.onTerrainAvailable?.(true);
    });
    expect(flyTo).not.toHaveBeenCalled();

    // Leave battle zoom-in before moveend arrives
    rerender(mountSurface());
    act(() => {
      fakeMap.finishMove();
    });
    expect(flyTo).not.toHaveBeenCalled();
  });

  it('resolves focusTerrainTiles over pack terrainTiles, shows 2D/3D toggle, and toggles pitch once settled', () => {
    const { rerender } = render(
      mountSurface({
        terrainTiles: 'central-europe-dem-z10',
        focusRegion: OAHU_REGION,
        focusTerrainTiles: 'oahu-dem-z12',
      }),
    );
    // Simulate settled initial fit
    act(() => {
      fakeMap.finishMove();
    });

    expect(lastViewProps.terrainTilesUrl).toBe('/assets/tiles/oahu-dem-z12.pmtiles');
    // Toggle stays hidden until MapView confirms the DEM archive is reachable
    expect(screen.queryByRole('button', { name: '3D terrain' })).toBeNull();

    act(() => {
      lastViewProps.onTerrainAvailable?.(true);
    });

    const toggle = screen.getByRole('button', { name: '3D terrain' });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(lastViewProps.terrain3d).toBe(true);
    expect(flyTo).toHaveBeenCalledWith({ pitch: BATTLE_PITCH_DEG, duration: 600 });

    // Switching to 2D flattens pitch back to 0° immediately (even while pitch-easing)
    flyTo.mockClear();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(lastViewProps.terrain3d).toBe(false);
    expect(flyTo).toHaveBeenCalledWith({ pitch: 0, duration: 600 });

    // Switching back to 3D restores the 40° battle pitch
    flyTo.mockClear();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(lastViewProps.terrain3d).toBe(true);
    expect(flyTo).toHaveBeenCalledWith({ pitch: BATTLE_PITCH_DEG, duration: 600 });

    // Leaving the battle zoom-in fits the campaign region at pitch 0 without a competing flyTo
    flyTo.mockClear();
    fitRegion.mockClear();
    rerender(
      mountSurface({
        terrainTiles: 'central-europe-dem-z10',
        focusTerrainTiles: 'oahu-dem-z12',
      }),
    );
    expect(lastViewProps.terrainTilesUrl).toBe('/assets/tiles/central-europe-dem-z10.pmtiles');
    expect(fitRegion).toHaveBeenCalledWith(CAMPAIGN_REGION, expect.objectContaining({ pitch: 0 }));
    expect(flyTo).not.toHaveBeenCalled();
  });

  it('keeps battle zoom-ins flat under prefers-reduced-motion', () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: (q: string) => ({
        matches: q.includes('reduced-motion'),
        media: q,
        addEventListener: () => {},
        removeEventListener: () => {},
      }),
    });

    render(
      mountSurface({
        focusRegion: OAHU_REGION,
        focusTerrainTiles: 'oahu-dem-z12',
      }),
    );
    act(() => {
      fakeMap.finishMove();
      lastViewProps.onTerrainAvailable?.(true);
    });

    // 3D terrain toggle is still available, but automatic pitching is suppressed
    expect(screen.getByRole('button', { name: '3D terrain' })).toBeInTheDocument();
    expect(flyTo).not.toHaveBeenCalled();
  });

  it('persists 2D override in URL layers=-terrain and omits default 3D state', () => {
    window.history.replaceState(null, '', '/?t=1941-12-07T18:00:00Z');
    render(
      mountSurface(
        {
          focusRegion: OAHU_REGION,
          focusTerrainTiles: 'oahu-dem-z12',
        },
        true,
      ),
    );
    act(() => {
      fakeMap.finishMove();
      lastViewProps.onTerrainAvailable?.(true);
    });

    const toggle = screen.getByRole('button', { name: '3D terrain' });
    expect(window.location.search).not.toContain('layers=');

    fireEvent.click(toggle);
    expect(window.location.search).toContain('layers=-terrain');

    fireEvent.click(toggle);
    expect(window.location.search).not.toContain('layers=');
  });

  it('explicitly resets pitch to zero when switching directly from a pitched terrain battle to a flat battle', () => {
    const { rerender } = render(
      mountSurface({
        focusRegion: OAHU_REGION,
        focusTerrainTiles: 'oahu-dem-z12',
      }),
    );
    act(() => {
      fakeMap.finishMove();
      lastViewProps.onTerrainAvailable?.(true);
    });
    expect(screen.getByRole('button', { name: '3D terrain' })).toBeInTheDocument();
    expect(flyTo).toHaveBeenCalledWith({ pitch: BATTLE_PITCH_DEG, duration: 600 });

    // Switch directly to a battle with no terrain archive (never returning to campaign first)
    flyTo.mockClear();
    fitRegion.mockClear();
    act(() => {
      fakeMap.finishMove();
    });
    rerender(
      mountSurface({
        focusRegion: MIDWAY_REGION,
        focusTerrainTiles: undefined,
      }),
    );

    expect(lastViewProps.terrainTilesUrl).toBeUndefined();
    expect(screen.queryByRole('button', { name: '3D terrain' })).toBeNull();
    expect(fitRegion).toHaveBeenCalledTimes(1);
    expect(fitRegion).toHaveBeenCalledWith(MIDWAY_REGION, {
      padding: 48,
      maxZoom: 11,
      pitch: 0,
    });
    expect(flyTo).not.toHaveBeenCalled();
  });

  it('clears prior battle terrain availability and resets pitch while switching to another named DEM archive', () => {
    const { rerender } = render(
      mountSurface({
        focusRegion: OAHU_REGION,
        focusTerrainTiles: 'oahu-dem-z12',
      }),
    );
    act(() => {
      fakeMap.finishMove();
      lastViewProps.onTerrainAvailable?.(true);
    });
    expect(screen.getByRole('button', { name: '3D terrain' })).toBeInTheDocument();

    // Switch directly to a second battle with a different DEM archive whose probe is pending
    flyTo.mockClear();
    fitRegion.mockClear();
    act(() => {
      fakeMap.finishMove();
    });
    rerender(
      mountSurface({
        focusRegion: LIEGE_REGION,
        focusTerrainTiles: 'liege-meuse-dem-z12',
      }),
    );

    // Must not keep Oahu's 3D availability or carry its pitch into the unprobed battle
    expect(lastViewProps.terrainTilesUrl).toBe('/assets/tiles/liege-meuse-dem-z12.pmtiles');
    expect(screen.queryByRole('button', { name: '3D terrain' })).toBeNull();
    expect(fitRegion).toHaveBeenCalledWith(LIEGE_REGION, {
      padding: 48,
      maxZoom: 11,
      pitch: 0,
    });
    expect(flyTo).not.toHaveBeenCalled();

    // Once the new archive's probe succeeds and the flight lands, pitch eases to 40°
    act(() => {
      lastViewProps.onTerrainAvailable?.(true);
    });
    expect(screen.getByRole('button', { name: '3D terrain' })).toBeInTheDocument();
    expect(flyTo).not.toHaveBeenCalled();

    act(() => {
      fakeMap.finishMove();
    });
    expect(flyTo).toHaveBeenCalledWith({ pitch: BATTLE_PITCH_DEG, duration: 600 });
  });
});
