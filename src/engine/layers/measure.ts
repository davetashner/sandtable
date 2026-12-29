/**
 * The staff officer's dividers (sand-4ft.6): how far it is from here to there
 * along the ground, and how long that took in the war on the table.
 *
 * Pure. `ui/useDividers.ts` is the pointer and the keyboard, and
 * `ui/DividersCard.tsx` is what the reader is told.
 */
import { haversineKm, unwrapLngs } from '../geo.js';
import { tokenColor } from './colors.js';
import { circles, lines, type PackLayer } from './pack-layers.js';

export type LngLat = [number, number];

const KM_PER_MILE = 1.609344;
const KM_PER_NAUTICAL_MILE = 1.852;

const RAD = Math.PI / 180;
/** Points along an arc: under a pixel from the true curve at any zoom. */
const ARC_STEPS = 64;

/**
 * The shortest way over the globe, as a line the map can draw. Longitudes run
 * on past 180 rather than jumping, as the pack's paths do.
 */
export function greatCircle(a: LngLat, b: LngLat, steps = ARC_STEPS): LngLat[] {
  const vector = ([lng, lat]: LngLat) => {
    const c = Math.cos(lat * RAD);
    return [c * Math.cos(lng * RAD), c * Math.sin(lng * RAD), Math.sin(lat * RAD)] as const;
  };
  const u = vector(a);
  const v = vector(b);
  const angle = Math.atan2(
    Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]),
    u[0] * v[0] + u[1] * v[1] + u[2] * v[2],
  );
  const s = Math.sin(angle);
  // One point twice, or two exactly opposite, which every way round joins.
  const middle =
    s < 1e-9
      ? []
      : Array.from({ length: steps - 1 }, (_, i): LngLat => {
          const t = (i + 1) / steps;
          const p = Math.sin((1 - t) * angle) / s;
          const q = Math.sin(t * angle) / s;
          const [x, y, z] = [p * u[0] + q * v[0], p * u[1] + q * v[1], p * u[2] + q * v[2]];
          return [Math.atan2(y, x) / RAD, Math.atan2(z, Math.hypot(x, y)) / RAD];
        });
  const path = [a, ...middle, b];
  const lngs = unwrapLngs(path.map((p) => p[0]));
  return path.map((p, i) => [lngs[i]!, p[1]]);
}

const number = (n: number) =>
  n.toLocaleString('en-GB', { maximumFractionDigits: n < 9.95 ? 1 : 0 });

export interface Distance {
  km: number;
  /** "412 km" */
  metric: string;
  /** "256 mi" */
  statute: string;
  /** "222 nmi" */
  nautical: string;
}

export function measure(a: LngLat, b: LngLat): Distance {
  const km = haversineKm(a, b);
  return {
    km,
    metric: `${number(km)} km`,
    statute: `${number(km / KM_PER_MILE)} mi`,
    nautical: `${number(km / KM_PER_NAUTICAL_MILE)} nmi`,
  };
}

/** One way of covering the ground, by the day (halts included) or by the hour. */
export type Pace = { by: string; rate: string } & ({ kmPerDay: number } | { kmPerHour: number });

/** 1914 to 1922: armies that walked from the railhead. */
const LAND: readonly Pace[] = [
  { by: 'Infantry march', rate: '25 km a day', kmPerDay: 25 },
  { by: 'Troop train', rate: '400 km a day', kmPerDay: 400 },
];
/** The Pacific from 1941: a carrier force at speed, and its aircraft. */
const PACIFIC: readonly Pace[] = [
  { by: 'Carrier task force', rate: '24 knots', kmPerHour: 24 * KM_PER_NAUTICAL_MILE },
  { by: 'Zero or Kate sortie', rate: '280 km/h', kmPerHour: 280 },
];

/**
 * How things moved in a campaign of this year. The only packs after 1922 are
 * the Pacific's; a land war of the 1940s will want a row of its own here.
 */
export const pacesFor = (year: number): readonly Pace[] => (year < 1939 ? LAND : PACIFIC);

const count = (n: number, unit: string) => `${number(n)} ${unit}${n === 1 ? '' : 's'}`;

/**
 * How long the distance takes at that pace. A daily rate is a rule of thumb
 * and is answered in half days; an hourly one, in hours and minutes.
 */
export function travelTime(km: number, pace: Pace): string {
  if ('kmPerDay' in pace) {
    const days = km / pace.kmPerDay;
    const halves = Math.round(days * 2);
    if (halves < 2) return 'under a day';
    if (halves >= 20 || halves % 2 === 0) return count(Math.round(days), 'day');
    return `${Math.floor(halves / 2)}½ days`;
  }
  const minutes = Math.round((km / pace.kmPerHour) * 60);
  if (minutes < 60) return `${minutes} min`;
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  if (h < 48) return m ? `${h} h ${m} min` : `${h} h`;
  const hours = Math.round(minutes / 60);
  const rest = hours % 24;
  return `${count(Math.floor(hours / 24), 'day')}${rest ? ` ${rest} h` : ''}`;
}

/** The pins, and the arc between them once there are two. */
export function buildMeasureLayers(points: readonly LngLat[]): PackLayer[] {
  const [a, b] = points;
  if (!a) return [];
  const brass = tokenColor('--brass');
  const panel = tokenColor('--panel');
  const arc = b ? [{ id: 'measure/arc', path: greatCircle(a, b) }] : [];
  const pins = points.map((position, i) => ({ id: `measure/${i}`, position }));
  return [
    lines('measure-casing', arc, () => ({ color: panel, width: 6 })),
    lines('measure-arc', arc, () => ({ color: brass, width: 2.5 })),
    circles('measure-pins', pins, () => ({
      radius: 6,
      fill: brass,
      stroke: panel,
      strokeWidth: 2,
    })),
  ];
}
