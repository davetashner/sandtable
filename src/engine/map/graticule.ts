/**
 * Pure client-side latitude/longitude graticule and globe screen-projection
 * helpers (`sand-4ft.1`). Lives strictly under `src/engine/map/*` so it stays
 * inside the lazy `MapSurface` chunk and makes zero network requests.
 */
import type { LineLayerSpecification, Map as MapLibreMap } from 'maplibre-gl';
import type { MapProjection } from '../../packs/schema/index.js';
import type { MapTheme } from './style.js';

export const GRATICULE_SOURCE = 'graticule';
export const GRATICULE_LAYER_ID = 'graticule';

export interface GraticuleFeature {
  type: 'Feature';
  properties: {
    axis: 'meridian' | 'parallel';
    degree: number;
    major: boolean;
  };
  geometry: {
    type: 'LineString';
    coordinates: [number, number][];
  };
}

export interface GraticuleGeoJSON {
  type: 'FeatureCollection';
  features: GraticuleFeature[];
}

const MAX_LAT = 80;
const SAMPLE_STEP_DEG = 5;

let cachedDefaultGraticule: GraticuleGeoJSON | undefined;

/**
 * Generate a lightweight GeoJSON graticule of meridians and parallels.
 *
 * Lines are sampled every 5° so parallels curve smoothly on MapLibre 6's 3D
 * globe projection rather than cutting chords across the sphere. Meridians
 * stop at ±80° so poles never pinch into a dense spider web.
 */
export function graticuleGeoJSON(stepDeg = 10, majorStepDeg = 30): GraticuleGeoJSON {
  if (stepDeg === 10 && majorStepDeg === 30 && cachedDefaultGraticule) {
    return cachedDefaultGraticule;
  }
  const features: GraticuleFeature[] = [];

  // Meridians: -180° to +170° (omitting +180° which coincides with -180° on a globe).
  for (let lng = -180; lng < 180; lng += stepDeg) {
    const coordinates: [number, number][] = [];
    for (let lat = -MAX_LAT; lat <= MAX_LAT; lat += SAMPLE_STEP_DEG) {
      coordinates.push([lng, lat]);
    }
    features.push({
      type: 'Feature',
      properties: {
        axis: 'meridian',
        degree: lng,
        major: lng % majorStepDeg === 0,
      },
      geometry: { type: 'LineString', coordinates },
    });
  }

  // Parallels: -80° to +80°.
  for (let lat = -MAX_LAT; lat <= MAX_LAT; lat += stepDeg) {
    const coordinates: [number, number][] = [];
    for (let lng = -180; lng <= 180; lng += SAMPLE_STEP_DEG) {
      coordinates.push([lng, lat]);
    }
    features.push({
      type: 'Feature',
      properties: {
        axis: 'parallel',
        degree: lat,
        major: lat % majorStepDeg === 0,
      },
      geometry: { type: 'LineString', coordinates },
    });
  }

  const collection: GraticuleGeoJSON = { type: 'FeatureCollection', features };
  if (stepDeg === 10 && majorStepDeg === 30) cachedDefaultGraticule = collection;
  return collection;
}

/**
 * Subtle staff-map graticule layer: warm sepia-brass rulings in light mode,
 * muted brass hairlines in dark mode. Fades out smoothly before tactical battle
 * zoom (`z >= 9.5`) so local terrain stays uncluttered.
 */
export function graticuleLayer(theme: MapTheme): LineLayerSpecification {
  const dark = theme === 'dark';
  return {
    id: GRATICULE_LAYER_ID,
    type: 'line',
    source: GRATICULE_SOURCE,
    maxzoom: 9.5,
    layout: {
      'line-cap': 'butt',
      'line-join': 'round',
    },
    paint: {
      'line-color': dark ? '#8b7a52' : '#8b7c55',
      'line-width': [
        'interpolate',
        ['linear'],
        ['zoom'],
        1,
        ['case', ['==', ['get', 'major'], true], 0.85, 0.45],
        6,
        ['case', ['==', ['get', 'major'], true], 1.0, 0.55],
      ],
      'line-opacity': [
        'interpolate',
        ['linear'],
        ['zoom'],
        1,
        ['case', ['==', ['get', 'major'], true], dark ? 0.34 : 0.28, dark ? 0.16 : 0.14],
        5,
        ['case', ['==', ['get', 'major'], true], dark ? 0.38 : 0.3, dark ? 0.22 : 0.18],
        8,
        ['case', ['==', ['get', 'major'], true], dark ? 0.2 : 0.16, dark ? 0.12 : 0.1],
        9.5,
        0,
      ],
    },
  };
}

const RAD = Math.PI / 180;
/** MapLibre's default world tile size in pixels (`TransformHelper._tileSize`). */
const TILE_SIZE = 512;
/** MapLibre's default vertical field of view: `atan(3/4)` ≈ 36.87° (0.6435 rad). */
const DEFAULT_FOV_DEG = Math.atan(3 / 4) / RAD;
/** MapLibre's `_containerDimensions()` fallback height when unmeasured. */
const DEFAULT_VIEWPORT_HEIGHT = 300;

export interface GlobeCamera {
  center: { lng: number; lat: number };
  zoom: number;
  pitch?: number;
  bearing?: number;
  /** Vertical field of view in degrees (MapLibre's `getVerticalFieldOfView()`). */
  fov?: number;
  /** Viewport height in CSS pixels (`container.clientHeight`). */
  viewportHeight?: number;
}

