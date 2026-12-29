import { describe, expect, it } from 'vitest';
import { mapProbe } from '../map-probe.js';
import {
  SOLAR_AUTO_MAX_SPAN_MS,
  buildTerminatorLayers,
  defaultSolarTerminator,
  solarElevationDeg,
  subsolarPoint,
  terminatorGeometry,
  terminatorLatitude,
} from './terminator.js';

/** Shoelace signed area in planar (lng, lat) space; positive = CCW exterior ring. */
function signedArea(ring: readonly [number, number][]): number {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    const [x1, y1] = ring[i]!;
    const [x2, y2] = ring[i + 1]!;
    sum += x1 * y2 - x2 * y1;
  }
  return sum / 2;
}

describe('subsolarPoint', () => {
  it('places the Sun near the Tropics at the 1941 solstices and the Equator at the equinoxes', () => {
    const junSolstice = subsolarPoint(Date.UTC(1941, 5, 21, 12, 0, 0));
    expect(junSolstice.lat).toBeGreaterThan(23.3);
    expect(junSolstice.lat).toBeLessThan(23.5);
    expect(Math.abs(junSolstice.lng)).toBeLessThan(1.5);

    const decSolstice = subsolarPoint(Date.UTC(1941, 11, 21, 12, 0, 0));
    expect(decSolstice.lat).toBeLessThan(-23.3);
    expect(decSolstice.lat).toBeGreaterThan(-23.5);
    expect(Math.abs(decSolstice.lng)).toBeLessThan(1.5);

    const vernal = subsolarPoint(Date.UTC(1941, 2, 21, 0, 21, 0));
    expect(Math.abs(vernal.lat)).toBeLessThan(0.15);

    const autumnal = subsolarPoint(Date.UTC(1941, 8, 23, 10, 33, 0));
    expect(Math.abs(autumnal.lat)).toBeLessThan(0.15);
  });

  it('moves westward at ~15° per hour and keeps GHA consistent with longitude', () => {
    const t0 = Date.UTC(1941, 11, 7, 12, 0, 0);
    const t6 = Date.UTC(1941, 11, 7, 18, 0, 0);
    const s0 = subsolarPoint(t0);
    const s6 = subsolarPoint(t6);
    const deltaLng = s6.lng - s0.lng;
    expect(deltaLng).toBeCloseTo(-90, 0);
    // GHA in [0, 360) equals -subsolarLng mod 360
    expect((s6.gha + s6.lng + 360) % 360).toBeCloseTo(0, 6);
  });
});

