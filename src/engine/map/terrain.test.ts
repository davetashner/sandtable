import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import terrainManifest from '../../../content/shared/geo/tiles/terrain-manifest.json';
import {
  DEFAULT_TERRAIN_EXAGGERATION,
  HILLSHADE_LAYER_ID,
  HILLSHADE_SOURCE,
  TERRAIN_SOURCE,
  createPmtilesProtocolHandler,
  isRasterDemPmtilesHeader,
  isTerrainArchiveAvailable,
  isTerrainSourceId,
  mountTerrain,
  probeTerrainArchive,
  resetTerrainProbeCache,
  setTerrainArchiveStatusOverridesForTest,
  terrainArchiveNameFromUrl,
  unmountTerrain,
  type TerrainMapLike,
} from './terrain.js';

/** Build a synthetic 127-byte PMTiles v3 header for tests. */
function makePmtilesHeader(opts: { tileType: number; addressedTiles: number; version?: number }) {
  const buf = new Uint8Array(127);
  const magic = 'PMTiles';
  for (let i = 0; i < magic.length; i++) buf[i] = magic.charCodeAt(i);
  buf[7] = opts.version ?? 3;
  const view = new DataView(buf.buffer);
  view.setUint32(72, opts.addressedTiles >>> 0, true);
  view.setUint32(76, Math.floor(opts.addressedTiles / 2 ** 32), true);
  buf[99] = opts.tileType;
  return buf;
}

describe('isRasterDemPmtilesHeader', () => {
  it('accepts non-empty PNG and WebP PMTiles v3 headers', () => {
    expect(isRasterDemPmtilesHeader(makePmtilesHeader({ tileType: 2, addressedTiles: 12 }))).toBe(
      true,
    );
    expect(isRasterDemPmtilesHeader(makePmtilesHeader({ tileType: 4, addressedTiles: 1 }))).toBe(
      true,
    );
  });

  it('rejects empty MVT offline stubs, empty raster archives, bad magic, and short buffers', () => {
    // Offline visual:check stub: MVT (1) with 0 tiles
    expect(isRasterDemPmtilesHeader(makePmtilesHeader({ tileType: 1, addressedTiles: 0 }))).toBe(
      false,
    );
    // Vector MVT archive even with tiles
    expect(isRasterDemPmtilesHeader(makePmtilesHeader({ tileType: 1, addressedTiles: 500 }))).toBe(
      false,
    );
    // Empty PNG archive
    expect(isRasterDemPmtilesHeader(makePmtilesHeader({ tileType: 2, addressedTiles: 0 }))).toBe(
      false,
    );
    // Wrong version
    expect(
      isRasterDemPmtilesHeader(makePmtilesHeader({ tileType: 2, addressedTiles: 10, version: 2 })),
    ).toBe(false);
    // Truncated / non-PMTiles bytes
    expect(isRasterDemPmtilesHeader(new Uint8Array(64))).toBe(false);
    expect(isRasterDemPmtilesHeader(new Uint8Array(127))).toBe(false);
  });
});