/**
 * Whether `point` lies in front of MapLibre's vertical-perspective globe
 * horizon plane for `camera`.
 *
 * Matches MapLibre GL 6's `VerticalPerspectiveTransform._computeClippingPlane`
 * and `isSurfacePointVisible`: the horizon angle shrinks as camera distance
 * decreases with zoom (e.g. ~71° at z2.6, ~44° at z5 instead of 90°), and
 * tilts asymmetrically with pitch and bearing. Points past this tangent plane
 * are occluded behind the planet even when within the 90° near hemisphere, yet
 * `map.project()` can still return finite screen pixels for them.
 */
export function isGlobePointVisible(
  camera: GlobeCamera,
  point: readonly [number, number],
): boolean {
  const worldSize = TILE_SIZE * 2 ** camera.zoom;
  const cosCenterLat = Math.max(Math.cos(camera.center.lat * RAD), 1e-6);
  const globeRadiusPixels = worldSize / (2 * Math.PI) / cosCenterLat;
  const fovDeg = camera.fov && camera.fov > 0 ? camera.fov : DEFAULT_FOV_DEG;
  const height =
    camera.viewportHeight && camera.viewportHeight > 0
      ? camera.viewportHeight
      : DEFAULT_VIEWPORT_HEIGHT;
  const cameraToCenterDistance = (0.5 / Math.tan((fovDeg * RAD) / 2)) * height;
  const distanceCameraToB = cameraToCenterDistance / globeRadiusPixels;

  const pitchRad = (camera.pitch ?? 0) * RAD;
  const bearingRad = (camera.bearing ?? 0) * RAD;
  const distCamToA = Math.sin(pitchRad) * distanceCameraToB;
  const distAtoC = Math.cos(pitchRad) * distanceCameraToB + 1;
  const camDist = Math.hypot(distCamToA, distAtoC);
  const tangentPlaneDistance = 1 / camDist;

  // Unit vector from planet center toward the camera in local coordinates
  // (`[0, -distCamToA / camDist, distAtoC / camDist]`), rotated into world
  // sphere coordinates in MapLibre's exact order: Z(-bearing), X(-lat), Y(+lng).
  const vy0 = -distCamToA / camDist;
  const vz0 = distAtoC / camDist;

  const cosB = Math.cos(-bearingRad);
  const sinB = Math.sin(-bearingRad);
  const x1 = -vy0 * sinB;
  const y1 = vy0 * cosB;
  const z1 = vz0;

  const latC = -camera.center.lat * RAD;
  const cosX = Math.cos(latC);
  const sinX = Math.sin(latC);
  const x2 = x1;
  const y2 = y1 * cosX - z1 * sinX;
  const z2 = y1 * sinX + z1 * cosX;

  const lngC = camera.center.lng * RAD;
  const cosY = Math.cos(lngC);
  const sinY = Math.sin(lngC);
  const nx = z2 * sinY + x2 * cosY;
  const ny = y2;
  const nz = z2 * cosY - x2 * sinY;
  const invLen = 1 / Math.hypot(nx, ny, nz);

  const pLat = point[1] * RAD;
  const pLng = point[0] * RAD;
  const cosPLat = Math.cos(pLat);
  const px = Math.sin(pLng) * cosPLat;
  const py = Math.sin(pLat);
  const pz = Math.cos(pLng) * cosPLat;

  return (nx * px + ny * py + nz * pz - tangentPlaneDistance) * invLen >= 0;
}

/** Fallback hemisphere test when a minimal mock map exposes no camera zoom. */
function isNearHemisphere(
  center: { lng: number; lat: number },
  point: readonly [number, number],
): boolean {
  const lat1 = center.lat * RAD;
  const lat2 = point[1] * RAD;
  const dLng = (point[0] - center.lng) * RAD;
  return Math.sin(lat1) * Math.sin(lat2) + Math.cos(lat1) * Math.cos(lat2) * Math.cos(dLng) > 0;
}

export type ProjectableMap = Pick<MapLibreMap, 'project'> & {
  getCenter?: () => { lng: number; lat: number };
  getZoom?: () => number;
  getPitch?: () => number;
  getBearing?: () => number;
  getVerticalFieldOfView?: () => number;
  getContainer?: () => { clientHeight: number } | null | undefined;
  getCanvas?: () => { clientHeight: number } | null | undefined;
  getProjection?: () => { type?: unknown } | undefined;
};

/**
 * Project `[lng, lat]` to screen pixels, returning `null` if the coordinate is
 * occluded behind MapLibre's globe horizon or projects non-finitely.
 */
export function projectOnMap(
  map: ProjectableMap,
  lngLat: [number, number],
  projection?: MapProjection,
): [number, number] | null {
  const isGlobe = projection === 'globe' || map.getProjection?.()?.type === 'globe';
  if (isGlobe && map.getCenter) {
    const center = map.getCenter();
    if (map.getZoom) {
      const viewportHeight =
        map.getContainer?.()?.clientHeight ||
        map.getCanvas?.()?.clientHeight ||
        DEFAULT_VIEWPORT_HEIGHT;
      const visible = isGlobePointVisible(
        {
          center,
          zoom: map.getZoom(),
          pitch: map.getPitch?.() ?? 0,
          bearing: map.getBearing?.() ?? 0,
          ...(map.getVerticalFieldOfView ? { fov: map.getVerticalFieldOfView() } : {}),
          viewportHeight,
        },
        lngLat,
      );
      if (!visible) return null;
    } else if (!isNearHemisphere(center, lngLat)) {
      return null;
    }
  }
  const q = map.project(lngLat);
  return Number.isFinite(q.x) && Number.isFinite(q.y) ? [q.x, q.y] : null;
}
