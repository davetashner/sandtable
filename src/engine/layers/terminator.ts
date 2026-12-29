/**
 * Live astronomical Day/Night solar terminator layer (`sand-4ft.2`).
 *
 * Pure client-side solar geometry from UTC epoch ms — no external geo library
 * and no network requests. Computes the subsolar point (solar declination and
 * Greenwich Hour Angle) using the USNO / Astronomical Almanac low-precision
 * equations (~0.01° accuracy from 1800–2200), then builds:
 *
 * - a closed RFC 7946 counter-clockwise GeoJSON night-hemisphere polygon
 *   covering the dark pole cleanly in both Mercator and Globe projections, and
 * - a continuous twilight terminator curve across [-180°, +180°] with matching
 *   endpoints at the antimeridian so Pacific views centered near 180° join
 *   seamlessly across world copies.
 *
 * Lives strictly inside the lazy `MapSurface` chunk.
 */
import type { MapTheme } from '../map/style.js';
import type { RGBA } from './colors.js';
import { css, type PackLayer } from './pack-layers.js';

type LngLat = [number, number];

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;
const MS_PER_DAY = 86_400_000;
/** J2000.0 epoch: 2000-01-01T12:00:00Z (JD 2451545.0). */
const J2000_MS = Date.UTC(2000, 0, 1, 12, 0, 0);

/**
 * Polar cap latitude for closing the night polygon. Just inside ±90° so every
 * coordinate is strictly finite and Mercator projection never hits a log(0)
 * singularity, while still closing the polar cap cleanly on a 3D globe.
 */
const POLE_LAT = 89.9;

/** Minimum |declination| (degrees) to keep tan(delta) finite on exact equinoxes. */
const MIN_ABS_DEC_DEG = 1e-4;

/** Sampling step in degrees of longitude along the terminator curve. */
const STEP_DEG = 1;

/**
 * Campaigns shorter than or equal to this span default to solar shading on
 * when `pack.solarTerminator` is not explicitly declared. Hour-scale and
 * multi-day campaigns (such as 1941 Pearl Harbor at 15.3 days) benefit from
 * live day/night geometry; multi-month day-scale campaigns stay off by default.
 */
export const SOLAR_AUTO_MAX_SPAN_MS = 21 * MS_PER_DAY;

/** URL `layers=` token name for toggling the solar terminator. */
export const SOLAR_LAYER = 'solar';