describe('probeTerrainArchive', () => {
  beforeEach(() => {
    resetTerrainProbeCache();
  });

  afterEach(() => {
    resetTerrainProbeCache();
    if (typeof window !== 'undefined') {
      delete window.__sandtableProbe;
      delete window.__sandtableTerrainStatusOverrides;
    }
    vi.unstubAllGlobals();
  });

  it('gates planned, retired, and unlisted archives before issuing any fetch request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    expect(terrainArchiveNameFromUrl('/assets/tiles/oahu-dem-z12.pmtiles')).toBe('oahu-dem-z12');
    expect(terrainArchiveNameFromUrl('pmtiles:///assets/tiles/oahu-dem-z12.pmtiles')).toBe(
      'oahu-dem-z12',
    );
    expect(
      terrainArchiveNameFromUrl(
        'https://sandtable.davetashner.com/assets/tiles/oahu-dem-z12.pmtiles?v=1',
      ),
    ).toBe('oahu-dem-z12');

    // Dynamic check against live terrain-manifest.json statuses so enabling
    // an archive in production never breaks this test.
    for (const entry of terrainManifest.entries) {
      expect(isTerrainArchiveAvailable(entry.name)).toBe(entry.status === 'uploaded');
      if (entry.status !== 'uploaded') {
        expect(await probeTerrainArchive(`/assets/tiles/${entry.name}.pmtiles`)).toBe(false);
      }
    }

    // Isolated fixture: explicitly planned, retired, unlisted, and non-asset URLs never fetch
    setTerrainArchiveStatusOverridesForTest({
      'oahu-dem-z12': 'planned',
      'central-europe-dem-z10': 'planned',
      'liege-meuse-dem-z12': 'retired',
    });
    expect(isTerrainArchiveAvailable('oahu-dem-z12')).toBe(false);
    expect(isTerrainArchiveAvailable('/assets/tiles/oahu-dem-z12.pmtiles')).toBe(false);
    expect(await probeTerrainArchive('/assets/tiles/oahu-dem-z12.pmtiles')).toBe(false);
    expect(
      await probeTerrainArchive('pmtiles:///assets/tiles/central-europe-dem-z10.pmtiles'),
    ).toBe(false);
    expect(await probeTerrainArchive('/assets/tiles/liege-meuse-dem-z12.pmtiles')).toBe(false);
    expect(await probeTerrainArchive('/assets/tiles/nonexistent-dem.pmtiles')).toBe(false);
    expect(await probeTerrainArchive('https://example.invalid/dem.pmtiles')).toBe(false);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('ignores window.__sandtableTerrainStatusOverrides unless __sandtableProbe is enabled', () => {
    const first = terrainManifest.entries[0]!;
    const flipped = first.status === 'uploaded' ? 'planned' : 'uploaded';
    const fakeWindow = {
      __sandtableProbe: false,
      __sandtableTerrainStatusOverrides: { [first.name]: flipped },
    };
    vi.stubGlobal('window', fakeWindow);

    expect(isTerrainArchiveAvailable(first.name)).toBe(first.status === 'uploaded');
    fakeWindow.__sandtableProbe = true;
    expect(isTerrainArchiveAvailable(first.name)).toBe(flipped === 'uploaded');
  });

  it('probes uploaded archives via a 127-byte range request and caches positive verdicts', async () => {
    setTerrainArchiveStatusOverridesForTest({ 'oahu-dem-z12': 'uploaded' });
    const header = makePmtilesHeader({ tileType: 2, addressedTiles: 42 });
    const fetchMock = vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => header.buffer,
    }));
    vi.stubGlobal('fetch', fetchMock);

    expect(isTerrainArchiveAvailable('oahu-dem-z12')).toBe(true);
    expect(await probeTerrainArchive('pmtiles:///assets/tiles/oahu-dem-z12.pmtiles')).toBe(true);
    expect(await probeTerrainArchive('/assets/tiles/oahu-dem-z12.pmtiles')).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      '/assets/tiles/oahu-dem-z12.pmtiles',
      expect.objectContaining({ headers: { Range: 'bytes=0-126' } }),
    );
  });

  it('returns false cleanly on stubbed MVT archives, 404s, and network errors for uploaded archives', async () => {
    setTerrainArchiveStatusOverridesForTest({
      stub: 'uploaded',
      missing: 'uploaded',
      'network-err': 'uploaded',
    });
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const stub = makePmtilesHeader({ tileType: 1, addressedTiles: 0 });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('stub')) return { ok: true, arrayBuffer: async () => stub.buffer };
        if (url.includes('missing')) return { ok: false, status: 404 };
        throw new Error('offline');
      }),
    );

    expect(await probeTerrainArchive('/assets/tiles/stub.pmtiles')).toBe(false);
    expect(await probeTerrainArchive('/assets/tiles/missing.pmtiles')).toBe(false);
    expect(await probeTerrainArchive('/assets/tiles/network-err.pmtiles')).toBe(false);
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errSpy).not.toHaveBeenCalled();
    warnSpy.mockRestore();
    errSpy.mockRestore();
  });

  it('separates shared probe lifetime from consumer cancellation (StrictMode safe)', async () => {
    setTerrainArchiveStatusOverridesForTest({ 'oahu-dem-z12': 'uploaded' });
    const header = makePmtilesHeader({ tileType: 2, addressedTiles: 8 });
    let resolveFetch!: (value: { ok: true; arrayBuffer: () => Promise<ArrayBuffer> }) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<{ ok: true; arrayBuffer: () => Promise<ArrayBuffer> }>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    // Pre-aborted consumer returns false without touching network or poisoning the cache
    const preAborted = new AbortController();
    preAborted.abort();
    expect(await probeTerrainArchive('/assets/tiles/oahu-dem-z12.pmtiles', preAborted.signal)).toBe(
      false,
    );
    expect(fetchMock).not.toHaveBeenCalled();

    // Consumer 1 starts the probe, then aborts (like React StrictMode cleanup)
    // right before Consumer 2 mounts and subscribes to the same URL.
    const c1 = new AbortController();
    const c2 = new AbortController();
    const p1 = probeTerrainArchive('/assets/tiles/oahu-dem-z12.pmtiles', c1.signal);
    c1.abort();
    const p2 = probeTerrainArchive('/assets/tiles/oahu-dem-z12.pmtiles', c2.signal);

    // Consumer 1 resolves false immediately, while the shared request stays alive
    expect(await p1).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/assets/tiles/oahu-dem-z12.pmtiles', {
      headers: { Range: 'bytes=0-126' },
    });

    // When the shared header response arrives, Consumer 2 sees true
    resolveFetch({ ok: true, arrayBuffer: async () => header.buffer });
    expect(await p2).toBe(true);
    expect(await probeTerrainArchive('/assets/tiles/oahu-dem-z12.pmtiles')).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('mountTerrain / unmountTerrain', () => {
  function fakeMap(): TerrainMapLike & {
    sources: Map<string, unknown>;
    layers: {
      id: string;
      type: string;
      source?: string | undefined;
      beforeId?: string | undefined;
    }[];
    events: string[];
    activeTerrain: { source: string; exaggeration?: number } | null;
    setTerrain: ReturnType<typeof vi.fn>;
  } {
    const sources = new Map<string, unknown>();
    const layers: {
      id: string;
      type: string;
      source?: string | undefined;
      beforeId?: string | undefined;
    }[] = [];
    const events: string[] = [];
    const map = {
      sources,
      layers,
      events,
      activeTerrain: null as { source: string; exaggeration?: number } | null,
      setTerrain: vi.fn((spec: { source: string; exaggeration?: number } | null) => {
        if (spec && !sources.has(spec.source)) {
          throw new Error(`setTerrain referenced missing source ${spec.source}`);
        }
        map.activeTerrain = spec;
        events.push(spec ? `setTerrain:${spec.source}` : 'setTerrain:null');
      }),
      getSource: (id: string) => sources.get(id),
      addSource: (id: string, src: unknown) => {
        sources.set(id, src);
        events.push(`addSource:${id}`);
      },
      removeSource: (id: string) => {
        // Enforce MapLibre's lifecycle invariant: no active terrain or layer may reference a removed source.
        if (map.activeTerrain?.source === id) {
          throw new Error(`cannot remove source ${id} while referenced by active terrain`);
        }
        if (layers.some((l) => l.source === id)) {
          throw new Error(`cannot remove source ${id} while referenced by a layer`);
        }
        sources.delete(id);
        events.push(`removeSource:${id}`);
      },
      getLayer: (id: string) => layers.find((l) => l.id === id),
      addLayer: (layer: { id: string; type: string; source?: string }, beforeId?: string) => {
        if (layer.source && !sources.has(layer.source)) {
          throw new Error(`addLayer ${layer.id} referenced missing source ${layer.source}`);
        }
        layers.push({ id: layer.id, type: layer.type, source: layer.source, beforeId });
        events.push(`addLayer:${layer.id}:${layer.source ?? ''}`);
      },
      removeLayer: (id: string) => {
        const i = layers.findIndex((l) => l.id === id);
        if (i >= 0) layers.splice(i, 1);
        events.push(`removeLayer:${id}`);
      },
      getStyle: () => ({
        layers: [
          { id: 'earth', type: 'fill' },
          { id: 'water', type: 'fill' },
          { id: 'places', type: 'symbol' },
        ],
      }),
    };
    return map;
  }

  it('mounts distinct hillshade and 3D terrain DEM sources backed by the same archive, switches cleanly, and unmounts in safe order', () => {
    expect(HILLSHADE_SOURCE).not.toBe(TERRAIN_SOURCE);
    expect(isTerrainSourceId(HILLSHADE_SOURCE)).toBe(true);
    expect(isTerrainSourceId(TERRAIN_SOURCE)).toBe(true);
    expect(isTerrainSourceId('basemap')).toBe(false);
    expect(isTerrainSourceId(undefined)).toBe(false);

    const map = fakeMap();
    mountTerrain(map, '/assets/tiles/oahu-dem-z12.pmtiles', 'light', { terrain3d: true });

    expect(map.sources.get(HILLSHADE_SOURCE)).toEqual(
      expect.objectContaining({
        type: 'raster-dem',
        url: 'pmtiles:///assets/tiles/oahu-dem-z12.pmtiles',
        encoding: 'terrarium',
      }),
    );
    expect(map.sources.get(TERRAIN_SOURCE)).toEqual(
      expect.objectContaining({
        type: 'raster-dem',
        url: 'pmtiles:///assets/tiles/oahu-dem-z12.pmtiles',
        encoding: 'terrarium',
      }),
    );
    expect(map.layers).toEqual([
      {
        id: HILLSHADE_LAYER_ID,
        type: 'hillshade',
        source: HILLSHADE_SOURCE,
        beforeId: 'water',
      },
    ]);
    expect(map.setTerrain).toHaveBeenCalledWith({
      source: TERRAIN_SOURCE,
      exaggeration: DEFAULT_TERRAIN_EXAGGERATION,
    });

    // Toggling 3D off clears 3D mesh and removes the 3D DEM source while keeping hillshade mounted
    map.events.length = 0;
    mountTerrain(map, '/assets/tiles/oahu-dem-z12.pmtiles', 'light', { terrain3d: false });
    expect(map.setTerrain).toHaveBeenLastCalledWith(null);
    expect(map.getSource(TERRAIN_SOURCE)).toBeUndefined();
    expect(map.getSource(HILLSHADE_SOURCE)).toBeDefined();
    expect(map.getLayer(HILLSHADE_LAYER_ID)).toBeDefined();
    expect(map.events).toEqual(['setTerrain:null', `removeSource:${TERRAIN_SOURCE}`]);

    // Re-enabling 3D re-mounts only the distinct 3D terrain source and activates 3D mesh
    map.events.length = 0;
    mountTerrain(map, '/assets/tiles/oahu-dem-z12.pmtiles', 'light', {
      terrain3d: true,
      exaggeration: 1.5,
    });
    expect(map.getSource(TERRAIN_SOURCE)).toEqual(
      expect.objectContaining({ url: 'pmtiles:///assets/tiles/oahu-dem-z12.pmtiles' }),
    );
    expect(map.setTerrain).toHaveBeenLastCalledWith({
      source: TERRAIN_SOURCE,
      exaggeration: 1.5,
    });
    expect(map.events).toEqual([`addSource:${TERRAIN_SOURCE}`, `setTerrain:${TERRAIN_SOURCE}`]);

    // Swapping to another archive tears down and replaces both distinct sources cleanly
    map.events.length = 0;
    mountTerrain(map, '/assets/tiles/liege-meuse-dem-z12.pmtiles', 'dark', { terrain3d: true });
    expect(map.sources.get(HILLSHADE_SOURCE)).toEqual(
      expect.objectContaining({ url: 'pmtiles:///assets/tiles/liege-meuse-dem-z12.pmtiles' }),
    );
    expect(map.sources.get(TERRAIN_SOURCE)).toEqual(
      expect.objectContaining({ url: 'pmtiles:///assets/tiles/liege-meuse-dem-z12.pmtiles' }),
    );
    expect(map.events).toEqual([
      'setTerrain:null',
      `removeLayer:${HILLSHADE_LAYER_ID}`,
      `removeSource:${HILLSHADE_SOURCE}`,
      `removeSource:${TERRAIN_SOURCE}`,
      `addSource:${HILLSHADE_SOURCE}`,
      `addLayer:${HILLSHADE_LAYER_ID}:${HILLSHADE_SOURCE}`,
      `addSource:${TERRAIN_SOURCE}`,
      `setTerrain:${TERRAIN_SOURCE}`,
    ]);

    // Switching archives in 2D mode replaces hillshade source and keeps 3D source unmounted
    mountTerrain(map, '/assets/tiles/oahu-dem-z12.pmtiles', 'light', { terrain3d: false });
    expect(map.sources.get(HILLSHADE_SOURCE)).toEqual(
      expect.objectContaining({ url: 'pmtiles:///assets/tiles/oahu-dem-z12.pmtiles' }),
    );
    expect(map.getSource(TERRAIN_SOURCE)).toBeUndefined();
    expect(map.setTerrain).toHaveBeenLastCalledWith(null);

    // Re-enable 3D then unmount: clears terrain, removes hillshade layer, then both DEM sources
    mountTerrain(map, '/assets/tiles/oahu-dem-z12.pmtiles', 'light', { terrain3d: true });
    map.events.length = 0;
    unmountTerrain(map);
    expect(map.getSource(HILLSHADE_SOURCE)).toBeUndefined();
    expect(map.getSource(TERRAIN_SOURCE)).toBeUndefined();
    expect(map.getLayer(HILLSHADE_LAYER_ID)).toBeUndefined();
    expect(map.setTerrain).toHaveBeenLastCalledWith(null);
    expect(map.events).toEqual([
      'setTerrain:null',
      `removeLayer:${HILLSHADE_LAYER_ID}`,
      `removeSource:${HILLSHADE_SOURCE}`,
      `removeSource:${TERRAIN_SOURCE}`,
    ]);
  });
});

