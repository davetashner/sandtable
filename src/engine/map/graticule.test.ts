import { describe, expect, it, vi } from 'vitest';
import { placeLabels } from '../layers/places.js';
import {
  GRATICULE_LAYER_ID,
  GRATICULE_SOURCE,
  graticuleGeoJSON,
  graticuleLayer,
  isGlobePointVisible,
  projectOnMap,
} from './graticule.js';

describe('graticuleGeoJSON', () => {
  it('generates client-side 10° meridians and parallels with 30° major markings', () => {
    const geo = graticuleGeoJSON();
    expect(geo.type).toBe('FeatureCollection');

    const meridians = geo.features.filter((f) => f.properties.axis === 'meridian');
    const parallels = geo.features.filter((f) => f.properties.axis === 'parallel');

    // -180..170 step 10 => 36 meridians (omitting duplicate +180 on the globe)
    expect(meridians).toHaveLength(36);
    expect(meridians[0]!.properties.degree).toBe(-180);
    expect(meridians.at(-1)!.properties.degree).toBe(170);

    // -80..80 step 10 => 17 parallels
    expect(parallels).toHaveLength(17);
    expect(parallels[0]!.properties.degree).toBe(-80);
    expect(parallels.at(-1)!.properties.degree).toBe(80);

    // Equator, prime meridian and antimeridian are marked major; 10° lines are minor
    expect(parallels.find((f) => f.properties.degree === 0)!.properties.major).toBe(true);
    expect(parallels.find((f) => f.properties.degree === 10)!.properties.major).toBe(false);
    expect(meridians.find((f) => f.properties.degree === -180)!.properties.major).toBe(true);
    expect(meridians.find((f) => f.properties.degree === 0)!.properties.major).toBe(true);
    expect(meridians.find((f) => f.properties.degree === 10)!.properties.major).toBe(false);

    // Sampled every 5° so parallels curve smoothly on the 3D globe
    const equator = parallels.find((f) => f.properties.degree === 0)!;
    expect(equator.geometry.coordinates).toHaveLength(73);
    expect(equator.geometry.coordinates[0]).toEqual([-180, 0]);
    expect(equator.geometry.coordinates[1]).toEqual([-175, 0]);
    expect(equator.geometry.coordinates.at(-1)).toEqual([180, 0]);

    // Meridians stop at ±80° to avoid pinching at the poles
    const prime = meridians.find((f) => f.properties.degree === 0)!;
    expect(prime.geometry.coordinates).toHaveLength(33);
    expect(prime.geometry.coordinates[0]).toEqual([0, -80]);
    expect(prime.geometry.coordinates.at(-1)).toEqual([0, 80]);
  });

  it('caches the default graticule so theme switches do not reallocate it', () => {
    expect(graticuleGeoJSON()).toBe(graticuleGeoJSON());
    expect(graticuleGeoJSON(15, 45)).not.toBe(graticuleGeoJSON());
  });
});

describe('graticuleLayer', () => {
  it('targets the inline graticule source and fades out by tactical zoom', () => {
    const light = graticuleLayer('light');
    const dark = graticuleLayer('dark');
    expect(light.id).toBe(GRATICULE_LAYER_ID);
    expect(light.source).toBe(GRATICULE_SOURCE);
    expect(light.type).toBe('line');
    expect(light.maxzoom).toBe(9.5);
    expect(dark.paint!['line-color']).not.toBe(light.paint!['line-color']);
  });
});