/** Normalize an angle in degrees to [0, 360). */
function norm360(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/** Normalize an angle in degrees to [-180, 180). */
function norm180(deg: number): number {
  return ((((deg + 180) % 360) + 360) % 360) - 180;
}

export interface SubsolarPoint {
  /** Subsolar longitude in degrees, [-180, 180). */
  lng: number;
  /** Solar declination (subsolar latitude) in degrees, roughly [-23.44, +23.44]. */
  lat: number;
  /** Greenwich Hour Angle of the Sun in degrees, [0, 360). */
  gha: number;
}

/**
 * Subsolar point (where the Sun is directly at the zenith) at UTC epoch `nowMs`.
 *
 * Uses USNO / Astronomical Almanac low-precision solar coordinates:
 * mean longitude, mean anomaly, equation of center, ecliptic obliquity, right
 * ascension and Greenwich Mean Sidereal Time. Accurate to ~0.01° across
 * 1800–2200, covering all historical campaign eras.
 */
export function subsolarPoint(nowMs: number): SubsolarPoint {
  const d = (nowMs - J2000_MS) / MS_PER_DAY;
  const meanLng = norm360(280.46 + 0.9856474 * d);
  const meanAnomaly = norm360(357.528 + 0.9856003 * d);
  const gRad = meanAnomaly * DEG;
  const eclipticLng = norm360(meanLng + 1.915 * Math.sin(gRad) + 0.02 * Math.sin(2 * gRad));
  const lambdaRad = eclipticLng * DEG;
  const obliquityRad = (23.439 - 0.0000004 * d) * DEG;

  const sinDec = Math.sin(obliquityRad) * Math.sin(lambdaRad);
  const lat = Math.asin(Math.max(-1, Math.min(1, sinDec))) * RAD;
  const ra = norm360(
    Math.atan2(Math.cos(obliquityRad) * Math.sin(lambdaRad), Math.cos(lambdaRad)) * RAD,
  );
  const gmst = norm360(280.46061837 + 360.98564736629 * d);
  const gha = norm360(gmst - ra);
  const lng = norm180(-gha);
  return { lng, lat, gha };
}

/**
 * Solar elevation angle (degrees above the geometric horizon) at `[lng, lat]`
 * for a given subsolar point. Positive = daylight, negative = night, 0 = on
 * the terminator.
 */
export function solarElevationDeg(subsolar: SubsolarPoint, lng: number, lat: number): number {
  const phi = lat * DEG;
  const delta = subsolar.lat * DEG;
  const hourAngle = (lng - subsolar.lng) * DEG;
  const sinAlt =
    Math.sin(phi) * Math.sin(delta) + Math.cos(phi) * Math.cos(delta) * Math.cos(hourAngle);
  return Math.asin(Math.max(-1, Math.min(1, sinAlt))) * RAD;
}

/**
 * Latitude of the geometric terminator (solar elevation = 0°) at longitude
 * `lng`, clamped to [-POLE_LAT, +POLE_LAT]. Near exact equinoxes the small
 * declination guard produces clean vertical dawn/dusk meridians.
 */
export function terminatorLatitude(subsolar: SubsolarPoint, lng: number): number {
  const safeDec =
    Math.abs(subsolar.lat) < MIN_ABS_DEC_DEG
      ? subsolar.lat >= 0
        ? MIN_ABS_DEC_DEG
        : -MIN_ABS_DEC_DEG
      : subsolar.lat;
  const lat = Math.atan(-Math.cos((lng - subsolar.lng) * DEG) / Math.tan(safeDec * DEG)) * RAD;
  return Math.max(-POLE_LAT, Math.min(POLE_LAT, lat));
}

/**
 * Whether the solar terminator starts enabled for a pack. An explicit boolean
 * on `pack.solarTerminator` always wins; otherwise short / hour-scale campaigns
 * (<= 21 days) default on and multi-month campaigns default off.
 */
export function defaultSolarTerminator(
  packSetting: boolean | undefined,
  campaignSpanMs: number | undefined,
): boolean {
  if (packSetting !== undefined) return packSetting;
  return campaignSpanMs !== undefined && campaignSpanMs <= SOLAR_AUTO_MAX_SPAN_MS;
}

/**
 * Ordered longitudes across [-180, +180] with extra samples around the two
 * equatorial terminator crossings (`subLng ± 90°`) when near an equinox so the
 * curve stays sharp even as declination passes through 0°.
 */
function sampleLongitudes(subsolar: SubsolarPoint): number[] {
  const lngs: number[] = [];
  for (let lng = -180; lng <= 180; lng += STEP_DEG) lngs.push(lng);
  if (Math.abs(subsolar.lat) < 2) {
    for (const offset of [-90, 90]) {
      const cross = norm180(subsolar.lng + offset);
      for (const delta of [-0.25, 0, 0.25]) {
        const x = cross + delta;
        if (x > -180 && x < 180) lngs.push(x);
      }
    }
    lngs.sort((a, b) => a - b);
  }
  const deduped: number[] = [];
  for (const x of lngs) {
    if (deduped.length === 0 || x - deduped[deduped.length - 1]! > 1e-6) deduped.push(x);
  }
  return deduped;
}

export interface TerminatorGeometry {
  subsolar: SubsolarPoint;
  /** Smooth terminator curve from -180° to +180° with matching antimeridian latitudes. */
  twilightLine: LngLat[];
  /** Closed CCW exterior ring for the night hemisphere polygon. */
  nightRing: LngLat[];
  /** Which pole lies in continuous night (`'north'` in northern winter, `'south'` in summer). */
  darkPole: 'north' | 'south';
}

/**
 * Compute the night-hemisphere polygon ring and twilight terminator line for
 * UTC epoch `nowMs`.
 *
 * Every coordinate stays strictly within `lng ∈ [-180, 180]` and
 * `lat ∈ [-89.9, 89.9]`. The -180° and +180° vertices share an identical
 * latitude so world copies meet with zero seam across the antimeridian, and
 * the polar edge is subdivided every 60° so 3D globe rendering holds the pole
 * cleanly without chord-shortening.
 */
export function terminatorGeometry(nowMs: number): TerminatorGeometry {
  const subsolar = subsolarPoint(nowMs);
  const lngs = sampleLongitudes(subsolar);
  // Compute the antimeridian latitude once so -180° and +180° match bit-for-bit.
  const latAt180 = terminatorLatitude(subsolar, 180);
  const twilightLine: LngLat[] = lngs.map((lng) => [
    lng,
    lng === -180 || lng === 180 ? latAt180 : terminatorLatitude(subsolar, lng),
  ]);

  // Northern winter (declination < 0): North Pole is in polar night, night lies
  // NORTH of the terminator curve. Walking west → east along the terminator,
  // then north to +POLE_LAT, then east → west along the pole is CCW.
  // Northern summer (declination >= 0): South Pole is in polar night, night lies
  // SOUTH of the terminator curve. Walking east → west along the terminator,
  // then south to -POLE_LAT, then west → east along the pole is CCW.
  const nightNorth = subsolar.lat < 0;
  const poleLat = nightNorth ? POLE_LAT : -POLE_LAT;
  const nightRing: LngLat[] = nightNorth
    ? [
        ...twilightLine,
        [180, poleLat],
        [120, poleLat],
        [60, poleLat],
        [0, poleLat],
        [-60, poleLat],
        [-120, poleLat],
        [-180, poleLat],
        twilightLine[0]!,
      ]
    : [
        ...[...twilightLine].reverse(),
        [-180, poleLat],
        [-120, poleLat],
        [-60, poleLat],
        [0, poleLat],
        [60, poleLat],
        [120, poleLat],
        [180, poleLat],
        twilightLine[twilightLine.length - 1]!,
      ];

  return {
    subsolar,
    twilightLine,
    nightRing,
    darkPole: nightNorth ? 'north' : 'south',
  };
}

interface SolarPalette {
  nightFill: RGBA;
  twilightBand: RGBA;
  twilightEdge: RGBA;
}

const SOLAR_PALETTE: Record<MapTheme, SolarPalette> = {
  light: {
    // Low-opacity cool indigo-slate over parchment so coastlines stay legible
    // and formation tokens/labels above it keep full contrast.
    nightFill: [20, 30, 56, 56],
    twilightBand: [36, 52, 88, 50],
    twilightEdge: [72, 92, 134, 128],
  },
  dark: {
    // Quiet deep indigo over dark slate + subtle moonlit twilight thread.
    nightFill: [5, 9, 20, 102],
    twilightBand: [38, 62, 110, 66],
    twilightEdge: [152, 174, 214, 115],
  },
};

/**
 * Build the `solar-night` fill layer and `solar-twilight` band + edge layer
 * for `nowMs` in `theme`. Mounted beneath all pack places, routes, tokens and
 * labels via `PACK_LAYERS` ordering.
 */
export function buildTerminatorLayers(nowMs: number, theme: MapTheme): PackLayer[] {
  const geom = terminatorGeometry(nowMs);
  const palette = SOLAR_PALETTE[theme];
  const meta = { id: 'solar-terminator', subsolar: [geom.subsolar.lng, geom.subsolar.lat] };

  const nightLayer: PackLayer = {
    id: 'solar-night',
    // Carries metadata without `path`/`position` so `mapProbe`'s theatre
    // route-span check does not mistake a global 360° terminator for an
    // unwrapped army route.
    data: [meta],
    images: [],
    features: [
      {
        type: 'Feature',
        properties: {
          layer: 'solar-night',
          id: 'solar-night',
          fill: css(palette.nightFill),
        },
        geometry: {
          type: 'Polygon',
          coordinates: [geom.nightRing],
        },
      },
    ],
  };

  const twilightLayer: PackLayer = {
    id: 'solar-twilight',
    data: [meta],
    images: [],
    features: [
      {
        type: 'Feature',
        properties: {
          layer: 'solar-twilight',
          id: 'solar-twilight-band',
          color: css(palette.twilightBand),
          width: 22,
          blur: 14,
        },
        geometry: {
          type: 'LineString',
          coordinates: geom.twilightLine,
        },
      },
      {
        type: 'Feature',
        properties: {
          layer: 'solar-twilight',
          id: 'solar-twilight-edge',
          color: css(palette.twilightEdge),
          width: 1.4,
          blur: 0.8,
        },
        geometry: {
          type: 'LineString',
          coordinates: geom.twilightLine,
        },
      },
    ],
  };

  return [nightLayer, twilightLayer];
}
