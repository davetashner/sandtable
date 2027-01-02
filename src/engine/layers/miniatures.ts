/**
 * Procedural 3D matte-brass war-room miniatures (`sand-4ft.8`).
 *
 * Pure MapLibre `fill-extrusion` GeoJSON — zero external glTFs, zero network
 * fetches, tiny bundle footprint — rendered only at close battle zoom
 * (`z >= 12`, enforced by `MINIATURE_MIN_ZOOM` on `miniature-extrusions` in
 * `pack-layers.ts`).
 *
 * Two flagship architectural landmarks:
 *   1. Pearl Harbor (`1941-pearl-harbor`): the moored hulls along Battleship
 *      Row off the south-east shore of Ford Island on the morning of 7 December
 *      1941 — multi-tier tapered hulls, superstructures, and twin-mast crowns.
 *   2. Liège (`1914-schlieffen-marne`): the twelve polygonal Brialmont forts
 *      ringing the Meuse crossings — large pentagonal and small triangular
 *      bastions facing outward from Liège, crowned by armoured massifs and
 *      steel gun cupolas.
 */
import type { MapTheme } from '../map/style.js';
import { tokenColor, type RGBA } from './colors.js';
import { extrusions, MINIATURE_MIN_ZOOM, type PackLayer } from './pack-layers.js';

export { MINIATURE_MIN_ZOOM };

type LngLat = [number, number];

const METERS_PER_DEG_LAT = 111_320;
const DEG_TO_RAD = Math.PI / 180;

export type MiniatureSite = 'battleship-row' | 'liege-forts';
export type MiniatureTier = 'base' | 'mid' | 'crown';

export interface MiniaturePiece {
  id: string;
  site: MiniatureSite;
  label: string;
  tier: MiniatureTier;
  /** Base elevation above ground, in metres. */
  base: number;
  /** Top elevation above ground, in metres. */
  height: number;
  /** Closed WGS 84 footprint polygon. */
  ring: LngLat[];
}

/** Move `distM` metres from `origin` along compass `bearingDeg` (clockwise from north). */
function offsetMeters(origin: LngLat, bearingDeg: number, distM: number): LngLat {
  const rad = bearingDeg * DEG_TO_RAD;
  const northM = Math.cos(rad) * distM;
  const eastM = Math.sin(rad) * distM;
  const lat = origin[1] + northM / METERS_PER_DEG_LAT;
  const lng = origin[0] + eastM / (METERS_PER_DEG_LAT * Math.cos(origin[1] * DEG_TO_RAD));
  return [lng, lat];
}

/**
 * Project local `(alongM, acrossM)` coordinates in metres into a closed WGS 84
 * ring centered at `center` and rotated to `headingDeg` (clockwise from north:
 * `+alongM` points along `headingDeg`, `+acrossM` points 90° clockwise).
 */
function localPolygon(
  center: LngLat,
  headingDeg: number,
  pointsM: readonly [number, number][],
): LngLat[] {
  const rad = headingDeg * DEG_TO_RAD;
  const sinH = Math.sin(rad);
  const cosH = Math.cos(rad);
  const cosLat = Math.cos(center[1] * DEG_TO_RAD);
  const ring = pointsM.map(([along, across]): LngLat => {
    const eastM = along * sinH + across * cosH;
    const northM = along * cosH - across * sinH;
    return [
      center[0] + eastM / (METERS_PER_DEG_LAT * cosLat),
      center[1] + northM / METERS_PER_DEG_LAT,
    ];
  });
  return [...ring, ring[0]!];
}

/** Regular `sides`-gon in local metres, centered at `(cx, cy)`. */
function localDisc(radiusM: number, sides = 8, cx = 0, cy = 0): [number, number][] {
  return Array.from({ length: sides }, (_, i): [number, number] => {
    const a = (i / sides) * Math.PI * 2;
    return [cx + Math.cos(a) * radiusM, cy + Math.sin(a) * radiusM];
  });
}

// -------------------------------------------------- Pearl Harbor Battleship Row

export type BattleshipRowBerthId = 'F-8' | 'F-7' | 'F-6' | 'F-5' | 'F-3';

export interface BattleshipRowBerth {
  id: BattleshipRowBerthId;
  /** Surveyed midpoint between the berth's concrete mooring quay pair (WGS 84). */
  quayCenter: LngLat;
  /** Mooring axis along the quay pair (NE → SW, bows facing SW), in degrees true. */
  headingDeg: number;
  /** Primary geographic source for this berth's coordinates and alignment. */
  source: string;
}

