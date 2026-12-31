/**
 * Self-hosted 3D terrain & shaded relief (`sand-4ft.7`).
 *
 * Lives strictly inside the lazy `MapSurface` chunk. Mounts an optional
 * MapLibre `raster-dem` source served from our own PMTiles archive in the
 * assets bucket (`/assets/tiles/<name>.pmtiles`, zero external runtime
 * requests), pairs it with a subtle sepia/slate staff-map `hillshade` layer,
 * and toggles MapLibre GL 6 3D terrain (`exaggeration: 1.3`).
 *
 * Before issuing any network request, `probeTerrainArchive()` checks
 * `content/shared/geo/tiles/terrain-manifest.json` and gates any archive not
 * marked `"uploaded"` (such as `"planned"` or `"retired"` entries) so browsers
 * never emit 404/403 console resource errors. For uploaded archives, it
 * inspects the 127-byte PMTiles v3 header via a single range request so
 * offline MVT stubs (as in `visual:check`) degrade cleanly to a flat 2D map.
 */
import type {
  LayerSpecification,
  RasterDEMSourceSpecification,
  TerrainSpecification,
} from 'maplibre-gl';
import terrainManifest from '../../../content/shared/geo/tiles/terrain-manifest.json';

export { createPmtilesProtocolHandler } from './pmtiles-protocol.js';

type MapTheme = 'light' | 'dark';
export type TerrainArchiveStatus = 'uploaded' | 'planned' | 'retired';