describe('createPmtilesProtocolHandler', () => {
  it('rejects missing raster tiles ({ data: null }) for image requests while passing through present images, TileJSON, and empty vector tiles', async () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const emptyMvt = new Uint8Array(0);
    const fakeProtocol = {
      tile: vi.fn(async (params: { url: string; type?: string }) => {
        if (params.type === 'json') {
          return { data: { tiles: [`${params.url}/{z}/{x}/{y}`], minzoom: 6, maxzoom: 7 } };
        }
        if (params.type === 'arrayBuffer') {
          return { data: emptyMvt };
        }
        if (params.url.endsWith('/6/3/27')) {
          return { data: pngBytes, cacheControl: 'public, max-age=86400', expires: undefined };
        }
        return { data: null };
      }),
    };

    const handler = createPmtilesProtocolHandler(
      fakeProtocol as unknown as Parameters<typeof createPmtilesProtocolHandler>[0],
    );

    // TileJSON passes through unchanged
    const jsonRes = await handler(
      { url: 'pmtiles:///assets/tiles/oahu-dem-z12.pmtiles', type: 'json' },
      new AbortController(),
    );
    expect(jsonRes.data).toEqual(expect.objectContaining({ minzoom: 6, maxzoom: 7 }));

    // Empty vector tiles pass through unchanged
    const vecRes = await handler(
      { url: 'pmtiles:///assets/tiles/world-z6.pmtiles/6/0/0', type: 'arrayBuffer' },
      new AbortController(),
    );
    expect(vecRes.data).toBe(emptyMvt);

    // Present raster DEM tile passes through unchanged
    const hitRes = await handler(
      { url: 'pmtiles:///assets/tiles/oahu-dem-z12.pmtiles/6/3/27', type: 'image' },
      new AbortController(),
    );
    expect(hitRes.data).toBe(pngBytes);

    // Absent raster DEM tile ({ data: null }) rejects so MapLibre ImageRequest settles instead of hanging
    await expect(
      handler(
        { url: 'pmtiles:///assets/tiles/oahu-dem-z12.pmtiles/6/4/27', type: 'image' },
        new AbortController(),
      ),
    ).rejects.toThrow(/missing raster tile in pmtiles archive/i);
  });
});