/**
 * Surveyed concrete mooring quays along Ford Island's south-east shore
 * (Battleship Row, 7 December 1941).
 *
 * Primary sources:
 * - Historic American Engineering Record, HAER No. HI-53 ("U.S. Naval Base,
 *   Pearl Harbor, Fleet Moorings", Library of Congress HI-645, pp. 6–7, 13):
 *   documents the surviving concrete quay pairs F-2, F-3, F-6, F-7 and F-8
 *   (~250 ft / ~76 m pair spacing) and the 1944 Facility S-378 pier built
 *   directly over the original F-5 mooring pair.
 * - NOAA Electronic Nautical Chart berth designations and surveyed concrete
 *   quay footprints via OpenStreetMap: F-8 (rel 17436330, ways 345950988 /
 *   345950990), F-7 (rel 17436329, ways 345950989 / 345950991), F-6
 *   (rel 17436328, ways 345954549 / 345954555), F-5 / S-378 pier remnants
 *   (ways 1268176809 / 1268176808, agreeing within 4 m with linear ~215 m
 *   berth extrapolation along F-8 → F-7 → F-6), and F-3 (rel 17436326,
 *   ways 345954551 / 345954556, curving to 210° with Ford Island's SE shore).
 * - USGS Scientific Investigations Report 2013-5096 (Carkin & Kayen, 2013,
 *   "Settlement of the USS Arizona, Pearl Harbor, Hawaii", Fig. 2 p. 3 &
 *   Table 6 p. 21): differential GPS survey of the sunken USS Arizona at F-7
 *   (bow UTM 4N 608776.072 E, 2362830.289 N; stern 608922.812 E, 2362935.677 N),
 *   yielding hull midpoint [-157.95013, 21.36478] (~36 m outboard SE of the F-7
 *   quay centerline) and true bow heading 234.5° (~3° clockwise of the 231.3°
 *   pre-attack F-7 concrete quay line).
 */
export const BATTLESHIP_ROW_BERTHS: Readonly<Record<BattleshipRowBerthId, BattleshipRowBerth>> = {
  'F-8': {
    id: 'F-8',
    quayCenter: [-157.94879, 21.36621],
    headingDeg: 231.7,
    source: 'NOAA ENC / HAER HI-53 (OSM rel 17436330, quays F-8N & F-8S)',
  },
  'F-7': {
    id: 'F-7',
    quayCenter: [-157.95038, 21.365],
    headingDeg: 231.3,
    source: 'NOAA ENC / HAER HI-53 (OSM rel 17436329, F-7N & F-7S) & USGS SIR 2013-5096 Table 6',
  },
  'F-6': {
    id: 'F-6',
    quayCenter: [-157.952, 21.36379],
    headingDeg: 230.9,
    source: 'NOAA ENC / HAER HI-53 (OSM rel 17436328, quays F-6N & F-6S)',
  },
  'F-5': {
    id: 'F-5',
    quayCenter: [-157.9536, 21.36254],
    headingDeg: 231,
    source: 'HAER HI-53 pp. 7, 13 (1944 S-378 pier over F-5, OSM ways 1268176808/1268176809)',
  },
  'F-3': {
    id: 'F-3',
    quayCenter: [-157.95816, 21.35968],
    headingDeg: 209.7,
    source: 'NOAA ENC / HAER HI-53 (OSM rel 17436326, quays F-3N & F-3S)',
  },
};

/**
 * Centerline standoff from concrete quay pair midpoint to inboard battleship
 * centerline (SE into East Loch), calibrated to USGS SIR 2013-5096 Table 6
 * (~35.8 m from F-7 quay midpoint to USS Arizona's surveyed hull midpoint).
 */
const INBOARD_STANDOFF_M = 34;

/** Clear fender/camel spacing between paired inboard and outboard hulls, in metres. */
const DOUBLE_MOOR_GAP_M = 6;

interface MooredHull {
  id: string;
  label: string;
  berth: BattleshipRowBerthId;
  position: 'inboard' | 'outboard';
  center: LngLat;
  headingDeg: number;
  lengthM: number;
  beamM: number;
  kind: 'battleship' | 'auxiliary';
}