const TERRAIN_ARCHIVE_URL_RE = /(?:^|\/)assets\/tiles\/([^/?#]+)\.pmtiles(?:[?#]|$)/i;

const MANIFEST_STATUS_BY_NAME: ReadonlyMap<string, TerrainArchiveStatus> = new Map(
  terrainManifest.entries.map((e) => [e.name, e.status as TerrainArchiveStatus]),
);

let archiveStatusOverrides: ReadonlyMap<string, TerrainArchiveStatus> | null = null;

/** Extract the archive name from a self-hosted `/assets/tiles/<name>.pmtiles` URL. */
export function terrainArchiveNameFromUrl(url: string): string | undefined {
  const httpUrl = toHttpUrl(url);
  return TERRAIN_ARCHIVE_URL_RE.exec(httpUrl)?.[1];
}

function effectiveArchiveStatus(name: string): TerrainArchiveStatus | undefined {
  if (archiveStatusOverrides?.has(name)) {
    return archiveStatusOverrides.get(name);
  }
  if (typeof window !== 'undefined' && window.__sandtableProbe === true) {
    const probeStatus = window.__sandtableTerrainStatusOverrides?.[name];
    if (probeStatus !== undefined) return probeStatus;
  }
  return MANIFEST_STATUS_BY_NAME.get(name);
}

/**
 * Return true only when the terrain archive (named directly or via a
 * self-hosted `/assets/tiles/<name>.pmtiles` URL) is marked `"uploaded"` in
 * `content/shared/geo/tiles/terrain-manifest.json`. Planned, retired, and
 * unlisted archives return `false` so runtime probing skips network fetches
 * entirely and avoids browser 404/403 console resource errors.
 */
export function isTerrainArchiveAvailable(urlOrName: string): boolean {
  const isBareName =
    !urlOrName.includes('/') && !urlOrName.includes(':') && !urlOrName.endsWith('.pmtiles');
  const name = isBareName ? urlOrName : terrainArchiveNameFromUrl(urlOrName);
  if (!name) return false;
  return effectiveArchiveStatus(name) === 'uploaded';
}

/** Override manifest archive statuses in unit tests (cleared by `resetTerrainProbeCache`). */
export function setTerrainArchiveStatusOverridesForTest(
  overrides: Record<string, TerrainArchiveStatus> | null,
): void {
  archiveStatusOverrides = overrides ? new Map(Object.entries(overrides)) : null;
}

/** Name of the optional DEM source mounted for 3D terrain mesh displacement. */
export const TERRAIN_SOURCE = 'terrain-dem';

/**
 * Distinct DEM source ID for the hillshade layer, backed by the same
 * self-hosted archive as `TERRAIN_SOURCE` so MapLibre avoids sharing a single
 * raster-dem source between hillshade and 3D terrain.
 */
export const HILLSHADE_SOURCE = 'terrain-hillshade-dem';

/** Layer ID for subtle staff-map shaded relief derived from `HILLSHADE_SOURCE`. */
export const HILLSHADE_LAYER_ID = 'terrain-hillshade';

/** Return true when `sourceId` belongs to either mounted DEM source. */
export function isTerrainSourceId(sourceId?: string): boolean {
  return sourceId === TERRAIN_SOURCE || sourceId === HILLSHADE_SOURCE;
}

/** URL `layers=` switch name for toggling 3D terrain on or off (ADR 0009). */
export const TERRAIN_LAYER = 'terrain';

/** Subtle vertical exaggeration so ridges read clearly without cartoon peaks. */
export const DEFAULT_TERRAIN_EXAGGERATION = 1.3;

/** Gentle perspective pitch applied during battle zoom-ins when 3D terrain is active. */
export const BATTLE_PITCH_DEG = 40;

export type TerrainEncoding = 'terrarium';

export const DEFAULT_TERRAIN_ENCODING: TerrainEncoding = 'terrarium';

/** PMTiles v3 header byte length and TileType enum values for raster DEMs. */
const PMTILES_HEADER_BYTES = 127;
const PMTILES_VERSION = 3;
const TILE_TYPE_PNG = 2;
const TILE_TYPE_WEBP = 4;

/** Normalize a terrain URL to `pmtiles://…` for MapLibre's PMTiles protocol. */
export function toPmtilesUrl(url: string): string {
  return url.startsWith('pmtiles://') ? url : `pmtiles://${url}`;
}

/** Strip a leading `pmtiles://` scheme to get the HTTP URL for range probing. */
function toHttpUrl(url: string): string {
  return url.startsWith('pmtiles://') ? url.slice('pmtiles://'.length) : url;
}

/** MapLibre `raster-dem` source definition for a self-hosted Terrarium DEM PMTiles archive. */
export function terrainSource(url: string): RasterDEMSourceSpecification {
  return {
    type: 'raster-dem',
    url: toPmtilesUrl(url),
    tileSize: 256,
    encoding: DEFAULT_TERRAIN_ENCODING,
    attribution: terrainManifest.attribution,
  };
}

/**
 * Staff-map shaded relief layer: warm sepia/parchment in light mode, muted
 * slate in dark mode, with NW cartographic illumination (`315°`) anchored to
 * geography so shadows remain honest if the map rotates.
 */
export function hillshadeLayer(theme: MapTheme): LayerSpecification {
  const dark = theme === 'dark';
  return {
    id: HILLSHADE_LAYER_ID,
    type: 'hillshade',
    source: HILLSHADE_SOURCE,
    paint: {
      'hillshade-illumination-direction': 315,
      'hillshade-illumination-anchor': 'map',
      'hillshade-exaggeration': dark ? 0.42 : 0.38,
      'hillshade-shadow-color': dark ? '#090e12' : '#6b5d43',
      'hillshade-highlight-color': dark ? '#43545e' : '#f6f1e1',
      'hillshade-accent-color': dark ? '#2c3a42' : '#8c7d5c',
    },
  } as LayerSpecification;
}

/** MapLibre 3D terrain specification bound to `TERRAIN_SOURCE`. */
export function terrainSpec(
  exaggeration: number = DEFAULT_TERRAIN_EXAGGERATION,
): TerrainSpecification {
  return {
    source: TERRAIN_SOURCE,
    exaggeration,
  };
}

/**
 * Insert the hillshade layer above land/landcover fills and right below `water`,
 * `graticule`, rivers, rails, historical borders, pack layers, and labels.
 */
export function withHillshade(layers: LayerSpecification[], theme: MapTheme): LayerSpecification[] {
  const layer = hillshadeLayer(theme);
  const waterIdx = layers.findIndex((l) => l.id === 'water');
  const insertAt =
    waterIdx >= 0
      ? waterIdx
      : Math.max(
          0,
          layers.findIndex((l) => l.type === 'symbol'),
        );
  return [...layers.slice(0, insertAt), layer, ...layers.slice(insertAt)];
}

/**
 * Inspect a 127-byte PMTiles v3 header to confirm it is a real, non-empty
 * raster DEM archive (PNG or WebP tiles, `addressedTilesCount > 0`).
 *
 * Rejects empty vector stubs (`tileType = MVT`, `addressedTilesCount = 0`)
 * returned by the offline `visual:check` harness so MapLibre never tries to
 * decode empty buffers as raster DEM imagery.
 */
export function isRasterDemPmtilesHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PMTILES_HEADER_BYTES) return false;
  // Magic: ASCII "PMTiles"
  if (
    bytes[0] !== 0x50 ||
    bytes[1] !== 0x4d ||
    bytes[2] !== 0x54 ||
    bytes[3] !== 0x69 ||
    bytes[4] !== 0x6c ||
    bytes[5] !== 0x65 ||
    bytes[6] !== 0x73
  ) {
    return false;
  }
  if (bytes[7] !== PMTILES_VERSION) return false;
  const tileType = bytes[99];
  if (tileType !== TILE_TYPE_PNG && tileType !== TILE_TYPE_WEBP) return false;
  // addressedTilesCount: uint64 LE at byte offset 72
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const lo = view.getUint32(72, true);
  const hi = view.getUint32(76, true);
  return lo > 0 || hi > 0;
}

const probeCache = new Map<string, Promise<boolean>>();

/** Clear cached terrain reachability verdicts and test status overrides (used by tests). */
export function resetTerrainProbeCache(): void {
  probeCache.clear();
  archiveStatusOverrides = null;
}

