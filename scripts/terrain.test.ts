// @vitest-environment node
/**
 * Unit tests for the offline self-hosted DEM terrain extraction pipeline
 * (`scripts/fetch-terrain.ts`, `sand-4ft.7`).
 */
import { execFileSync } from 'node:child_process';
import {
  closeSync,
  existsSync,
  fstatSync,
  lstatSync,
  mkdtempSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { PMTiles, Protocol, TileType, type RangeResponse, type Source } from 'pmtiles';
import { addProtocol, RasterDEMTileSource, removeProtocol } from 'maplibre-gl';
import { describe, expect, it, vi } from 'vitest';
import { createPmtilesProtocolHandler } from '../src/engine/map/pmtiles-protocol.js';
import {
  DEFAULT_UPLOAD_TIMEOUT_MS,
  EXPECTED_DEM_TILE_SIZE,
  assertUploadableTerrainArchive,
  MAX_TERRAIN_TILES,
  MAX_TERRAIN_ZOOM,
  MIN_TERRAIN_ZOOM,
  buildPmtilesV3,
  countTilesForBbox,
  createPrivateTerrainOutPath,
  encodeVarint,
  fetchTerrainArchive,
  lonLatToTile,
  parseBbox,
  parseTerrainArchiveName,
  parseTerrainCliArgs,
  parseTerrainEncoding,
  parseZoom,
  readTerrainManifest,
  runTerrainCli,
  TERRAIN_ARCHIVE_NAME_RE,
  tilesForBbox,
  type TerrainManifest,
  uploadArchive,
  validateBbox,
  validatePngTile,
  validateTerrainManifest,
  validateZoomRange,
  writeTerrainArchiveFile,
} from './fetch-terrain.js';

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.byteLength, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])) >>> 0, 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/** Build a genuine, spec-valid Terrarium PNG fixture of arbitrary size and color type. */
function makePngFixture(
  opts: {
    width?: number;
    height?: number;
    r?: number;
    g?: number;
    b?: number;
    colorType?: 2 | 3 | 6;
  } = {},
): Buffer {
  const width = opts.width ?? EXPECTED_DEM_TILE_SIZE;
  const height = opts.height ?? EXPECTED_DEM_TILE_SIZE;
  const r = opts.r ?? 128;
  const g = opts.g ?? 0;
  const b = opts.b ?? 0;
  const colorType = opts.colorType ?? 2;

  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = colorType;
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filter
  ihdr[12] = 0; // non-interlaced

  const channels = colorType === 2 ? 3 : colorType === 6 ? 4 : 1;
  const rowBytes = 1 + width * channels;
  const raw = Buffer.alloc(height * rowBytes);
  for (let y = 0; y < height; y++) {
    const rowStart = y * rowBytes;
    raw[rowStart] = 0; // filter None
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * channels;
      if (colorType === 3) {
        raw[px] = 0;
      } else {
        raw[px] = r;
        raw[px + 1] = g;
        raw[px + 2] = b;
        if (colorType === 6) raw[px + 3] = 255;
      }
    }
  }

  const chunks = [sig, pngChunk('IHDR', ihdr)];
  if (colorType === 3) {
    chunks.push(pngChunk('PLTE', Buffer.from([r, g, b])));
  }
  chunks.push(pngChunk('IDAT', deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(chunks);
}

/** In-memory PMTiles Source backed by a Buffer for round-trip verification. */
class BufferSource implements Source {
  constructor(
    private readonly buf: Buffer,
    private readonly key = 'memory.pmtiles',
  ) {}
  getKey(): string {
    return this.key;
  }
  async getBytes(offset: number, length: number): Promise<RangeResponse> {
    const slice = this.buf.subarray(offset, offset + length);
    const copy = new Uint8Array(slice.byteLength);
    copy.set(slice);
    return { data: copy.buffer };
  }
}

/** The real manifest with Oahu cut to a few tiles, so an `--upload` run stays at manifest extent. */
function smallOahuManifest(maxzoom: number): TerrainManifest {
  const manifest = readTerrainManifest();
  return {
    ...manifest,
    entries: manifest.entries.map((e) =>
      e.name === 'oahu-dem-z12' ? { ...e, minzoom: 6, maxzoom } : e,
    ),
  };
}

describe('scripts/fetch-terrain.ts', () => {
  it('validates content/shared/geo/tiles/terrain-manifest.json against schema', () => {
    const manifest = readTerrainManifest();
    expect(validateTerrainManifest(manifest)).toEqual([]);
    expect(manifest.encoding).toBe('terrarium');
    expect(manifest.entries.some((e) => e.name === 'oahu-dem-z12')).toBe(true);
    expect(manifest.entries.some((e) => e.name === 'liege-meuse-dem-z12')).toBe(true);
  });

  it('converts coordinates, rejects antimeridian-crossing bboxes, and serves zoom-0 archives cleanly through pmtiles.Protocol', async () => {
    // Null Island at z0 is (0, 0)
    expect(lonLatToTile(0, 0, 0)).toEqual({ x: 0, y: 0 });
    // Oahu at z10
    const oahu = lonLatToTile(-157.96, 21.42, 10);
    expect(oahu.x).toBeGreaterThan(50);
    expect(oahu.x).toBeLessThan(80);
    expect(oahu.y).toBeGreaterThan(430);
    expect(oahu.y).toBeLessThan(460);

    const bbox = parseBbox('-158.35,21.2,-157.6,21.75');
    const tiles = tilesForBbox(bbox, 6, 9);
    expect(tiles.length).toBe(countTilesForBbox(bbox, 6, 9));
    expect(tiles.every((t) => t.z >= 6 && t.z <= 9)).toBe(true);

    // Antimeridian crossing (west > east) must be rejected explicitly everywhere
    // so PMTiles headers never carry minLon >= maxLon or duplicate z0 tiles.
    const crossing: [number, number, number, number] = [179.0, 20.0, -179.0, 22.0];
    expect(() => parseBbox('179.0,20.0,-179.0,22.0')).toThrow(/antimeridian-crossing/i);
    expect(() => validateBbox(crossing)).toThrow(/antimeridian-crossing/i);
    expect(() => countTilesForBbox(crossing, 0, 5)).toThrow(/antimeridian-crossing/i);
    expect(() => tilesForBbox(crossing, 0, 5)).toThrow(/antimeridian-crossing/i);
    expect(() =>
      buildPmtilesV3([{ z: 0, x: 0, y: 0, data: makePngFixture() }], {
        name: 'crossing-dem',
        bbox: crossing,
        minzoom: 0,
        maxzoom: 0,
      }),
    ).toThrow(/antimeridian-crossing/i);
    await expect(
      fetchTerrainArchive(
        {
          name: 'crossing-dem',
          bbox: crossing,
          minzoom: 0,
          maxzoom: 1,
          encoding: 'terrarium',
          serves: 'Crossing test',
        },
        { fetchImpl: vi.fn() as unknown as typeof fetch },
      ),
    ).rejects.toThrow(/antimeridian-crossing/i);
    await expect(
      runTerrainCli(
        [
          'crossing-dem',
          '--bbox',
          '179.0,20.0,-179.0,22.0',
          '--minzoom',
          '0',
          '--maxzoom',
          '1',
          '--dry-run',
        ],
        { log: vi.fn() },
      ),
    ).rejects.toThrow(/antimeridian-crossing/i);

    // Manifest validation also rejects antimeridian-crossing extents
    const manifest = readTerrainManifest();
    const crossingManifest = {
      ...manifest,
      entries: manifest.entries.map((e, i) => (i === 0 ? { ...e, bbox: crossing } : e)),
    };
    expect(
      validateTerrainManifest(crossingManifest).some((e) => /antimeridian-crossing/i.test(e)),
    ).toBe(true);

    // Invalid, equal, and sub-precision bboxes are rejected too
    expect(() => parseBbox('bad')).toThrow();
    expect(() => parseBbox('10,50,20,40')).toThrow();
    expect(() => parseBbox('-200,0,10,10')).toThrow();
    expect(() => parseBbox('10,20,10,30')).toThrow(/cannot be equal/i);
    expect(() => parseBbox('10,20,10.00000001,21')).toThrow(/too narrow/i);

    // Full-longitude non-crossing world extent at zoom 0..1 enumerates z0 once
    // with zero duplicates and loads through the real pmtiles.Protocol with zero console errors.
    const worldBbox = parseBbox('-180,-85,180,85');
    const z01Coords = tilesForBbox(worldBbox, 0, 1);
    expect(z01Coords.filter((c) => c.z === 0)).toEqual([{ z: 0, x: 0, y: 0 }]);
    expect(new Set(z01Coords.map((c) => `${c.z}/${c.x}/${c.y}`)).size).toBe(z01Coords.length);
    expect(z01Coords.length).toBe(countTilesForBbox(worldBbox, 0, 1));

    // Direct duplicate tile coordinates passed to buildPmtilesV3 are rejected
    const samplePng = makePngFixture({ r: 128, g: 1, b: 2 });
    expect(() =>
      buildPmtilesV3(
        [
          { z: 0, x: 0, y: 0, data: samplePng },
          { z: 0, x: 0, y: 0, data: samplePng },
        ],
        { name: 'world-dem-z1', bbox: worldBbox, minzoom: 0, maxzoom: 0 },
      ),
    ).toThrow(/duplicate tile coordinate 0\/0\/0/i);

    // Pack z0..1 world archive and test it through the real pmtiles.Protocol
    const archive = buildPmtilesV3(
      z01Coords.map((c) => ({ ...c, data: samplePng })),
      { name: 'world-dem-z1', bbox: worldBbox, minzoom: 0, maxzoom: 1 },
    );
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const protocol = new Protocol();
      const key = '/assets/tiles/world-dem-z1.pmtiles';
      protocol.add(new PMTiles(new BufferSource(archive, key)));
      const handler = createPmtilesProtocolHandler(protocol);

      const tileJsonRes = await handler(
        { url: `pmtiles://${key}`, type: 'json' },
        new AbortController(),
      );
      expect(errSpy).not.toHaveBeenCalled();
      const tileJson = tileJsonRes.data as {
        minzoom: number;
        maxzoom: number;
        bounds: [number, number, number, number];
      };
      expect(tileJson.minzoom).toBe(0);
      expect(tileJson.maxzoom).toBe(1);
      expect(tileJson.bounds[0]).toBeLessThan(tileJson.bounds[2]);
      expect(tileJson.bounds[1]).toBeLessThan(tileJson.bounds[3]);

      const z0Res = await handler(
        { url: `pmtiles://${key}/0/0/0`, type: 'image' },
        new AbortController(),
      );
      expect(Buffer.from(z0Res.data as Uint8Array)).toEqual(samplePng);
    } finally {
      errSpy.mockRestore();
    }
  });

  it('encodes varints cleanly across 53-bit safe integers', () => {
    expect(encodeVarint(0)).toEqual([0]);
    expect(encodeVarint(127)).toEqual([127]);
    expect(encodeVarint(128)).toEqual([0x80, 0x01]);
    // Large Hilbert tile ID (> 2^32) must not truncate via 32-bit bitwise ops
    const big = 5_000_000_000;
    const enc = encodeVarint(big);
    let decoded = 0;
    let mult = 1;
    for (const b of enc) {
      decoded += (b & 0x7f) * mult;
      mult *= 128;
    }
    expect(decoded).toBe(big);
  });

  it('packs deduplicated PNG DEM tiles into a spec-valid PMTiles v3 archive readable by pmtiles v4', async () => {
    const oceanPng = makePngFixture({ r: 128, g: 0, b: 0 });
    const peakPng = makePngFixture({ r: 131, g: 120, b: 0 });
    const ridgePng = makePngFixture({ r: 130, g: 64, b: 12 });

    const inputTiles = [
      { z: 6, x: 3, y: 27, data: oceanPng },
      { z: 7, x: 7, y: 55, data: oceanPng },
      { z: 7, x: 8, y: 55, data: peakPng },
      { z: 7, x: 7, y: 56, data: oceanPng },
      { z: 7, x: 8, y: 56, data: ridgePng },
    ];

    const archive = buildPmtilesV3(inputTiles, {
      name: 'oahu-dem-z12',
      bbox: [-158.35, 21.2, -157.6, 21.75],
      minzoom: 6,
      maxzoom: 7,
      encoding: 'terrarium',
    });

    // Header bytes match what runtime probeTerrainArchive checks (PMTiles v3, PNG, >0 tiles)
    expect(archive.subarray(0, 7).toString('ascii')).toBe('PMTiles');
    expect(archive[7]).toBe(3);
    expect(archive[99]).toBe(TileType.Png);
    expect(archive.readBigUInt64LE(72)).toBe(5n);

    // Real pmtiles v4 reader must decode header, metadata, and every tile verbatim
    const reader = new PMTiles(new BufferSource(archive));
    const header = await reader.getHeader();
    expect(header.tileType).toBe(TileType.Png);
    expect(header.minZoom).toBe(6);
    expect(header.maxZoom).toBe(7);
    expect(header.numAddressedTiles).toBe(5);
    // Three identical ocean tiles deduplicated to a single stored blob -> 3 unique blobs
    expect(header.numTileContents).toBe(3);

    const meta = (await reader.getMetadata()) as Record<string, string>;
    expect(meta['name']).toBe('oahu-dem-z12');
    expect(meta['encoding']).toBe('terrarium');
    expect(meta['format']).toBe('png');

    for (const t of inputTiles) {
      const got = await reader.getZxy(t.z, t.x, t.y);
      expect(got).toBeDefined();
      expect(Buffer.from(got!.data)).toEqual(t.data);
    }
    expect(await reader.getZxy(7, 0, 0)).toBeUndefined();
  });

  it('splits into leaf directories when root exceeds the initial 16 KiB range budget', async () => {
    const tiles = tilesForBbox([5.25, 50.45, 5.95, 50.85], 8, 10).map((c, i) => ({
      ...c,
      data: makePngFixture({ r: 128 + (i % 16), g: (i * 7) % 256, b: (c.x + c.y) % 256 }),
    }));
    expect(tiles.length).toBeGreaterThan(10);

    const archive = buildPmtilesV3(tiles, {
      name: 'liege-meuse-dem-z12',
      bbox: [5.25, 50.45, 5.95, 50.85],
      minzoom: 8,
      maxzoom: 10,
      maxHeaderAndRootBytes: 180,
      leafSize: 3,
    });

    const reader = new PMTiles(new BufferSource(archive));
    const header = await reader.getHeader();
    expect(header.leafDirectoryLength).toBeGreaterThan(0);
    expect(header.numAddressedTiles).toBe(tiles.length);

    for (const t of tiles) {
      const got = await reader.getZxy(t.z, t.x, t.y);
      expect(got, `${t.z}/${t.x}/${t.y}`).toBeDefined();
      expect(Buffer.from(got!.data)).toEqual(t.data);
    }
  });

  it('fetches complete tiles with mocked HTTP source and builds from a complete local --source-dir', async () => {
    const target = {
      name: 'oahu-dem-z12',
      bbox: [-158.35, 21.2, -157.6, 21.75] as [number, number, number, number],
      minzoom: 6,
      maxzoom: 7,
      encoding: 'terrarium' as const,
      serves: 'Oahu test',
    };
    const coords = tilesForBbox(target.bbox, target.minzoom, target.maxzoom);
    const pngBytes = makePngFixture({ r: 128, g: 10, b: 20 });

    // 1. Mocked HTTP fetch with complete coverage packs every requested tile
    const fetchMock = vi.fn(async () => {
      return new Response(new Uint8Array(pngBytes), {
        status: 200,
        headers: { 'content-type': 'image/png' },
      });
    });

    const { buffer, stats } = await fetchTerrainArchive(target, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      concurrency: 2,
    });
    expect(stats.requested).toBe(coords.length);
    expect(stats.missing).toBe(0);
    expect(stats.fetched).toBe(coords.length);
    expect(stats.uniqueBlobs).toBe(1);
    expect(buffer.subarray(0, 7).toString('ascii')).toBe('PMTiles');
    expect(buffer[7]).toBe(3);
    expect(buffer[99]).toBe(TileType.Png);
    expect(buffer.readBigUInt64LE(72)).toBe(BigInt(coords.length));

    // 2. Offline local --source-dir build with complete coverage
    const dir = mkdtempSync(join(tmpdir(), 'sandtable-dem-'));
    try {
      const expectedByKey = new Map<string, Buffer>();
      for (let i = 0; i < coords.length; i++) {
        const c = coords[i]!;
        const sub = join(dir, String(c.z), String(c.x));
        mkdirSync(sub, { recursive: true });
        const tilePng = makePngFixture({ r: 128, g: i % 256, b: c.z });
        expectedByKey.set(`${c.z}/${c.x}/${c.y}`, tilePng);
        writeFileSync(join(sub, `${c.y}.png`), tilePng);
      }
      const local = await fetchTerrainArchive(target, { sourceDir: dir });
      expect(local.stats.fetched).toBe(coords.length);
      expect(local.stats.missing).toBe(0);
      const reader = new PMTiles(new BufferSource(local.buffer));
      const sample = coords[0]!;
      const got = await reader.getZxy(sample.z, sample.x, sample.y);
      expect(Buffer.from(got!.data)).toEqual(
        expectedByKey.get(`${sample.z}/${sample.x}/${sample.y}`),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects incomplete archives (HTTP 404 or missing local tile) before writing or uploading and settles partial archives cleanly through MapLibre runtime loading', async () => {
    const target = {
      name: 'oahu-dem-z12',
      bbox: [-158.35, 21.2, -157.6, 21.75] as [number, number, number, number],
      minzoom: 6,
      maxzoom: 7,
      encoding: 'terrarium' as const,
      serves: 'Oahu incomplete archive test',
    };
    const coords = tilesForBbox(target.bbox, target.minzoom, target.maxzoom);
    expect(coords.length).toBeGreaterThan(1);
    const missingCoord = coords[0]!;
    const presentCoord = coords[1]!;
    const pngBytes = makePngFixture({ r: 128, g: 10, b: 20 });

    // 1. HTTP 404 for a single tile rejects before building, writing, or uploading
    const partialHttp = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith(`/${missingCoord.z}/${missingCoord.x}/${missingCoord.y}.png`)) {
        return new Response(null, { status: 404 });
      }
      return new Response(new Uint8Array(pngBytes), {
        status: 200,
        headers: { 'content-type': 'image/png' },
      });
    });

    await expect(
      fetchTerrainArchive(target, {
        fetchImpl: partialHttp as unknown as typeof fetch,
        concurrency: 2,
      }),
    ).rejects.toThrow(
      new RegExp(
        `refusing to build incomplete terrain archive.*missing 1/${coords.length}.*${missingCoord.z}/${missingCoord.x}/${missingCoord.y}`,
        'i',
      ),
    );

    const workDir = mkdtempSync(join(tmpdir(), 'sandtable-dem-incomplete-'));
    const partialDir = join(workDir, 'partial-tiles');
    const newOutPath = join(workDir, 'new-oahu-dem-z12.pmtiles');
    const existingOutPath = join(workDir, 'existing-oahu-dem-z12.pmtiles');
    const sentinel = Buffer.from('existing-complete-archive');
    writeFileSync(existingOutPath, sentinel);

    const uploadMock = vi.fn();
    try {
      // Populate every tile except `missingCoord`
      for (const c of coords) {
        if (c.z === missingCoord.z && c.x === missingCoord.x && c.y === missingCoord.y) continue;
        const sub = join(partialDir, String(c.z), String(c.x));
        mkdirSync(sub, { recursive: true });
        writeFileSync(join(sub, `${c.y}.png`), pngBytes);
      }

      // 2. Partial --source-dir rejects in fetchTerrainArchive
      await expect(fetchTerrainArchive(target, { sourceDir: partialDir })).rejects.toThrow(
        new RegExp(`refusing to build incomplete terrain archive.*missing 1/${coords.length}`, 'i'),
      );

      // 3. CLI with --upload rejects partial HTTP and partial --source-dir without writing, overwriting, or uploading
      await expect(
        runTerrainCli(
          ['oahu-dem-z12', '--minzoom=6', '--maxzoom=7', `--out=${newOutPath}`, '--upload'],
          {
            fetchImpl: partialHttp as unknown as typeof fetch,
            manifest: smallOahuManifest(7),
            uploadImpl: uploadMock,
            log: vi.fn(),
          },
        ),
      ).rejects.toThrow(/refusing to build incomplete terrain archive/i);
      expect(existsSync(newOutPath)).toBe(false);
      expect(uploadMock).not.toHaveBeenCalled();

      await expect(
        runTerrainCli(
          [
            'oahu-dem-z12',
            '--minzoom=6',
            '--maxzoom=7',
            `--source-dir=${partialDir}`,
            `--out=${existingOutPath}`,
            '--upload',
          ],
          {
            manifest: smallOahuManifest(7),
            uploadImpl: uploadMock,
            log: vi.fn(),
          },
        ),
      ).rejects.toThrow(/refusing to build incomplete terrain archive/i);
      expect(readFileSync(existingOutPath)).toEqual(sentinel);
      expect(uploadMock).not.toHaveBeenCalled();
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }

    // 4. Runtime loading regression: a partially populated PMTiles archive loaded
    //    through our wrapped PMTiles protocol and the installed MapLibre
    //    RasterDEMTileSource.loadTile / ImageRequest pipeline must settle with an
    //    error on the absent coordinate instead of hanging indefinitely on null data.
    const partialArchive = buildPmtilesV3(
      coords
        .filter(
          (c) => !(c.z === missingCoord.z && c.x === missingCoord.x && c.y === missingCoord.y),
        )
        .map((c) => ({ ...c, data: pngBytes })),
      {
        name: target.name,
        bbox: target.bbox,
        minzoom: target.minzoom,
        maxzoom: target.maxzoom,
      },
    );

    const archiveKey = '/assets/tiles/oahu-dem-z12.pmtiles';
    const protocol = new Protocol();
    protocol.add(new PMTiles(new BufferSource(partialArchive, archiveKey)));
    const handler = createPmtilesProtocolHandler(protocol);

    // Upstream pmtiles returns `{ data: null }` for absent raster tiles (which hangs MapLibre 6)
    const rawMissing = await protocol.tile(
      {
        url: `pmtiles://${archiveKey}/${missingCoord.z}/${missingCoord.x}/${missingCoord.y}`,
        type: 'image',
      },
      new AbortController(),
    );
    expect(rawMissing.data).toBeNull();

    // Present tile still returns exact PNG bytes through the wrapped handler
    const wrappedPresent = await handler(
      {
        url: `pmtiles://${archiveKey}/${presentCoord.z}/${presentCoord.x}/${presentCoord.y}`,
        type: 'image',
      },
      new AbortController(),
    );
    expect(Buffer.from(wrappedPresent.data as Uint8Array)).toEqual(pngBytes);

    // Exercise the actual installed MapLibre RasterDEMTileSource.loadTile -> ImageRequest.getImage path
    addProtocol('pmtiles', handler);
    try {
      const source = new RasterDEMTileSource(
        'terrain-dem',
        {
          type: 'raster-dem',
          tiles: [`pmtiles://${archiveKey}/{z}/{x}/{y}`],
          tileSize: 256,
          encoding: 'terrarium',
        },
        {} as ConstructorParameters<typeof RasterDEMTileSource>[2],
        {} as ConstructorParameters<typeof RasterDEMTileSource>[3],
      );
      source.tiles = [`pmtiles://${archiveKey}/{z}/{x}/{y}`];
      (source as unknown as { map: unknown }).map = {
        getPixelRatio: () => 1,
        _refreshExpiredTiles: false,
        _requestManager: {
          transformRequest: async (url: string) => ({ url }),
        },
      };

      const fakeTile = {
        tileID: {
          canonical: {
            z: missingCoord.z,
            x: missingCoord.x,
            y: missingCoord.y,
            url: () =>
              `pmtiles://${archiveKey}/${missingCoord.z}/${missingCoord.x}/${missingCoord.y}`,
          },
          overscaledZ: missingCoord.z,
          wrap: 0,
          key: 'missing-tile',
        },
        aborted: false,
        state: 'loading',
      };

      const settled = await Promise.race([
        source
          .loadTile(fakeTile as unknown as Parameters<RasterDEMTileSource['loadTile']>[0])
          .then(() => ({ status: 'resolved' as const }))
          .catch((err: unknown) => ({ status: 'rejected' as const, err })),
        new Promise<{ status: 'timeout' }>((resolve) =>
          setTimeout(() => resolve({ status: 'timeout' }), 1000),
        ),
      ]);

      expect(settled.status).toBe('rejected');
      expect((settled as { err: Error }).err.message).toMatch(
        /missing raster tile in pmtiles archive/i,
      );
      expect(fakeTile.state).toBe('errored');
    } finally {
      removeProtocol('pmtiles');
    }
  });

  it('restricts extraction and manifest validation to Terrarium encoding', () => {
    expect(parseTerrainEncoding(undefined)).toBe('terrarium');
    expect(parseTerrainEncoding('terrarium')).toBe('terrarium');
    expect(() => parseTerrainEncoding('mapbox')).toThrow(/only "terrarium"/i);

    const manifest = readTerrainManifest();
    const badManifest = {
      ...manifest,
      encoding: 'mapbox' as unknown as 'terrarium',
      entries: manifest.entries.map((e, i) =>
        i === 0 ? { ...e, encoding: 'mapbox' as unknown as 'terrarium' } : e,
      ),
    };
    const errors = validateTerrainManifest(badManifest);
    expect(errors.some((e) => e.includes('manifest encoding "mapbox"'))).toBe(true);
    expect(errors.some((e) => e.includes('unsupported encoding "mapbox"'))).toBe(true);
  });

  it('bounds uploadArchive with a finite timeout and wraps upload failures cleanly', () => {
    const execOk = vi.fn();
    uploadArchive('/tmp/oahu-dem-z12.pmtiles', 'oahu-dem-z12', 'test-bucket', 'test-profile', {
      execImpl: execOk as unknown as typeof execFileSync,
    });
    expect(execOk).toHaveBeenCalledWith(
      'aws',
      expect.arrayContaining([
        's3',
        'cp',
        '/tmp/oahu-dem-z12.pmtiles',
        's3://test-bucket/tiles/oahu-dem-z12.pmtiles',
      ]),
      expect.objectContaining({
        timeout: DEFAULT_UPLOAD_TIMEOUT_MS,
        env: expect.objectContaining({ AWS_PROFILE: 'test-profile' }),
      }),
    );

    expect(() =>
      uploadArchive('/tmp/oahu-dem-z12.pmtiles', 'oahu-dem-z12', 'test-bucket', 'test-profile', {
        timeoutMs: 0,
        execImpl: execOk as unknown as typeof execFileSync,
      }),
    ).toThrow(/invalid upload timeoutMs/i);

    const execTimeout = vi.fn(() => {
      const err = new Error('spawnSync aws ETIMEDOUT') as NodeJS.ErrnoException;
      err.code = 'ETIMEDOUT';
      throw err;
    });
    expect(() =>
      uploadArchive('/tmp/oahu-dem-z12.pmtiles', 'oahu-dem-z12', 'test-bucket', 'test-profile', {
        timeoutMs: 2500,
        execImpl: execTimeout as unknown as typeof execFileSync,
      }),
    ).toThrow(/timed out after 2500ms/);

    const execExitFail = vi.fn(() => {
      const err = new Error('Command failed') as NodeJS.ErrnoException & { status?: number };
      err.status = 1;
      throw err;
    });
    expect(() =>
      uploadArchive('/tmp/oahu-dem-z12.pmtiles', 'oahu-dem-z12', 'test-bucket', 'test-profile', {
        execImpl: execExitFail as unknown as typeof execFileSync,
      }),
    ).toThrow(/upload to s3:\/\/test-bucket\/tiles\/oahu-dem-z12\.pmtiles failed \(exit code 1\)/);
  });

  it('never uploads over a basemap, an unlisted name, or a listed archive at another extent', async () => {
    const basemaps = (
      JSON.parse(readFileSync('content/shared/geo/tiles/manifest.json', 'utf8')) as {
        entries: { name: string }[];
      }
    ).entries.map((e) => e.name);
    expect(basemaps).toContain('central-europe-z10');
    const manifest = readTerrainManifest();
    const execMock = vi.fn();
    const deps = {
      fetchImpl: vi.fn() as unknown as typeof fetch,
      uploadImpl: vi.fn(),
      log: vi.fn(),
    };
    const extent = ['--bbox=-158.35,21.2,-157.6,21.75', '--minzoom=6', '--maxzoom=6'];

    for (const name of [...basemaps, 'custom-dem', 'custom-dem-z12']) {
      expect(() => assertUploadableTerrainArchive(name), name).toThrow(/refusing to upload/i);
      expect(
        () =>
          uploadArchive('/tmp/x.pmtiles', name, 'bucket', 'profile', {
            execImpl: execMock as unknown as typeof execFileSync,
          }),
        name,
      ).toThrow(/refusing to upload/i);
      for (const extra of [[], ['--dry-run']]) {
        await expect(
          runTerrainCli([name, ...extent, '--upload', ...extra], deps),
          name,
        ).rejects.toThrow(/refusing to upload/i);
      }
    }

    // A manifest edit cannot make a basemap uploadable, and `--check` reports it.
    const hijacked = {
      ...manifest,
      entries: manifest.entries.map((e, i) => (i === 0 ? { ...e, name: 'central-europe-z10' } : e)),
    };
    await expect(
      runTerrainCli(['central-europe-z10', '--upload'], { ...deps, manifest: hijacked }),
    ).rejects.toThrow(/refusing to upload/i);
    expect(validateTerrainManifest(hijacked).join()).toMatch(/stay clear of basemaps/);

    // A cropped or shallower build must not replace the full production archive.
    for (const override of ['--bbox=-158.1,21.3,-157.9,21.4', '--minzoom=7', '--maxzoom=11']) {
      await expect(
        runTerrainCli(['oahu-dem-z12', override, '--upload'], deps),
        override,
      ).rejects.toThrow(/extent that differs/i);
    }
    expect(deps.fetchImpl).not.toHaveBeenCalled();
    expect(deps.uploadImpl).not.toHaveBeenCalled();
    expect(execMock).not.toHaveBeenCalled();
  });

  it('uploads a listed archive built at its manifest extent and embeds the manifest credit', async () => {
    const workDir = mkdtempSync(join(tmpdir(), 'sandtable-dem-upload-'));
    const outPath = join(workDir, 'oahu.pmtiles');
    const manifest = smallOahuManifest(6);
    const png = makePngFixture();
    const uploadMock = vi.fn();
    try {
      await expect(
        runTerrainCli(['oahu-dem-z12', `--out=${outPath}`, '--upload'], {
          manifest,
          fetchImpl: (async () => new Response(new Uint8Array(png))) as unknown as typeof fetch,
          uploadImpl: uploadMock,
          log: vi.fn(),
        }),
      ).resolves.toBe(0);
      expect(uploadMock).toHaveBeenCalledTimes(1);
      expect(uploadMock.mock.calls[0]!.slice(0, 2)).toEqual([outPath, 'oahu-dem-z12']);
      const reader = new PMTiles(new BufferSource(readFileSync(outPath)));
      expect(await reader.getMetadata()).toMatchObject({ attribution: manifest.attribution });
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });

  it('rejects zero fetched tiles (nonexistent/empty --source-dir or all-404 HTTP) before writing or uploading', async () => {
    const target = {
      name: 'oahu-dem-z12',
      bbox: [-158.35, 21.2, -157.6, 21.75] as [number, number, number, number],
      minzoom: 6,
      maxzoom: 7,
      encoding: 'terrarium' as const,
      serves: 'Oahu test',
    };

    // 1. Direct empty archive build is rejected
    expect(() =>
      buildPmtilesV3([], {
        name: target.name,
        bbox: target.bbox,
        minzoom: target.minzoom,
        maxzoom: target.maxzoom,
      }),
    ).toThrow(/cannot build empty PMTiles archive/i);

    const workDir = mkdtempSync(join(tmpdir(), 'sandtable-dem-empty-'));
    const emptyDir = join(workDir, 'empty-tiles');
    const missingDir = join(workDir, 'does-not-exist');
    const outPath = join(workDir, 'oahu-dem-z12.pmtiles');
    const sentinel = Buffer.from('existing-working-archive');
    mkdirSync(emptyDir, { recursive: true });

    try {
      // 2. Nonexistent --source-dir rejects immediately
      await expect(fetchTerrainArchive(target, { sourceDir: missingDir })).rejects.toThrow(
        /does not exist or is not a directory/i,
      );

      // 3. Existing empty --source-dir rejects with 0 fetched tiles
      await expect(fetchTerrainArchive(target, { sourceDir: emptyDir })).rejects.toThrow(
        /refusing to build empty terrain archive.*0\//i,
      );

      // 4. All-404 HTTP source rejects with 0 fetched tiles
      const all404 = vi.fn(async () => new Response(null, { status: 404 }));
      await expect(
        fetchTerrainArchive(target, { fetchImpl: all404 as unknown as typeof fetch }),
      ).rejects.toThrow(/refusing to build empty terrain archive.*0\//i);

      // 5. CLI path with --upload neither writes a new file nor overwrites an existing archive nor calls upload
      const uploadMock = vi.fn();
      const logMock = vi.fn();

      await expect(
        runTerrainCli(
          [
            'oahu-dem-z12',
            '--minzoom',
            '6',
            '--maxzoom',
            '7',
            '--source-dir',
            missingDir,
            '--out',
            outPath,
            '--upload',
          ],
          { manifest: smallOahuManifest(7), uploadImpl: uploadMock, log: logMock },
        ),
      ).rejects.toThrow(/does not exist or is not a directory/i);
      expect(existsSync(outPath)).toBe(false);
      expect(uploadMock).not.toHaveBeenCalled();

      // Pre-populate an existing working archive at a separate path and verify empty --source-dir leaves it untouched
      const existingOutPath = join(workDir, 'existing-oahu-dem-z12.pmtiles');
      writeFileSync(existingOutPath, sentinel);
      await expect(
        runTerrainCli(
          [
            'oahu-dem-z12',
            '--minzoom',
            '6',
            '--maxzoom',
            '7',
            '--source-dir',
            emptyDir,
            '--out',
            existingOutPath,
            '--upload',
          ],
          { manifest: smallOahuManifest(7), uploadImpl: uploadMock, log: logMock },
        ),
      ).rejects.toThrow(/refusing to build empty terrain archive.*0\//i);
      expect(readFileSync(existingOutPath)).toEqual(sentinel);
      expect(uploadMock).not.toHaveBeenCalled();
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });

  it('rejects non-finite, out-of-range, inverted, or oversized zoom ranges before counting or allocating tiles', async () => {
    expect(parseZoom(String(MIN_TERRAIN_ZOOM))).toBe(MIN_TERRAIN_ZOOM);
    expect(parseZoom(String(MAX_TERRAIN_ZOOM))).toBe(MAX_TERRAIN_ZOOM);
    for (const bad of [
      '',
      '   ',
      'Infinity',
      '-Infinity',
      'NaN',
      '-1',
      '16',
      '999',
      '10.5',
      'z8',
    ]) {
      expect(() => parseZoom(bad, '--maxzoom')).toThrow(RangeError);
    }
    expect(() => validateZoomRange(10, 5)).toThrow(/minzoom must be <= maxzoom/i);
    expect(() => lonLatToTile(0, 0, Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => lonLatToTile(0, 0, MAX_TERRAIN_ZOOM + 1)).toThrow(RangeError);

    const oahuBbox: [number, number, number, number] = [-158.35, 21.2, -157.6, 21.75];
    expect(() => countTilesForBbox(oahuBbox, 6, Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => countTilesForBbox(oahuBbox, 6, 99)).toThrow(RangeError);
    expect(() => countTilesForBbox(oahuBbox, 9, 6)).toThrow(RangeError);
    expect(() => tilesForBbox(oahuBbox, 6, Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => tilesForBbox(oahuBbox, 6, 16)).toThrow(RangeError);

    // Oversized finite tile request within z0..15 must reject BEFORE allocating the tile list
    const worldBbox: [number, number, number, number] = [-180, -85, 180, 85];
    expect(countTilesForBbox(worldBbox, 0, MAX_TERRAIN_ZOOM)).toBeGreaterThan(MAX_TERRAIN_TILES);
    expect(() => tilesForBbox(worldBbox, 0, MAX_TERRAIN_ZOOM)).toThrow(/exceeds limit/i);

    const fetchMock = vi.fn();
    const uploadMock = vi.fn();
    const cliCases: string[][] = [
      ['oahu-dem-z12', '--maxzoom', 'Infinity', '--dry-run'],
      ['oahu-dem-z12', '--minzoom', '-Infinity', '--dry-run'],
      ['oahu-dem-z12', '--maxzoom', 'NaN', '--dry-run'],
      ['oahu-dem-z12', '--maxzoom', '16', '--dry-run'],
      ['oahu-dem-z12', '--minzoom', '-1', '--dry-run'],
      ['oahu-dem-z12', '--maxzoom', '10.5', '--dry-run'],
      ['oahu-dem-z12', '--minzoom', '10', '--maxzoom', '8', '--dry-run'],
      ['oahu-dem-z12', '--maxzoom'],
      ['oahu-dem-z12', '--minzoom'],
      ['oahu-dem-z12', '--minzoom', '6', '--maxzoom', '7', '--concurrency', '0'],
      ['custom-world', '--bbox', '-180,-85,180,85', '--minzoom', '0', '--maxzoom', '15'],
    ];
    for (const argv of cliCases) {
      await expect(
        runTerrainCli(argv, {
          fetchImpl: fetchMock as unknown as typeof fetch,
          uploadImpl: uploadMock,
          log: vi.fn(),
        }),
      ).rejects.toThrow(RangeError);
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(uploadMock).not.toHaveBeenCalled();
  });

  it('validates genuine PNG DEM payloads and rejects HTML error pages, corrupt files, and wrong dimensions', async () => {
    // Genuine 256x256 RGB, RGBA, and indexed PNG fixtures pass validation
    expect(validatePngTile(makePngFixture({ colorType: 2 }))).toEqual({
      width: 256,
      height: 256,
      bitDepth: 8,
      colorType: 2,
    });
    expect(validatePngTile(makePngFixture({ colorType: 6 }))).toEqual({
      width: 256,
      height: 256,
      bitDepth: 8,
      colorType: 6,
    });
    expect(validatePngTile(makePngFixture({ colorType: 3 }))).toEqual({
      width: 256,
      height: 256,
      bitDepth: 8,
      colorType: 3,
    });

    // Malformed payloads fail validatePngTile cleanly
    const htmlPage = Buffer.from(
      '<!doctype html><html><body>503 Service Unavailable</body></html>',
    );
    expect(() => validatePngTile(htmlPage)).toThrow(/PNG signature/i);
    expect(() => validatePngTile(Buffer.alloc(0))).toThrow(/PNG signature/i);
    expect(() => validatePngTile(makePngFixture({ width: 128, height: 128 }))).toThrow(
      /expected 256x256 tile, got 128x128/i,
    );
    expect(() => validatePngTile(makePngFixture({ width: 512, height: 512 }))).toThrow(
      /expected 256x256 tile, got 512x512/i,
    );

    const validPng = makePngFixture();
    // Truncated PNG
    expect(() => validatePngTile(validPng.subarray(0, validPng.byteLength - 10))).toThrow(
      /truncated|missing required/i,
    );
    // Single-bit corruption -> CRC mismatch
    const flipped = Buffer.from(validPng);
    flipped[20] ^= 0xff;
    expect(() => validatePngTile(flipped)).toThrow(/CRC mismatch/i);
    // Valid PNG framing & CRCs but corrupt zlib payload inside IDAT
    const ihdrChunk = validPng.subarray(8, 33);
    const badIdatPng = Buffer.concat([
      validPng.subarray(0, 8),
      ihdrChunk,
      pngChunk('IDAT', Buffer.from('not-valid-zlib-data')),
      pngChunk('IEND', Buffer.alloc(0)),
    ]);
    expect(() => validatePngTile(badIdatPng)).toThrow(/corrupt PNG IDAT zlib stream/i);

    const target = {
      name: 'oahu-dem-z12',
      bbox: [-158.35, 21.2, -157.6, 21.75] as [number, number, number, number],
      minzoom: 6,
      maxzoom: 6,
      encoding: 'terrarium' as const,
      serves: 'Oahu validation test',
    };
    const coords = tilesForBbox(target.bbox, target.minzoom, target.maxzoom);

    // 1. HTTP 200 HTML error page must reject rather than package an unreadable archive
    const htmlFetch = vi.fn(
      async () => new Response(htmlPage, { status: 200, headers: { 'content-type': 'text/html' } }),
    );
    await expect(
      fetchTerrainArchive(target, { fetchImpl: htmlFetch as unknown as typeof fetch }),
    ).rejects.toThrow(/invalid PNG DEM tile/i);

    // 2. HTTP 200 empty body must reject rather than silently skipping or packaging
    const emptyFetch = vi.fn(async () => new Response(new Uint8Array(0), { status: 200 }));
    await expect(
      fetchTerrainArchive(target, { fetchImpl: emptyFetch as unknown as typeof fetch }),
    ).rejects.toThrow(/invalid PNG DEM tile/i);

    // 3. HTTP 200 genuine PNG with wrong tile dimensions (128x128) must reject
    const wrongSizePng = makePngFixture({ width: 128, height: 128 });
    const wrongSizeFetch = vi.fn(
      async () => new Response(new Uint8Array(wrongSizePng), { status: 200 }),
    );
    await expect(
      fetchTerrainArchive(target, { fetchImpl: wrongSizeFetch as unknown as typeof fetch }),
    ).rejects.toThrow(/expected 256x256 tile, got 128x128/i);

    // 4. Local --source-dir with a corrupt tile rejects and CLI neither writes nor uploads
    const workDir = mkdtempSync(join(tmpdir(), 'sandtable-dem-corrupt-'));
    const tileDir = join(workDir, 'tiles');
    const outPath = join(workDir, 'oahu-dem-z12.pmtiles');
    const uploadMock = vi.fn();
    try {
      const c = coords[0]!;
      const sub = join(tileDir, String(c.z), String(c.x));
      mkdirSync(sub, { recursive: true });
      writeFileSync(join(sub, `${c.y}.png`), badIdatPng);

      await expect(fetchTerrainArchive(target, { sourceDir: tileDir })).rejects.toThrow(
        /corrupt PNG IDAT zlib stream/i,
      );
      await expect(
        runTerrainCli(
          [
            'oahu-dem-z12',
            '--minzoom',
            '6',
            '--maxzoom',
            '6',
            '--source-dir',
            tileDir,
            '--out',
            outPath,
            '--upload',
          ],
          { manifest: smallOahuManifest(6), uploadImpl: uploadMock, log: vi.fn() },
        ),
      ).rejects.toThrow(/corrupt PNG IDAT zlib stream/i);
      expect(existsSync(outPath)).toBe(false);
      expect(uploadMock).not.toHaveBeenCalled();
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });

  it('supports --flag=value syntax for offline --source-dir builds and rejects unknown/malformed flags with zero fetch calls', async () => {
    const target = {
      name: 'oahu-dem-z12',
      bbox: [-158.35, 21.2, -157.6, 21.75] as [number, number, number, number],
      minzoom: 6,
      maxzoom: 6,
      encoding: 'terrarium' as const,
      serves: 'Oahu CLI = syntax test',
    };
    const coords = tilesForBbox(target.bbox, target.minzoom, target.maxzoom);

    const workDir = mkdtempSync(join(tmpdir(), 'sandtable-dem-cli-'));
    const tileDir = join(workDir, 'offline-tiles');
    const missingDir = join(workDir, 'missing-tiles');
    const outPath = join(workDir, 'oahu-inline.pmtiles');

    const fetchMock = vi.fn(async () => {
      throw new Error('fetch should never be called for offline or invalid CLI invocations');
    });
    const uploadMock = vi.fn();
    const logMock = vi.fn();

    try {
      for (const c of coords) {
        const sub = join(tileDir, String(c.z), String(c.x));
        mkdirSync(sub, { recursive: true });
        writeFileSync(join(sub, `${c.y}.png`), makePngFixture({ r: 129, g: 32, b: 16 }));
      }

      // 1. `--source-dir=<dir>` and inline `--flag=value` options build completely offline with zero fetch calls
      const exitCode = await runTerrainCli(
        [
          `--out=${outPath}`,
          `--source-dir=${tileDir}`,
          '--minzoom=6',
          '--maxzoom=6',
          '--concurrency=2',
          '--encoding=terrarium',
          'oahu-dem-z12',
        ],
        {
          fetchImpl: fetchMock as unknown as typeof fetch,
          uploadImpl: uploadMock,
          log: logMock,
        },
      );
      expect(exitCode).toBe(0);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(uploadMock).not.toHaveBeenCalled();

      const built = readFileSync(outPath);
      const reader = new PMTiles(new BufferSource(built));
      const header = await reader.getHeader();
      expect(header.tileType).toBe(TileType.Png);
      expect(header.numAddressedTiles).toBe(coords.length);

      // 2. `--source-dir=<missing>` with `--upload` rejects without falling back to AWS fetch or uploading
      await expect(
        runTerrainCli(
          ['oahu-dem-z12', '--minzoom=6', '--maxzoom=6', `--source-dir=${missingDir}`, '--upload'],
          {
            manifest: smallOahuManifest(6),
            fetchImpl: fetchMock as unknown as typeof fetch,
            uploadImpl: uploadMock,
            log: logMock,
          },
        ),
      ).rejects.toThrow(/does not exist or is not a directory/i);

      // 3. Unknown, misspelled, empty, duplicate, or mutually exclusive flags reject before any network activity
      const invalidInvocations: [string[], RegExp][] = [
        [['oahu-dem-z12', `--source_dir=${tileDir}`, '--upload'], /unknown flag: --source_dir/i],
        [['oahu-dem-z12', '--sourcedir', tileDir], /unknown flag: --sourcedir/i],
        [['oahu-dem-z12', '--bogus'], /unknown flag: --bogus/i],
        [['oahu-dem-z12', '--source-dir='], /--source-dir requires a directory path/i],
        [['oahu-dem-z12', '--source-dir', '--upload'], /--source-dir requires a directory path/i],
        [['oahu-dem-z12', '--upload=true'], /--upload does not take a value/i],
        [['oahu-dem-z12', '--dry-run=1'], /--dry-run does not take a value/i],
        [['oahu-dem-z12', '--source-dir', tileDir, '--source-dir', tileDir], /duplicate flag/i],
        [
          [
            'oahu-dem-z12',
            `--source-dir=${tileDir}`,
            '--source-url=https://example.invalid/{z}/{x}/{y}.png',
          ],
          /cannot be used together/i,
        ],
        [['oahu-dem-z12', 'liege-meuse-dem-z12'], /unexpected positional argument/i],
        [['--check', '--bogus'], /unknown flag: --bogus/i],
      ];

      for (const [argv, pattern] of invalidInvocations) {
        expect(() => parseTerrainCliArgs(argv)).toThrow(pattern);
        await expect(
          runTerrainCli(argv, {
            fetchImpl: fetchMock as unknown as typeof fetch,
            uploadImpl: uploadMock,
            log: logMock,
          }),
        ).rejects.toThrow(pattern);
      }

      expect(fetchMock).not.toHaveBeenCalled();
      expect(uploadMock).not.toHaveBeenCalled();
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });

  it('restricts archive names to safe filename slugs and blocks TMPDIR and S3 path traversal', async () => {
    expect(TERRAIN_ARCHIVE_NAME_RE.test('oahu-dem-z12')).toBe(true);
    expect(parseTerrainArchiveName('a')).toBe('a');
    expect(parseTerrainArchiveName('custom-dem-2026')).toBe('custom-dem-2026');
    expect(parseTerrainArchiveName('a'.repeat(64))).toBe('a'.repeat(64));

    const badNames = [
      '',
      '.',
      '..',
      '../escaped',
      '../../tmp/pwn',
      '..\\escaped',
      'sub/archive',
      'sub\\archive',
      '/abs/path',
      '.hidden',
      'oahu.pmtiles',
      'oahu..dem',
      '-leading-dash',
      'trailing-dash-',
      'UpperCase',
      'has space',
      'null\0byte',
      'a'.repeat(65),
    ];

    const execMock = vi.fn();
    for (const bad of badNames) {
      expect(() => parseTerrainArchiveName(bad), bad).toThrow(/invalid terrain archive name/i);
      expect(
        () =>
          uploadArchive('/tmp/x.pmtiles', bad, 'bucket', 'profile', {
            execImpl: execMock as unknown as typeof execFileSync,
          }),
        bad,
      ).toThrow(/invalid terrain archive name/i);
    }
    expect(execMock).not.toHaveBeenCalled();

    // Manifest validation rejects non-slug archive names too
    const manifest = readTerrainManifest();
    const badManifest = {
      ...manifest,
      entries: manifest.entries.map((e, i) => (i === 0 ? { ...e, name: '../escaped' } : e)),
    };
    expect(
      validateTerrainManifest(badManifest).some((e) => e.includes('invalid archive name slug')),
    ).toBe(true);

    // buildPmtilesV3 and fetchTerrainArchive reject traversal names before touching I/O
    expect(() =>
      buildPmtilesV3([{ z: 6, x: 3, y: 27, data: makePngFixture() }], {
        name: '../escaped',
        bbox: [-158.35, 21.2, -157.6, 21.75],
        minzoom: 6,
        maxzoom: 6,
      }),
    ).toThrow(/invalid terrain archive name/i);

    const fetchMock = vi.fn(async () => {
      throw new Error('fetch should not be called for invalid archive names');
    });
    await expect(
      fetchTerrainArchive(
        {
          name: '../escaped',
          bbox: [-158.35, 21.2, -157.6, 21.75],
          minzoom: 6,
          maxzoom: 6,
          encoding: 'terrarium',
          serves: 'Traversal test',
        },
        { fetchImpl: fetchMock as unknown as typeof fetch },
      ),
    ).rejects.toThrow(/invalid terrain archive name/i);

    // End-to-end CLI check: `../sentinel` must not escape TMPDIR, overwrite a sibling file, fetch, or upload
    const parentDir = mkdtempSync(join(tmpdir(), 'sandtable-dem-traversal-'));
    const childTmpDir = join(parentDir, 'tmp');
    const tileDir = join(parentDir, 'tiles');
    const sentinelPath = join(parentDir, 'sentinel.pmtiles');
    const sentinelBytes = Buffer.from('do-not-overwrite');
    mkdirSync(childTmpDir, { recursive: true });
    writeFileSync(sentinelPath, sentinelBytes);

    const coords = tilesForBbox([-158.35, 21.2, -157.6, 21.75], 6, 6);
    for (const c of coords) {
      const sub = join(tileDir, String(c.z), String(c.x));
      mkdirSync(sub, { recursive: true });
      writeFileSync(join(sub, `${c.y}.png`), makePngFixture());
    }

    const prevTmpDir = process.env.TMPDIR;
    const uploadMock = vi.fn();
    const logMock = vi.fn();
    try {
      process.env.TMPDIR = childTmpDir;

      const traversalInvocations: string[][] = [
        [
          '../sentinel',
          '--bbox',
          '-158.35,21.2,-157.6,21.75',
          '--minzoom',
          '6',
          '--maxzoom',
          '6',
          '--dry-run',
        ],
        [
          '../sentinel',
          '--bbox',
          '-158.35,21.2,-157.6,21.75',
          '--minzoom',
          '6',
          '--maxzoom',
          '6',
          `--source-dir=${tileDir}`,
          '--upload',
        ],
        [
          '--bbox=-158.35,21.2,-157.6,21.75',
          '--minzoom=6',
          '--maxzoom=6',
          `--source-dir=${tileDir}`,
          '--',
          '../sentinel',
        ],
        [
          'nested/archive',
          '--bbox',
          '-158.35,21.2,-157.6,21.75',
          '--minzoom',
          '6',
          '--maxzoom',
          '6',
          '--dry-run',
        ],
      ];

      for (const argv of traversalInvocations) {
        expect(() => parseTerrainCliArgs(argv)).toThrow(/invalid terrain archive name/i);
        await expect(
          runTerrainCli(argv, {
            fetchImpl: fetchMock as unknown as typeof fetch,
            uploadImpl: uploadMock,
            log: logMock,
          }),
        ).rejects.toThrow(/invalid terrain archive name/i);
      }

      expect(readFileSync(sentinelPath)).toEqual(sentinelBytes);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(uploadMock).not.toHaveBeenCalled();
    } finally {
      if (prevTmpDir === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = prevTmpDir;
      rmSync(parentDir, { recursive: true, force: true });
    }
  });

  it('writes default output into a private 0700 temp directory and refuses to overwrite symlink targets', async () => {
    const workDir = mkdtempSync(join(tmpdir(), 'sandtable-dem-symlink-'));
    const fakeTmpDir = join(workDir, 'tmp');
    const tileDir = join(workDir, 'tiles');
    const victimPath = join(workDir, 'victim.txt');
    const victimBytes = Buffer.from('protected-target-do-not-overwrite');
    mkdirSync(fakeTmpDir, { recursive: true });
    writeFileSync(victimPath, victimBytes);

    const coords = tilesForBbox([-158.35, 21.2, -157.6, 21.75], 6, 6);
    for (const c of coords) {
      const sub = join(tileDir, String(c.z), String(c.x));
      mkdirSync(sub, { recursive: true });
      writeFileSync(join(sub, `${c.y}.png`), makePngFixture({ r: 128, g: 5, b: 0 }));
    }

    // 1. Pre-existing symlink at the old predictable `<TMPDIR>/<name>.pmtiles` path
    //    must never be followed or overwrite its target when `--out` is omitted.
    const predictableSymlink = join(fakeTmpDir, 'oahu-dem-z12.pmtiles');
    symlinkSync(victimPath, predictableSymlink);

    const prevTmpDir = process.env.TMPDIR;
    const logs: string[] = [];
    const uploadMock = vi.fn();
    try {
      process.env.TMPDIR = fakeTmpDir;

      const exitCode = await runTerrainCli(
        ['oahu-dem-z12', '--minzoom=6', '--maxzoom=6', `--source-dir=${tileDir}`],
        { log: (msg) => logs.push(msg), uploadImpl: uploadMock },
      );
      expect(exitCode).toBe(0);
      expect(readFileSync(victimPath)).toEqual(victimBytes);
      expect(lstatSync(predictableSymlink).isSymbolicLink()).toBe(true);

      const wroteLine = logs.find((l) => l.startsWith('✓ wrote '));
      expect(wroteLine).toBeDefined();
      const writtenPath = wroteLine!.slice('✓ wrote '.length).split(' (')[0]!;
      expect(writtenPath).not.toBe(predictableSymlink);
      expect(dirname(writtenPath)).not.toBe(fakeTmpDir);
      expect(dirname(writtenPath).startsWith(join(fakeTmpDir, 'sandtable-terrain-'))).toBe(true);
      expect(basename(writtenPath)).toBe('oahu-dem-z12.pmtiles');

      // Private temp directory (0o700) and archive file (0o600) permissions
      expect(statSync(dirname(writtenPath)).mode & 0o777).toBe(0o700);
      const writtenFd = openSync(writtenPath, 'r');
      let writtenBytes: Buffer;
      try {
        const stat = fstatSync(writtenFd);
        expect(stat.isFile()).toBe(true);
        expect(stat.mode & 0o777).toBe(0o600);
        writtenBytes = readFileSync(writtenFd);
      } finally {
        closeSync(writtenFd);
      }

      const reader = new PMTiles(new BufferSource(writtenBytes));
      expect((await reader.getHeader()).numAddressedTiles).toBe(coords.length);

      // 2. Explicit `--out` pointing to an existing symlink must reject without
      //    truncating or modifying the symlink target, and must not upload.
      const explicitSymlink = join(workDir, 'explicit-link.pmtiles');
      symlinkSync(victimPath, explicitSymlink);
      await expect(
        runTerrainCli(
          [
            'oahu-dem-z12',
            '--minzoom=6',
            '--maxzoom=6',
            `--source-dir=${tileDir}`,
            `--out=${explicitSymlink}`,
            '--upload',
          ],
          { manifest: smallOahuManifest(6), log: vi.fn(), uploadImpl: uploadMock },
        ),
      ).rejects.toThrow(/symbolic link/i);
      expect(readFileSync(victimPath)).toEqual(victimBytes);
      expect(uploadMock).not.toHaveBeenCalled();

      // 3. Explicit `--out` pointing to a dangling symlink must reject without
      //    creating the dangling target.
      const danglingTarget = join(workDir, 'dangling-target.pmtiles');
      const danglingSymlink = join(workDir, 'dangling-link.pmtiles');
      symlinkSync(danglingTarget, danglingSymlink);
      await expect(
        runTerrainCli(
          [
            'oahu-dem-z12',
            '--minzoom=6',
            '--maxzoom=6',
            `--source-dir=${tileDir}`,
            `--out=${danglingSymlink}`,
          ],
          { log: vi.fn(), uploadImpl: uploadMock },
        ),
      ).rejects.toThrow(/symbolic link/i);
      expect(existsSync(danglingTarget)).toBe(false);

      // 4. Direct helper contract: exclusive mode refuses existing files, non-exclusive updates regular files.
      const privateOut = createPrivateTerrainOutPath('oahu-dem-z12', fakeTmpDir);
      const payloadA = Buffer.from('archive-v1');
      const payloadB = Buffer.from('archive-v2-longer');
      writeTerrainArchiveFile(privateOut, payloadA, { exclusive: true });
      expect(readFileSync(privateOut)).toEqual(payloadA);
      expect(() => writeTerrainArchiveFile(privateOut, payloadB, { exclusive: true })).toThrow(
        /refusing to overwrite existing/i,
      );
      expect(readFileSync(privateOut)).toEqual(payloadA);
      writeTerrainArchiveFile(privateOut, payloadB, { exclusive: false });
      expect(readFileSync(privateOut)).toEqual(payloadB);

      // 5. A directory or a FIFO with no reader is refused, not written to or waited on.
      const fifo = join(workDir, 'pipe.pmtiles');
      execFileSync('mkfifo', [fifo]);
      for (const notAFile of [tileDir, fifo]) {
        expect(() => writeTerrainArchiveFile(notAFile, payloadA)).toThrow(/non-regular file/i);
      }
    } finally {
      if (prevTmpDir === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = prevTmpDir;
      rmSync(workDir, { recursive: true, force: true });
    }
  });

  it('places offline XYZ Terrarium tiles at exact geographic landmark coordinates and rejects TMS-inverted directories', async () => {
    /** Encode elevation (meters) into Mapzen Terrarium RGB matching `rio rgbify -b -32768 -i 0.00390625`. */
    function encodeTerrariumRgb(elevationMeters: number): [number, number, number] {
      const encoded = Math.round((elevationMeters + 32768) * 256);
      return [(encoded >> 16) & 0xff, (encoded >> 8) & 0xff, encoded & 0xff];
    }

    /** Decode pixel (0, 0) Terrarium elevation from a non-interlaced 8-bit RGB PNG tile. */
    function decodeTopLeftTerrariumElevation(png: Buffer): number {
      validatePngTile(png);
      let offset = 8;
      const idat: Buffer[] = [];
      while (offset < png.byteLength) {
        const len = png.readUInt32BE(offset);
        const type = png.subarray(offset + 4, offset + 8).toString('ascii');
        if (type === 'IDAT') idat.push(png.subarray(offset + 8, offset + 8 + len));
        offset += 12 + len;
      }
      const raw = inflateSync(Buffer.concat(idat));
      expect(raw[0]).toBe(0); // filter None
      const r = raw[1]!;
      const g = raw[2]!;
      const b = raw[3]!;
      return r * 256 + g + b / 256 - 32768;
    }

    // Known geographic landmarks (verified Web Mercator XYZ vs inverted TMS at z=10):
    // 1. Mount Kaʻala, Oahu (21.5081° N, 158.1425° W, 1225 m) -> XYZ (10, 62, 449), TMS y = 574
    const mtKaala = { lon: -158.1425, lat: 21.5081, z: 10, elevationM: 1225 };
    const mtKaalaXyz = lonLatToTile(mtKaala.lon, mtKaala.lat, mtKaala.z);
    expect(mtKaalaXyz).toEqual({ x: 62, y: 449 });
    const mtKaalaTmsY = 2 ** mtKaala.z - 1 - mtKaalaXyz.y;
    expect(mtKaalaTmsY).toBe(574);

    // 2. Fort de Loncin, Liège (50.6744° N, 5.4908° E, 179 m) -> XYZ (10, 527, 344), TMS y = 679
    const fortLoncin = { lon: 5.4908, lat: 50.6744, z: 10, elevationM: 179 };
    const fortLoncinXyz = lonLatToTile(fortLoncin.lon, fortLoncin.lat, fortLoncin.z);
    expect(fortLoncinXyz).toEqual({ x: 527, y: 344 });
    expect(2 ** fortLoncin.z - 1 - fortLoncinXyz.y).toBe(679);

    const workDir = mkdtempSync(join(tmpdir(), 'sandtable-dem-geo-fixture-'));
    const oahuXyzDir = join(workDir, 'oahu-xyz');
    const oahuTmsDir = join(workDir, 'oahu-tms');
    const liegeXyzDir = join(workDir, 'liege-xyz');
    const oahuOut = join(workDir, 'oahu-z10.pmtiles');
    const liegeOut = join(workDir, 'liege-z10.pmtiles');

    try {
      const manifest = readTerrainManifest();
      const oahuEntry = manifest.entries.find((e) => e.name === 'oahu-dem-z12')!;
      const liegeEntry = manifest.entries.find((e) => e.name === 'liege-meuse-dem-z12')!;
      const oahuCoords = tilesForBbox(oahuEntry.bbox, 10, 10);
      const liegeCoords = tilesForBbox(liegeEntry.bbox, 10, 10);

      expect(oahuCoords).toContainEqual({ z: 10, x: mtKaalaXyz.x, y: mtKaalaXyz.y });
      expect(liegeCoords).toContainEqual({ z: 10, x: fortLoncinXyz.x, y: fortLoncinXyz.y });

      const [seaR, seaG, seaB] = encodeTerrariumRgb(0);
      const [peakR, peakG, peakB] = encodeTerrariumRgb(mtKaala.elevationM);
      const [decoyR, decoyG, decoyB] = encodeTerrariumRgb(4000);
      const [fortR, fortG, fortB] = encodeTerrariumRgb(fortLoncin.elevationM);

      const seaPng = makePngFixture({ r: seaR, g: seaG, b: seaB });
      const peakPng = makePngFixture({ r: peakR, g: peakG, b: peakB });
      const decoyPng = makePngFixture({ r: decoyR, g: decoyG, b: decoyB });
      const fortPng = makePngFixture({ r: fortR, g: fortG, b: fortB });

      // Populate Oahu XYZ fixture (`gdal2tiles.py --xyz --resampling=near`) plus a TMS-row decoy
      for (const c of oahuCoords) {
        const sub = join(oahuXyzDir, String(c.z), String(c.x));
        mkdirSync(sub, { recursive: true });
        const isPeak = c.x === mtKaalaXyz.x && c.y === mtKaalaXyz.y;
        writeFileSync(join(sub, `${c.y}.png`), isPeak ? peakPng : seaPng);

        // Also populate a TMS-only directory (omitting `--xyz`) with inverted Y rows
        const tmsY = 2 ** c.z - 1 - c.y;
        const tmsSub = join(oahuTmsDir, String(c.z), String(c.x));
        mkdirSync(tmsSub, { recursive: true });
        writeFileSync(join(tmsSub, `${tmsY}.png`), isPeak ? peakPng : seaPng);
      }
      // Plant a high-elevation decoy at Mount Kaʻala's inverted TMS coordinate inside the XYZ dir
      writeFileSync(join(oahuXyzDir, '10', String(mtKaalaXyz.x), `${mtKaalaTmsY}.png`), decoyPng);

      // 1. Packing the XYZ fixture places Mount Kaʻala's 1225 m elevation at XYZ (10, 62, 449)
      const oahuCode = await runTerrainCli(
        [
          'oahu-dem-z12',
          '--minzoom=10',
          '--maxzoom=10',
          `--source-dir=${oahuXyzDir}`,
          `--out=${oahuOut}`,
        ],
        { log: vi.fn() },
      );
      expect(oahuCode).toBe(0);

      const oahuReader = new PMTiles(new BufferSource(readFileSync(oahuOut)));
      const peakTile = await oahuReader.getZxy(10, mtKaalaXyz.x, mtKaalaXyz.y);
      expect(peakTile).toBeDefined();
      expect(decodeTopLeftTerrariumElevation(Buffer.from(peakTile!.data))).toBe(mtKaala.elevationM);

      // Adjacent ocean tile remains at 0 m and the TMS decoy row is excluded
      const otherOahuCoord = oahuCoords.find((c) => c.x !== mtKaalaXyz.x || c.y !== mtKaalaXyz.y)!;
      const oceanTile = await oahuReader.getZxy(
        otherOahuCoord.z,
        otherOahuCoord.x,
        otherOahuCoord.y,
      );
      expect(oceanTile).toBeDefined();
      expect(decodeTopLeftTerrariumElevation(Buffer.from(oceanTile!.data))).toBe(0);
      expect(await oahuReader.getZxy(10, mtKaalaXyz.x, mtKaalaTmsY)).toBeUndefined();

      // 2. A TMS-numbered directory (generated without `--xyz`) misses Oahu's XYZ tile rows
      await expect(
        fetchTerrainArchive({ ...oahuEntry, minzoom: 10, maxzoom: 10 }, { sourceDir: oahuTmsDir }),
      ).rejects.toThrow(/refusing to build empty terrain archive.*0\//i);

      // 3. Verify European landmark placement (Fort de Loncin, Liège) in XYZ layout
      for (const c of liegeCoords) {
        const sub = join(liegeXyzDir, String(c.z), String(c.x));
        mkdirSync(sub, { recursive: true });
        const isFort = c.x === fortLoncinXyz.x && c.y === fortLoncinXyz.y;
        writeFileSync(join(sub, `${c.y}.png`), isFort ? fortPng : seaPng);
      }
      const liegeCode = await runTerrainCli(
        [
          'liege-meuse-dem-z12',
          '--minzoom=10',
          '--maxzoom=10',
          `--source-dir=${liegeXyzDir}`,
          `--out=${liegeOut}`,
        ],
        { log: vi.fn() },
      );
      expect(liegeCode).toBe(0);

      const liegeReader = new PMTiles(new BufferSource(readFileSync(liegeOut)));
      const fortTile = await liegeReader.getZxy(10, fortLoncinXyz.x, fortLoncinXyz.y);
      expect(fortTile).toBeDefined();
      expect(decodeTopLeftTerrariumElevation(Buffer.from(fortTile!.data))).toBe(
        fortLoncin.elevationM,
      );
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });
});