function moorHull(spec: {
  id: string;
  label: string;
  berth: BattleshipRowBerthId;
  position: 'inboard' | 'outboard';
  lengthM: number;
  beamM: number;
  kind: 'battleship' | 'auxiliary';
  inboardBeamM?: number;
}): MooredHull {
  const berth = BATTLESHIP_ROW_BERTHS[spec.berth];
  // Starboard-to-quay mooring (bows SW along `headingDeg`): outboard SE normal is `headingDeg - 90`.
  const outboardBearing = (berth.headingDeg - 90 + 360) % 360;
  const distM =
    spec.position === 'inboard'
      ? INBOARD_STANDOFF_M
      : INBOARD_STANDOFF_M +
        (spec.inboardBeamM ?? spec.beamM) / 2 +
        spec.beamM / 2 +
        DOUBLE_MOOR_GAP_M;
  return {
    id: spec.id,
    label: spec.label,
    berth: spec.berth,
    position: spec.position,
    center: offsetMeters(berth.quayCenter, outboardBearing, distM),
    headingDeg: berth.headingDeg,
    lengthM: spec.lengthM,
    beamM: spec.beamM,
    kind: spec.kind,
  };
}

/**
 * The moored battle line along Ford Island's south-east quays on the morning
 * of 7 December 1941. Berth assignments and inboard/outboard pairings follow
 * the Naval History and Heritage Command (NHHC) Pearl Harbor Battleship Row
 * order of battle; hull centers and axes are derived from `BATTLESHIP_ROW_BERTHS`.
 */
export const BATTLESHIP_ROW_HULLS: readonly MooredHull[] = [
  moorHull({
    id: 'uss-nevada',
    label: 'USS Nevada (BB-36)',
    berth: 'F-8',
    position: 'inboard',
    lengthM: 178,
    beamM: 29,
    kind: 'battleship',
  }),
  moorHull({
    id: 'uss-arizona',
    label: 'USS Arizona (BB-39)',
    berth: 'F-7',
    position: 'inboard',
    lengthM: 185,
    beamM: 30,
    kind: 'battleship',
  }),
  moorHull({
    id: 'uss-vestal',
    label: 'USS Vestal (AR-4)',
    berth: 'F-7',
    position: 'outboard',
    lengthM: 142,
    beamM: 18,
    inboardBeamM: 30,
    kind: 'auxiliary',
  }),
  moorHull({
    id: 'uss-tennessee',
    label: 'USS Tennessee (BB-43)',
    berth: 'F-6',
    position: 'inboard',
    lengthM: 190,
    beamM: 30,
    kind: 'battleship',
  }),
  moorHull({
    id: 'uss-west-virginia',
    label: 'USS West Virginia (BB-48)',
    berth: 'F-6',
    position: 'outboard',
    lengthM: 190,
    beamM: 30,
    inboardBeamM: 30,
    kind: 'battleship',
  }),
  moorHull({
    id: 'uss-maryland',
    label: 'USS Maryland (BB-46)',
    berth: 'F-5',
    position: 'inboard',
    lengthM: 190,
    beamM: 30,
    kind: 'battleship',
  }),
  moorHull({
    id: 'uss-oklahoma',
    label: 'USS Oklahoma (BB-37)',
    berth: 'F-5',
    position: 'outboard',
    lengthM: 178,
    beamM: 29,
    inboardBeamM: 30,
    kind: 'battleship',
  }),
  moorHull({
    id: 'uss-california',
    label: 'USS California (BB-44)',
    berth: 'F-3',
    position: 'inboard',
    lengthM: 190,
    beamM: 30,
    kind: 'battleship',
  }),
];