/** Run the shared 127-byte header probe independent of any consumer's AbortSignal. */
function runSharedProbe(httpUrl: string): Promise<boolean> {
  if (!isTerrainArchiveAvailable(httpUrl)) {
    return Promise.resolve(false);
  }
  const cached = probeCache.get(httpUrl);
  if (cached) return cached;

  const task = (async () => {
    try {
      const res = await fetch(httpUrl, {
        headers: { Range: `bytes=0-${PMTILES_HEADER_BYTES - 1}` },
      });
      if (!res.ok || typeof res.arrayBuffer !== 'function') return false;
      const buf = await res.arrayBuffer();
      return isRasterDemPmtilesHeader(new Uint8Array(buf));
    } catch {
      return false;
    }
  })();

  probeCache.set(httpUrl, task);
  return task;
}

/**
 * Check whether a self-hosted terrain PMTiles archive is reachable and carries
 * raster DEM tiles. Uses a single 127-byte range request and caches the result
 * per URL so theme switches, React StrictMode remounts, and re-renders never
 * re-probe or poison the shared cache when one consumer cancels.
 *
 * Never throws or logs: any HTTP error, consumer abort, network error, or
 * non-raster / empty stub header resolves to `false`.
 */
export function probeTerrainArchive(url: string, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  const shared = runSharedProbe(toHttpUrl(url));
  if (!signal) return shared;

  return new Promise<boolean>((resolve) => {
    const onAbort = () => {
      resolve(false);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    shared.then((ok) => {
      signal.removeEventListener('abort', onAbort);
      resolve(signal.aborted ? false : ok);
    });
  });
}

/** Minimal MapLibre Map surface required for runtime terrain mounting. */
export interface TerrainMapLike {
  getSource(id: string): unknown;
  addSource(id: string, source: RasterDEMSourceSpecification): void;
  removeSource(id: string): void;
  getLayer(id: string): unknown;
  addLayer(layer: LayerSpecification, beforeId?: string): void;
  removeLayer(id: string): void;
  getStyle(): { layers?: { id: string; type: string }[] } | undefined;
  setTerrain?(terrain: TerrainSpecification | null): void;
}

/** Find the layer id right before which `terrain-hillshade` should be inserted. */
function hillshadeBeforeId(map: TerrainMapLike): string | undefined {
  const layers = map.getStyle()?.layers ?? [];
  const water = layers.find((l) => l.id === 'water');
  if (water) return water.id;
  return layers.find((l) => l.type === 'symbol')?.id;
}

export interface MountTerrainOptions {
  terrain3d?: boolean;
  exaggeration?: number;
}

/**
 * Mount (or update) the self-hosted DEM hillshade source, staff-map hillshade
 * layer, and optional 3D terrain on a loaded MapLibre style. Uses distinct
 * `raster-dem` source IDs (`HILLSHADE_SOURCE` and `TERRAIN_SOURCE`) backed by
 * the same self-hosted archive so MapLibre renders shaded relief + 3D terrain
 * without sharing one source or emitting its `warnOnce` quality warning.
 * Safe to call repeatedly as `terrain3d` toggles, archives change, or styles reload.
 */
export function mountTerrain(
  map: TerrainMapLike,
  url: string,
  theme: MapTheme,
  opts: MountTerrainOptions = {},
): void {
  const pmtilesUrl = toPmtilesUrl(url);
  const existingHillshade = map.getSource(HILLSHADE_SOURCE) as { url?: string } | undefined;
  const existingTerrain = map.getSource(TERRAIN_SOURCE) as { url?: string } | undefined;
  if (
    (existingHillshade?.url && existingHillshade.url !== pmtilesUrl) ||
    (existingTerrain?.url && existingTerrain.url !== pmtilesUrl)
  ) {
    unmountTerrain(map);
  }
  if (!map.getSource(HILLSHADE_SOURCE)) {
    map.addSource(HILLSHADE_SOURCE, terrainSource(pmtilesUrl));
  }
  if (!map.getLayer(HILLSHADE_LAYER_ID)) {
    map.addLayer(hillshadeLayer(theme), hillshadeBeforeId(map));
  }
  if (opts.terrain3d) {
    if (!map.getSource(TERRAIN_SOURCE)) {
      map.addSource(TERRAIN_SOURCE, terrainSource(pmtilesUrl));
    }
    map.setTerrain?.(terrainSpec(opts.exaggeration));
  } else {
    map.setTerrain?.(null);
    if (map.getSource(TERRAIN_SOURCE)) {
      map.removeSource(TERRAIN_SOURCE);
    }
  }
}

/** Cleanly remove 3D terrain, hillshade layer, and both DEM sources from a map. */
export function unmountTerrain(map: TerrainMapLike): void {
  map.setTerrain?.(null);
  if (map.getLayer(HILLSHADE_LAYER_ID)) map.removeLayer(HILLSHADE_LAYER_ID);
  if (map.getSource(HILLSHADE_SOURCE)) map.removeSource(HILLSHADE_SOURCE);
  if (map.getSource(TERRAIN_SOURCE)) map.removeSource(TERRAIN_SOURCE);
}
