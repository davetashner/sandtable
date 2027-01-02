import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MediaIndexEntry } from '../../packs/media-index.js';
import { haversineKm } from '../geo.js';
import { resetTokenColors } from './colors.js';
import {
  buildMediaPinLayers,
  MEDIA_FOV_DEG,
  MEDIA_SIGHTLINE_KM,
  mediaPins,
  sightlineWedge,
} from './media-pins.js';

function entry(overrides: Partial<MediaIndexEntry> = {}): MediaIndexEntry {
  return {
    id: 'media:scene/test/photo',
    dir: 'scenes/test',
    original: { src: 'scenes/test/photo.jpg', width: 1200, height: 800, type: 'image/jpeg' },
    variants: [],
    width: 1200,
    height: 800,
    caption: 'Test archival photograph.',
    credit: 'Archive credit.',
    licence: 'public domain',
    colorized: false,
    present: true,
    ...overrides,
  };
}

afterEach(() => {
  document.documentElement.removeAttribute('style');
  resetTokenColors();
});

describe('mediaPins', () => {
  it('selects only entries carrying a cameraLocation and distinguishes verified vs estimated viewpoints', () => {
    const pins = mediaPins([
      entry({ id: 'media:scene/a/no-loc' }),
      entry({
        id: 'media:scene/b/verified',
        cameraLocation: [5.4908, 50.6744],
        cameraBasis: 'verified',
      }),
      entry({
        id: 'media:scene/c/estimated',
        cameraLocation: [3.9523, 50.4546],
        cameraBearing: 5,
        cameraBasis: 'estimated',
      }),
    ]);
    expect(pins.map((p) => p.id)).toEqual(['media:scene/b/verified', 'media:scene/c/estimated']);
    expect(pins[0]!.bearing).toBeUndefined();
    expect(pins[0]!.estimated).toBe(false);
    expect(pins[1]!.bearing).toBe(5);
    expect(pins[1]!.estimated).toBe(true);
  });
});

describe('sightlineWedge', () => {
  it('produces a closed geodesic sector centered on the camera bearing', () => {
    const origin: [number, number] = [3.9522, 50.4541];
    const ring = sightlineWedge(origin, 0, MEDIA_SIGHTLINE_KM, MEDIA_FOV_DEG, 8);
    expect(ring[0]).toEqual(origin);
    expect(ring.at(-1)).toEqual(origin);
    expect(ring).toHaveLength(1 + 9 + 1);

    // Midpoint along due-north bearing sits due north at MEDIA_SIGHTLINE_KM
    const apex = ring[5]!;
    expect(apex[0]).toBeCloseTo(origin[0], 4);
    expect(apex[1]).toBeGreaterThan(origin[1]);
    expect(haversineKm(origin, apex)).toBeCloseTo(MEDIA_SIGHTLINE_KM, 2);

    // Outer rays sit symmetrically east and west of origin
    const westRay = ring[1]!;
    const eastRay = ring[9]!;
    expect(westRay[0]).toBeLessThan(origin[0]);
    expect(eastRay[0]).toBeGreaterThan(origin[0]);
    expect(westRay[1]).toBeCloseTo(eastRay[1], 4);
  });

  it('unwraps longitudes cleanly near the antimeridian without wrapping the globe', () => {
    const origin: [number, number] = [179.99, 28.2];
    const ring = sightlineWedge(origin, 90, 5, 50, 8);
    const lngs = ring.map((p) => p[0]);
    expect(Math.max(...lngs) - Math.min(...lngs)).toBeLessThan(1);
  });
});

describe('buildMediaPinLayers', () => {
  it('returns no layers when no media entries are geolocated', () => {
    expect(buildMediaPinLayers({ entries: [entry()] })).toEqual([]);
  });

  it('distinguishes estimated pins with an approximate halo and softer sightline wash', () => {
    document.documentElement.style.setProperty('--brass', '#745519');
    document.documentElement.style.setProperty('--panel', '#efe9d8');
    document.documentElement.style.setProperty('--ink', '#241f16');
    resetTokenColors();

    const onSelect = vi.fn();
    const layers = buildMediaPinLayers({
      entries: [
        entry({
          id: 'media:scene/loncin/photo',
          cameraLocation: [5.4908, 50.6744],
          cameraBearing: 325,
          cameraBasis: 'verified',
        }),
        entry({
          id: 'media:scene/mons/photo',
          cameraLocation: [3.9523, 50.4546],
          cameraBearing: 5,
          cameraBasis: 'estimated',
        }),
      ],
      onSelect,
    });

    expect(layers.map((l) => l.id)).toEqual([
      'media-sightlines',
      'media-pin-approx',
      'media-pins',
      'media-pin-icons',
    ]);

    const sightlines = layers.find((l) => l.id === 'media-sightlines')!;
    expect(sightlines.features).toHaveLength(2);
    expect(sightlines.features[0]!.properties['id']).toBe('media:scene/loncin/photo#fov');
    expect(sightlines.features[1]!.properties['id']).toBe('media:scene/mons/photo#fov');
    // Estimated wedge has a softer fill than a verified wedge
    expect(sightlines.features[0]!.properties['fill']).not.toBe(
      sightlines.features[1]!.properties['fill'],
    );

    // Only the estimated pin receives the approximate dashed halo
    const approx = layers.find((l) => l.id === 'media-pin-approx')!;
    expect(approx.features.map((f) => f.properties['id'])).toEqual(['media:scene/mons/photo']);

    const pins = layers.find((l) => l.id === 'media-pins')!;
    expect(pins.features).toHaveLength(2);
    pins.onSelect?.('media:scene/loncin/photo');
    expect(onSelect).toHaveBeenCalledWith('media:scene/loncin/photo');

    const icons = layers.find((l) => l.id === 'media-pin-icons')!;
    expect(icons.features).toHaveLength(2);
    expect(icons.images).toHaveLength(1);
  });

  it('omits sightlines and approximate halo for verified geolocated photos without bearings', () => {
    const layers = buildMediaPinLayers({
      entries: [
        entry({
          id: 'media:scene/loncin/photo',
          cameraLocation: [5.4908, 50.6744],
          cameraBasis: 'verified',
        }),
      ],
    });
    expect(layers.map((l) => l.id)).toEqual(['media-pins', 'media-pin-icons']);
  });
});