function buildHullMiniatures(ship: MooredHull): MiniaturePiece[] {
  const L = ship.lengthM;
  const B = ship.beamM;
  const hullPts: [number, number][] = [
    [0.5 * L, 0],
    [0.34 * L, 0.42 * B],
    [0.16 * L, 0.5 * B],
    [-0.32 * L, 0.48 * B],
    [-0.46 * L, 0.34 * B],
    [-0.5 * L, 0.16 * B],
    [-0.5 * L, -0.16 * B],
    [-0.46 * L, -0.34 * B],
    [-0.32 * L, -0.48 * B],
    [0.16 * L, -0.5 * B],
    [0.34 * L, -0.42 * B],
  ];
  const superPts: [number, number][] = [
    [0.24 * L, 0.24 * B],
    [0.16 * L, 0.32 * B],
    [-0.22 * L, 0.32 * B],
    [-0.28 * L, 0.2 * B],
    [-0.28 * L, -0.2 * B],
    [-0.22 * L, -0.32 * B],
    [0.16 * L, -0.32 * B],
    [0.24 * L, -0.24 * B],
  ];

  const hullHeight = ship.kind === 'battleship' ? 16 : 12;
  const superHeight = ship.kind === 'battleship' ? 30 : 22;

  const pieces: MiniaturePiece[] = [
    {
      id: `${ship.id}#hull`,
      site: 'battleship-row',
      label: ship.label,
      tier: 'base',
      base: 0,
      height: hullHeight,
      ring: localPolygon(ship.center, ship.headingDeg, hullPts),
    },
    {
      id: `${ship.id}#super`,
      site: 'battleship-row',
      label: ship.label,
      tier: 'mid',
      base: hullHeight,
      height: superHeight,
      ring: localPolygon(ship.center, ship.headingDeg, superPts),
    },
  ];

  if (ship.kind === 'battleship') {
    const fwdTower: [number, number][] = [
      [0.18 * L, 0.17 * B],
      [0.06 * L, 0.17 * B],
      [0.06 * L, -0.17 * B],
      [0.18 * L, -0.17 * B],
    ];
    const aftMast: [number, number][] = [
      [-0.06 * L, 0.14 * B],
      [-0.16 * L, 0.14 * B],
      [-0.16 * L, -0.14 * B],
      [-0.06 * L, -0.14 * B],
    ];
    pieces.push(
      {
        id: `${ship.id}#bridge`,
        site: 'battleship-row',
        label: ship.label,
        tier: 'crown',
        base: superHeight,
        height: 46,
        ring: localPolygon(ship.center, ship.headingDeg, fwdTower),
      },
      {
        id: `${ship.id}#mast`,
        site: 'battleship-row',
        label: ship.label,
        tier: 'crown',
        base: superHeight,
        height: 42,
        ring: localPolygon(ship.center, ship.headingDeg, aftMast),
      },
    );
  }

  return pieces;
}

// -------------------------------------------------- Liège Brialmont Fort Ring

interface LiegeFort {
  id: string;
  label: string;
  center: LngLat;
  size: 'large' | 'small';
}

/** Liège city centre (`content/shared/places/liege.json`), used to orient every fort outward. */
const LIEGE_CENTER: LngLat = [5.573, 50.633];

/**
 * The twelve Brialmont forts of the Fortified Position of Liège, positioned on
 * the exact coordinates used by `1914:liege` in `battles.json` and classified
 * by Brialmont's large (trapezoidal/pentagonal) vs. small (triangular) plan.
 */
export const LIEGE_FORTS: readonly LiegeFort[] = [
  { id: 'fort-barchon', label: 'Fort de Barchon', center: [5.684, 50.684], size: 'large' },
  { id: 'fort-evegnee', label: "Fort d'Évegnée", center: [5.702, 50.655], size: 'small' },
  { id: 'fort-fleron', label: 'Fort de Fléron', center: [5.687, 50.62], size: 'large' },
  {
    id: 'fort-chaudfontaine',
    label: 'Fort de Chaudfontaine',
    center: [5.639, 50.582],
    size: 'small',
  },
  { id: 'fort-embourg', label: "Fort d'Embourg", center: [5.606, 50.56], size: 'small' },
  { id: 'fort-boncelles', label: 'Fort de Boncelles', center: [5.548, 50.563], size: 'large' },
  { id: 'fort-flemalle', label: 'Fort de Flémalle', center: [5.464, 50.603], size: 'large' },
  { id: 'fort-hollogne', label: 'Fort de Hollogne', center: [5.492, 50.639], size: 'small' },
  { id: 'fort-loncin', label: 'Fort de Loncin', center: [5.5, 50.672], size: 'large' },
  { id: 'fort-lantin', label: 'Fort de Lantin', center: [5.532, 50.7], size: 'small' },
  { id: 'fort-liers', label: 'Fort de Liers', center: [5.567, 50.713], size: 'small' },
  { id: 'fort-pontisse', label: 'Fort de Pontisse', center: [5.618, 50.7], size: 'large' },
];

/** Compass azimuth in degrees from `from` to `to` (clockwise from north). */
function outwardHeading(from: LngLat, to: LngLat): number {
  const cosLat = Math.cos(from[1] * DEG_TO_RAD);
  const dx = (to[0] - from[0]) * cosLat;
  const dy = to[1] - from[1];
  return (Math.atan2(dx, dy) / DEG_TO_RAD + 360) % 360;
}