describe('1941 Pearl Harbor astronomical geometry', () => {
  const PEARL_HARBOR: [number, number] = [-157.96, 21.35];
  const KIDO_BUTAI_LAUNCH: [number, number] = [-158.0, 25.2];
  const MIDWAY: [number, number] = [-177.38, 28.21];
  const WAKE: [number, number] = [166.65, 19.28];
  const TOKYO: [number, number] = [139.69, 35.69];
  const WASHINGTON: [number, number] = [-77.04, 38.9];

  it('places the subsolar point and dawn terminator accurately at Dec 7, 1941 18:25 UTC (07:55 HST)', () => {
    const tAttack = Date.UTC(1941, 11, 7, 18, 25, 0);
    const sub = subsolarPoint(tAttack);

    // Late northern autumn (2 weeks before winter solstice) and ~18:25 UTC
    expect(sub.lat).toBeGreaterThan(-22.8);
    expect(sub.lat).toBeLessThan(-22.4);
    expect(sub.lng).toBeGreaterThan(-99.0);
    expect(sub.lng).toBeLessThan(-97.8);

    // Oahu is ~1.5 hours past sunrise (morning daylight), Washington is early afternoon
    const oahuElev = solarElevationDeg(sub, ...PEARL_HARBOR);
    expect(oahuElev).toBeGreaterThan(15);
    expect(oahuElev).toBeLessThan(20);
    expect(solarElevationDeg(sub, ...WASHINGTON)).toBeGreaterThan(22);

    // Dawn terminator has swept west of Oahu toward Midway/Date Line, while Wake and Tokyo are still in night
    const midwayElev = solarElevationDeg(sub, ...MIDWAY);
    expect(midwayElev).toBeGreaterThan(-3);
    expect(midwayElev).toBeLessThan(0.5);
    expect(solarElevationDeg(sub, ...WAKE)).toBeLessThan(-10);
    expect(solarElevationDeg(sub, ...TOKYO)).toBeLessThan(-35);

    // At Oahu's longitude, night only begins well north of Hawaii (~50.5°N)
    const termAtOahuLng = terminatorLatitude(sub, PEARL_HARBOR[0]);
    expect(termAtOahuLng).toBeGreaterThan(48);
    expect(termAtOahuLng).toBeLessThan(53);
  });

  it('sweeps the dawn terminator smoothly across Oahu from Dec 6 night approach through Dec 7 morning', () => {
    // 06:00 HST (16:30 UTC): Kido Butai launches in pre-dawn darkness
    const tLaunch = Date.UTC(1941, 11, 7, 16, 30, 0);
    const sLaunch = subsolarPoint(tLaunch);
    expect(solarElevationDeg(sLaunch, ...KIDO_BUTAI_LAUNCH)).toBeLessThan(-6);
    expect(solarElevationDeg(sLaunch, ...PEARL_HARBOR)).toBeLessThan(-5);

    // 06:30 HST (17:00 UTC): geometric sunrise crosses Oahu
    const tSunrise = Date.UTC(1941, 11, 7, 17, 0, 0);
    const sSunrise = subsolarPoint(tSunrise);
    expect(Math.abs(solarElevationDeg(sSunrise, ...PEARL_HARBOR))).toBeLessThan(0.5);

    // 07:55 HST (18:25 UTC): Oahu is fully lit in early morning sun
    const tAttack = Date.UTC(1941, 11, 7, 18, 25, 0);
    const sAttack = subsolarPoint(tAttack);
    expect(solarElevationDeg(sAttack, ...PEARL_HARBOR)).toBeGreaterThan(15);

    // Verify monotonic westward motion of subsolar point across the approach & attack
    const tApproach = Date.UTC(1941, 11, 7, 12, 0, 0);
    expect(subsolarPoint(tApproach).lng).toBeGreaterThan(sLaunch.lng);
    expect(sLaunch.lng).toBeGreaterThan(sSunrise.lng);
    expect(sSunrise.lng).toBeGreaterThan(sAttack.lng);
  });

  it('advances continuously across Oahu on 1-minute increments around sunrise without plateaus or jumps', () => {
    const start = Date.UTC(1941, 11, 7, 16, 55, 0);
    const steps = 10; // 16:55 through 17:05 UTC (06:25–06:35 HST)
    const subLngs: number[] = [];
    const termLats: number[] = [];
    const oahuElevs: number[] = [];

    for (let m = 0; m <= steps; m += 1) {
      const t = start + m * 60_000;
      const geom = terminatorGeometry(t);
      subLngs.push(geom.subsolar.lng);
      // Sample vertex at -158° (Oahu's meridian) directly from the emitted curve
      const oahuVertex = geom.twilightLine.find(([lng]) => lng === -158);
      expect(oahuVertex).toBeDefined();
      termLats.push(oahuVertex![1]);
      oahuElevs.push(solarElevationDeg(geom.subsolar, ...PEARL_HARBOR));
    }

    // Crosses from pre-dawn night to daylight over Pearl Harbor during this window
    expect(oahuElevs[0]!).toBeLessThan(0);
    expect(oahuElevs[steps]!).toBeGreaterThan(0);

    for (let i = 1; i <= steps; i += 1) {
      // Sun moves steadily west ~0.25°/min with no frozen buckets or multi-minute jumps
      const dLng = subLngs[i - 1]! - subLngs[i]!;
      expect(dLng).toBeGreaterThan(0.2);
      expect(dLng).toBeLessThan(0.3);

      // Terminator curve at -158° advances steadily northward across Oahu every single minute
      const dLat = termLats[i]! - termLats[i - 1]!;
      expect(dLat).toBeGreaterThan(0.35);
      expect(dLat).toBeLessThan(0.65);
    }
  });
});

