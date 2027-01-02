/**
 * Geolocated archival photo sightline pins (`sand-4ft.8`).
 *
 * Connects curated historical photographs directly to the ground where the
 * photographer stood. Renders compact brass-rimmed camera markers — plus a
 * translucent directional field-of-view wedge whenever `cameraBearing` is
 * present — gated at battle zoom (`z >= 10`) in `pack-layers.ts`.
 *
 * Viewpoints marked `cameraBasis: 'estimated'` (inferred from visible
 * landmarks rather than recorded in an archive survey) wear Sandtable's
 * approximate dashed halo (`approxHalo`) and a softer sightline wash so they
 * are visually distinct from archive-verified viewpoints.
 *
 * Pure data + procedural canvas icon: zero external assets or network requests.
 */
import type { MediaIndexEntry } from '../../packs/media-index.js';
import { unwrapLngs } from '../geo.js';
import { approxHalo, haloScale } from './approx-halo.js';
import { tokenColor, type RGBA } from './colors.js';
import {
  areas,
  circles,
  css,
  icons,
  MEDIA_PIN_MIN_ZOOM,
  type MapImage,
  type PackLayer,
} from './pack-layers.js';

export { MEDIA_PIN_MIN_ZOOM };

type LngLat = [number, number];

/** Earth radius matching `haversineKm` and `geodesicCircle`. */
const EARTH_KM = 6371;
/** Horizontal field of view for a period press/bellows camera lens, in degrees. */
export const MEDIA_FOV_DEG = 52;
/** Ground reach of the directional FOV wedge at battle zoom, in kilometres. */
export const MEDIA_SIGHTLINE_KM = 1.5;
const WEDGE_STEPS = 16;
const PIN_RADIUS_PX = 10;
const ICON_BOX = 48;
const ICON_PIXEL_RATIO = 2;
const ICON_SCALE = 0.65;
const VERIFIED_SIGHTLINE_ALPHA = 82;
const ESTIMATED_SIGHTLINE_ALPHA = 48;
const APPROX_HALO_GAP = 3;

export interface MediaPinDatum {
  id: string;
  position: LngLat;
  /** Compass direction the camera faced (0–360° clockwise from true north), when present. */
  bearing?: number | undefined;
  /** True unless `cameraBasis === 'verified'` — distinguishes landmark estimates from archive-verified positions. */
  estimated: boolean;
  caption: string;
  entry: MediaIndexEntry;
}

/** Extract every media entry carrying a geolocated camera position. */
export function mediaPins(entries: readonly MediaIndexEntry[]): MediaPinDatum[] {
  const out: MediaPinDatum[] = [];
  for (const entry of entries) {
    const loc = entry.cameraLocation;
    if (!loc || loc.length !== 2) continue;
    out.push({
      id: entry.id,
      position: [loc[0], loc[1]],
      ...(entry.cameraBearing !== undefined ? { bearing: entry.cameraBearing } : {}),
      estimated: entry.cameraBasis !== 'verified',
      caption: entry.caption,
      entry,
    });
  }
  return out;
}

/**
 * Geodesic field-of-view sector starting at `origin`, sweeping `fovDeg` wide
 * centered on `bearingDeg` out to `radiusKm`, unwrapped across ±180° and closed
 * back at `origin`.
 */