function fortPolygon(radiusM: number, size: 'large' | 'small'): [number, number][] {
  if (size === 'large') {
    // Classic Brialmont blunted pentagonal/trapezoidal bastion facing outward
    return [
      [1.0 * radiusM, 0],
      [0.32 * radiusM, 0.92 * radiusM],
      [-0.78 * radiusM, 0.68 * radiusM],
      [-0.78 * radiusM, -0.68 * radiusM],
      [0.32 * radiusM, -0.92 * radiusM],
    ];
  }
  // Classic Brialmont chamfered triangular bastion facing outward
  return [
    [1.0 * radiusM, 0],
    [-0.72 * radiusM, 0.88 * radiusM],
    [-0.86 * radiusM, 0.42 * radiusM],
    [-0.86 * radiusM, -0.42 * radiusM],
    [-0.72 * radiusM, -0.88 * radiusM],
  ];
}

function buildFortMiniatures(fort: LiegeFort): MiniaturePiece[] {
  const heading = outwardHeading(LIEGE_CENTER, fort.center);
  const outerR = fort.size === 'large' ? 240 : 185;
  const coreR = outerR * 0.56;
  const cupolaR = outerR * 0.22;

  return [
    {
      id: `${fort.id}#glacis`,
      site: 'liege-forts',
      label: fort.label,
      tier: 'base',
      base: 0,
      height: 22,
      ring: localPolygon(fort.center, heading, fortPolygon(outerR, fort.size)),
    },
    {
      id: `${fort.id}#massif`,
      site: 'liege-forts',
      label: fort.label,
      tier: 'mid',
      base: 22,
      height: 44,
      ring: localPolygon(fort.center, heading, fortPolygon(coreR, fort.size)),
    },
    {
      id: `${fort.id}#cupola`,
      site: 'liege-forts',
      label: fort.label,
      tier: 'crown',
      base: 44,
      height: 62,
      ring: localPolygon(fort.center, heading, localDisc(cupolaR, 8)),
    },
  ];
}

// -------------------------------------------------- Public API & Brass Palette

const PEARL_HARBOR_PIECES: readonly MiniaturePiece[] =
  BATTLESHIP_ROW_HULLS.flatMap(buildHullMiniatures);
const LIEGE_PIECES: readonly MiniaturePiece[] = LIEGE_FORTS.flatMap(buildFortMiniatures);

/** Select flagship miniature geometries belonging to the active pack or focus. */
export function miniaturesFor(o: {
  packId?: string | undefined;
  focusId?: string | undefined;
}): readonly MiniaturePiece[] {
  if (o.packId === '1941-pearl-harbor' || o.focusId === '1941-pearl-harbor:oahu') {
    return PEARL_HARBOR_PIECES;
  }
  if (o.packId === '1914-schlieffen-marne' || o.focusId === '1914:liege') {
    return LIEGE_PIECES;
  }
  return [];
}

function mixRgba(a: RGBA, b: RGBA, t: number): RGBA {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
    Math.round(a[3] + (b[3] - a[3]) * t),
  ];
}

/**
 * Three-step matte-brass / slate palette derived from the active theme tokens,
 * giving subtle metallic depth across stacked `fill-extrusion` tiers.
 */
function brassPalette(theme: MapTheme): Record<MiniatureTier, RGBA> {
  const brass = tokenColor('--brass');
  const brassDim = tokenColor('--brass-dim');
  const ink = tokenColor('--ink');
  const panel = tokenColor('--panel');

  if (theme === 'dark') {
    return {
      base: mixRgba(brassDim, panel, 0.28),
      mid: mixRgba(brass, brassDim, 0.22),
      crown: mixRgba(brass, ink, 0.34),
    };
  }
  return {
    base: mixRgba(brass, ink, 0.3),
    mid: mixRgba(brass, brassDim, 0.25),
    crown: mixRgba(brassDim, brass, 0.32),
  };
}

export interface MiniatureLayerOptions {
  packId?: string | undefined;
  focusId?: string | undefined;
  theme: MapTheme;
}

/** Build the 3D matte-brass `fill-extrusion` layer for the active flagship era. */
export function buildMiniatureLayers(o: MiniatureLayerOptions): PackLayer[] {
  const pieces = miniaturesFor(o);
  if (pieces.length === 0) return [];
  const palette = brassPalette(o.theme);
  return [
    extrusions('miniature-extrusions', pieces, (p) => ({
      color: palette[p.tier],
      height: p.height,
      base: p.base,
    })),
  ];
}