describe('terminatorGeometry', () => {
  const cases = [
    ['northern winter (Dec 7, 1941)', Date.UTC(1941, 11, 7, 18, 25, 0), 'north'],
    ['northern summer (Jun 21, 1941)', Date.UTC(1941, 5, 21, 12, 0, 0), 'south'],
    ['vernal equinox (Mar 21, 1941)', Date.UTC(1941, 2, 21, 0, 21, 0), null],
    ['autumnal equinox (Sep 23, 1941)', Date.UTC(1941, 8, 23, 10, 33, 0), null],
  ] as const;

  for (const [label, ms, expectedPole] of cases) {
    it(`builds a valid, antimeridian-continuous CCW night polygon for ${label}`, () => {
      const geom = terminatorGeometry(ms);
      if (expectedPole) expect(geom.darkPole).toBe(expectedPole);

      // Antimeridian continuity: -180° and +180° endpoints match bit-for-bit
      const first = geom.twilightLine[0]!;
      const last = geom.twilightLine[geom.twilightLine.length - 1]!;
      expect(first[0]).toBe(-180);
      expect(last[0]).toBe(180);
      expect(first[1]).toBe(last[1]);

      // All coordinates strictly finite and within GeoJSON bounds
      for (const [lng, lat] of [...geom.twilightLine, ...geom.nightRing]) {
        expect(Number.isFinite(lng)).toBe(true);
        expect(Number.isFinite(lat)).toBe(true);
        expect(lng).toBeGreaterThanOrEqual(-180);
        expect(lng).toBeLessThanOrEqual(180);
        expect(lat).toBeGreaterThanOrEqual(-89.9);
        expect(lat).toBeLessThanOrEqual(89.9);
      }

      // Closed RFC 7946 counter-clockwise exterior ring
      expect(geom.nightRing[0]).toEqual(geom.nightRing[geom.nightRing.length - 1]);
      expect(signedArea(geom.nightRing)).toBeGreaterThan(0);
    });
  }
});

describe('defaultSolarTerminator', () => {
  it('activates by default on short/hour-scale packs and stays off on multi-month packs', () => {
    expect(defaultSolarTerminator(true, 115 * 86_400_000)).toBe(true);
    expect(defaultSolarTerminator(false, 10 * 86_400_000)).toBe(false);
    expect(defaultSolarTerminator(undefined, 15.3 * 86_400_000)).toBe(true);
    expect(defaultSolarTerminator(undefined, SOLAR_AUTO_MAX_SPAN_MS)).toBe(true);
    expect(defaultSolarTerminator(undefined, 115 * 86_400_000)).toBe(false);
    expect(defaultSolarTerminator(undefined, undefined)).toBe(false);
  });
});

describe('buildTerminatorLayers', () => {
  it('emits solar-night polygon and solar-twilight band+edge with theme-aware colours', () => {
    const ms = Date.UTC(1941, 11, 7, 18, 25, 0);
    const light = buildTerminatorLayers(ms, 'light');
    const dark = buildTerminatorLayers(ms, 'dark');

    expect(light.map((l) => l.id)).toEqual(['solar-night', 'solar-twilight']);
    expect(light[0]!.features[0]!.geometry.type).toBe('Polygon');
    expect(light[1]!.features).toHaveLength(2);
    expect(light[1]!.features[0]!.geometry.type).toBe('LineString');
    expect(light[0]!.features[0]!.properties['fill']).not.toBe(
      dark[0]!.features[0]!.properties['fill'],
    );
  });

  it('does not trigger mapProbe route-span errors across the Pacific', () => {
    const layers = buildTerminatorLayers(Date.UTC(1941, 11, 7, 18, 25, 0), 'light');
    const probe = mapProbe({ layers, region: [99, -12, -155, 52] });
    expect(probe.widestPath).toBeNull();
    expect(probe.layers.map((l) => l.id)).toEqual(['solar-night', 'solar-twilight']);
  });
});