export function sightlineWedge(
  origin: LngLat,
  bearingDeg: number,
  radiusKm = MEDIA_SIGHTLINE_KM,
  fovDeg = MEDIA_FOV_DEG,
  steps = WEDGE_STEPS,
): LngLat[] {
  const rad = Math.PI / 180;
  const lng0 = origin[0] * rad;
  const lat0 = origin[1] * rad;
  const arc = radiusKm / EARTH_KM;
  const half = fovDeg / 2;
  const pts: LngLat[] = [origin];
  for (let i = 0; i <= steps; i += 1) {
    const az = (bearingDeg - half + (fovDeg * i) / steps) * rad;
    const lat = Math.asin(
      Math.sin(lat0) * Math.cos(arc) + Math.cos(lat0) * Math.sin(arc) * Math.cos(az),
    );
    const lng =
      lng0 +
      Math.atan2(
        Math.sin(az) * Math.sin(arc) * Math.cos(lat0),
        Math.cos(arc) - Math.sin(lat0) * Math.sin(lat),
      );
    pts.push([lng / rad, lat / rad]);
  }
  pts.push(origin);
  const lngs = unwrapLngs(pts.map((p) => p[0]));
  return pts.map((p, i) => [lngs[i]!, p[1]]);
}

/** Compact vintage field-camera silhouette drawn once per theme colour pair. */
export function cameraPinIcon(bodyColor: RGBA, lensCutout: RGBA): MapImage {
  const fill = css(bodyColor);
  const cutout = css(lensCutout);
  return {
    id: `media-camera ${fill} ${cutout}`,
    pixelRatio: ICON_PIXEL_RATIO,
    pixels: () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = ICON_BOX;
      const ctx = canvas.getContext('2d');
      if (!ctx) return undefined;

      // Camera body (rounded rectangle)
      ctx.fillStyle = fill;
      ctx.beginPath();
      const x = 8;
      const y = 16;
      const w = 32;
      const h = 22;
      const r = 4;
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r);
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
      ctx.fill();

      // Top viewfinder housing
      ctx.beginPath();
      ctx.moveTo(16, 16);
      ctx.lineTo(19, 10);
      ctx.lineTo(29, 10);
      ctx.lineTo(32, 16);
      ctx.closePath();
      ctx.fill();

      // Lens aperture ring
      ctx.beginPath();
      ctx.arc(24, 27, 6.5, 0, Math.PI * 2);
      ctx.fillStyle = cutout;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(24, 27, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();

      return ctx.getImageData(0, 0, ICON_BOX, ICON_BOX);
    },
  };
}

export interface MediaPinLayerOptions {
  entries: readonly MediaIndexEntry[];
  onSelect?: ((mediaId: string) => void) | undefined;
}

/** Build the sightline wedge, approximate halo, clickable camera pin badge, and camera icon layers. */
export function buildMediaPinLayers({ entries, onSelect }: MediaPinLayerOptions): PackLayer[] {
  const pins = mediaPins(entries);
  if (pins.length === 0) return [];

  const brass = tokenColor('--brass');
  const verifiedWash = tokenColor('--brass', VERIFIED_SIGHTLINE_ALPHA);
  const estimatedWash = tokenColor('--brass', ESTIMATED_SIGHTLINE_ALPHA);
  const panel = tokenColor('--panel');
  const ink = tokenColor('--ink');
  const icon = cameraPinIcon(ink, panel);

  const wedges = pins
    .filter((p): p is MediaPinDatum & { bearing: number } => p.bearing !== undefined)
    .map((p) => ({
      id: `${p.id}#fov`,
      ring: sightlineWedge(p.position, p.bearing),
      estimated: p.estimated,
    }));
  const estimatedPins = pins.filter((p) => p.estimated);

  return [
    ...(wedges.length > 0
      ? [areas('media-sightlines', wedges, (d) => (d.estimated ? estimatedWash : verifiedWash))]
      : []),
    ...(estimatedPins.length > 0
      ? [
          icons('media-pin-approx', estimatedPins, () => ({
            image: approxHalo(brass),
            scale: haloScale(PIN_RADIUS_PX, APPROX_HALO_GAP),
          })),
        ]
      : []),
    circles(
      'media-pins',
      pins,
      () => ({ radius: PIN_RADIUS_PX, fill: panel, stroke: brass, strokeWidth: 2 }),
      onSelect ? (d) => onSelect(d.id) : undefined,
    ),
    icons('media-pin-icons', pins, () => ({ image: icon, scale: ICON_SCALE })),
  ];
}