describe('isGlobePointVisible & projectOnMap', () => {
  it('treats visible Pacific theatre points as visible and far-side points as occluded', () => {
    const pacificCamera = {
      center: { lng: -175, lat: 30 },
      zoom: 2.6,
      pitch: 0,
      bearing: 0,
      viewportHeight: 900,
    };
    // Honolulu, Tokyo and Manila sit inside the visible perspective horizon at Pacific zoom
    expect(isGlobePointVisible(pacificCamera, [-157.86, 21.31])).toBe(true);
    expect(isGlobePointVisible(pacificCamera, [139.7, 35.7])).toBe(true);
    expect(isGlobePointVisible(pacificCamera, [120.98, 14.6])).toBe(true);
    // London and the antipode sit behind the globe
    expect(isGlobePointVisible(pacificCamera, [-0.12, 51.5])).toBe(false);
    expect(isGlobePointVisible(pacificCamera, [5, -30])).toBe(false);
  });

  it('occludes points within the 90° near hemisphere that lie beyond the perspective horizon', () => {
    // At z3, height=800, default fov≈36.87°: globeRadiusPixels ≈ 651.9 px,
    // cameraToCenterDistance = 1200 px → horizon half-angle ≈ 69.4° (far tighter than 90°).
    const z3Camera = {
      center: { lng: 0, lat: 0 },
      zoom: 3,
      pitch: 0,
      bearing: 0,
      viewportHeight: 800,
    };
    // 60° east is inside the 69.4° perspective horizon; 75° east is still in the
    // 90° near hemisphere (cos 75° > 0) yet occluded behind the curved horizon.
    expect(isGlobePointVisible(z3Camera, [60, 0])).toBe(true);
    expect(isGlobePointVisible(z3Camera, [75, 0])).toBe(false);

    // Zooming closer (z5 → horizon ≈ 43.5°) pulls the horizon in further:
    // 50° east is well inside the near hemisphere yet occluded.
    const z5Camera = { ...z3Camera, zoom: 5 };
    expect(isGlobePointVisible(z5Camera, [35, 0])).toBe(true);
    expect(isGlobePointVisible(z5Camera, [50, 0])).toBe(false);
  });

  it('accounts for camera pitch and bearing when computing the perspective horizon', () => {
    // At z2.5, height=800, unpitched horizon is ~74°, so 60° north is visible.
    const base = {
      center: { lng: 0, lat: 0 },
      zoom: 2.5,
      pitch: 0,
      bearing: 0,
      viewportHeight: 800,
    };
    expect(isGlobePointVisible(base, [0, 60])).toBe(true);
    expect(isGlobePointVisible(base, [0, -60])).toBe(true);

    // Pitching 55° northward moves the camera south of the equator and pulls the
    // forward (northern) horizon inward past 60° N while keeping 60° S visible.
    const pitchedNorth = { ...base, pitch: 55, bearing: 0 };
    expect(isGlobePointVisible(pitchedNorth, [0, 60])).toBe(false);
    expect(isGlobePointVisible(pitchedNorth, [0, -60])).toBe(true);

    // Rotating bearing 180° (looking south) mirrors the horizon asymmetry.
    const pitchedSouth = { ...base, pitch: 55, bearing: 180 };
    expect(isGlobePointVisible(pitchedSouth, [0, 60])).toBe(true);
    expect(isGlobePointVisible(pitchedSouth, [0, -60])).toBe(false);
  });

  it('keeps local battle-zoom points visible while dropping distant over-horizon places', () => {
    const oahuBattle = {
      center: { lng: -157.96, lat: 21.4 },
      zoom: 12,
      pitch: 0,
      bearing: 0,
      viewportHeight: 900,
    };
    // Ford Island & Honolulu sit well inside the battle-zoom horizon; Tokyo (~60° away) is beyond it
    expect(isGlobePointVisible(oahuBattle, [-157.96, 21.36])).toBe(true);
    expect(isGlobePointVisible(oahuBattle, [-157.86, 21.31])).toBe(true);
    expect(isGlobePointVisible(oahuBattle, [139.7, 35.7])).toBe(false);
  });

  it('drops over-horizon near-hemisphere labels before collision layout so visible labels survive', () => {
    // Simulate MapLibre projecting an occluded over-horizon point (75° E at z3)
    // onto the exact screen pixel of a visible front-side place (0°, 0°).
    const project = vi.fn(() => ({ x: 400, y: 300 }));
    const globeMap = {
      project,
      getCenter: () => ({ lng: 0, lat: 0 }),
      getZoom: () => 3,
      getPitch: () => 0,
      getBearing: () => 0,
      getContainer: () => ({ clientHeight: 800 }),
      getProjection: () => ({ type: 'globe' }),
    };

    expect(projectOnMap(globeMap as never, [0, 0], 'globe')).toEqual([400, 300]);
    expect(projectOnMap(globeMap as never, [75, 0], 'globe')).toBeNull();

    // Even when the over-horizon label has higher priority, dropping it before
    // collision layout prevents it from suppressing the visible front-side label.
    const placed = placeLabels(
      [
        {
          id: 'over-horizon',
          text: 'Occluded Capital',
          position: [75, 0],
          priority: 100,
          size: 12,
          gap: 6,
        },
        { id: 'visible', text: 'Front Harbor', position: [0, 0], priority: 10, size: 12, gap: 6 },
      ],
      (p) => projectOnMap(globeMap as never, p, 'globe'),
    );
    expect(placed.get('over-horizon')?.visible).toBe(false);
    expect(placed.get('visible')?.visible).toBe(true);

    // Under Mercator, the same 75° E point still projects normally.
    const mercatorMap = {
      ...globeMap,
      getProjection: () => ({ type: 'mercator' }),
    };
    expect(projectOnMap(mercatorMap as never, [75, 0], 'mercator')).toEqual([400, 300]);

    // Non-finite projection returns null.
    const nanMap = { project: () => ({ x: Number.NaN, y: 10 }) };
    expect(projectOnMap(nanMap as never, [4, 50])).toBeNull();
  });
});
