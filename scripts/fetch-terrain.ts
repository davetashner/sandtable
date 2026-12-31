#!/usr/bin/env tsx
/**
 * Self-hosted DEM terrain PMTiles pipeline (`sand-4ft.7`).
 *
 * Builds cropped Terrarium-encoded raster-DEM PMTiles v3 archives
 * from open elevation data (default: AWS Open Data Terrain Tiles — SRTM,
 * GMTED2010, USGS 3DEP, EU-DEM, ETOPO1 and others in Mapzen Terrarium RGB PNG format)
 * or a local `{z}/{x}/{y}.png` Terrarium XYZ tile directory produced offline
 * from Copernicus DEM GeoTIFFs (`gdalwarp -t_srs EPSG:3857 -r bilinear` ->
 * `rio rgbify -b -32768 -i 0.00390625` -> `gdal2tiles.py --xyz --profile=mercator --tilesize=256 --resampling=near`),
 * and optionally uploads them to `s3://sandtable-assets-205074708100/tiles/` so
 * the browser makes zero external runtime requests.
 *
 *   npm run terrain -- --list                      # list manifest archives & tile counts
 *   npm run terrain -- --check                     # verify terrain-manifest.json vs schema
 *   npm run terrain -- oahu-dem-z12 --dry-run      # preview tile grid without fetching
 *   npm run terrain -- oahu-dem-z12                # build in a private temp dir (use --out for a fixed path)
 *   npm run terrain -- oahu-dem-z12 --upload       # build and upload via sandtable-deployer
 *   npm run terrain -- oahu-dem-z12 --source-dir ./dem-tiles
 *
 * `--upload` replaces a production object, so it only accepts an archive listed
 * in TERRAIN_TILE_ARCHIVES at its full manifest extent: the bucket prefix is
 * shared with the basemaps, and a basemap or a cropped test build must never
 * land on a live key.
 *
 * Custom extent override (local builds only):
 *   npm run terrain -- custom-dem --bbox 5.25,50.45,5.95,50.85 --minzoom 6 --maxzoom 12
 *
 * Environment:
 *   ASSETS_BUCKET   S3 bucket name (default: sandtable-assets-205074708100)
 *   AWS_PROFILE     AWS CLI profile for --upload (default: sandtable-deployer)
 *   TMPDIR          Base directory for private temp output when --out is omitted (default: os.tmpdir())
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  constants as fsConstants,
  fstatSync,
  ftruncateSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  statSync,
  writeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { crc32, gzipSync, inflateSync } from 'node:zlib';
import { Compression, TileType, zxyToTileId } from 'pmtiles';
import { TERRAIN_TILE_ARCHIVES } from '../src/packs/schema/tiles.js';

export const TERRAIN_MANIFEST_PATH = 'content/shared/geo/tiles/terrain-manifest.json';

/** Public AWS Open Data Terrain Tiles (Mapzen Terrarium RGB PNG, no API key). */
export const DEFAULT_TERRAIN_SOURCE_TEMPLATE =
  'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

export const DEFAULT_ASSETS_BUCKET = 'sandtable-assets-205074708100';
export const DEFAULT_AWS_PROFILE = 'sandtable-deployer';
export const DEFAULT_UPLOAD_TIMEOUT_MS = 5 * 60 * 1000;
export const MIN_TERRAIN_ZOOM = 0;
export const MAX_TERRAIN_ZOOM = 15;
export const MAX_TERRAIN_TILES = 100_000;
export const EXPECTED_DEM_TILE_SIZE = 256;

/** Safe filename slug for terrain PMTiles archives (no path separators, dots, or traversal). */
export const TERRAIN_ARCHIVE_NAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

/**
 * Every DEM archive is named `<extent>-dem-z<maxzoom>`. Basemaps share the same
 * `tiles/` prefix in the bucket and never carry `-dem-`, so the suffix is what
 * keeps the two from ever claiming one key.
 */
export const TERRAIN_DEM_NAME_RE = /-dem-z\d+$/;

export type TerrainEncoding = 'terrarium';

/**
 * Validate a terrain archive name as a safe lowercase filename slug so custom
 * names cannot escape `TMPDIR` or traverse S3 key prefixes.
 */
export function parseTerrainArchiveName(raw: string): string {
  if (!TERRAIN_ARCHIVE_NAME_RE.test(raw)) {
    throw new Error(
      `invalid terrain archive name "${raw}" — expected a safe filename slug (lowercase a-z, 0-9, and hyphens, 1-64 chars, no dots or path separators)`,
    );
  }
  return raw;
}

/**
 * Refuse any upload destination that is not a listed DEM archive, so the CLI
 * cannot replace a production basemap such as `tiles/central-europe-z10.pmtiles`.
 */
export function assertUploadableTerrainArchive(raw: string): string {
  const name = parseTerrainArchiveName(raw);
  if (
    !TERRAIN_DEM_NAME_RE.test(name) ||
    !(TERRAIN_TILE_ARCHIVES as readonly string[]).includes(name)
  ) {
    throw new Error(
      `refusing to upload "${name}": not a terrain archive listed in TERRAIN_TILE_ARCHIVES — uploading it could overwrite a production basemap in the shared tiles/ prefix`,
    );
  }
  return name;
}

/** Parse a CLI zoom flag as a finite integer within `[MIN_TERRAIN_ZOOM, MAX_TERRAIN_ZOOM]`. */
export function parseZoom(raw: string, flagName = 'zoom'): number {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new RangeError(
      `invalid ${flagName} "${raw}" — expected an integer in ${MIN_TERRAIN_ZOOM}..${MAX_TERRAIN_ZOOM}`,
    );
  }
  const value = Number(trimmed);
  if (!Number.isInteger(value) || value < MIN_TERRAIN_ZOOM || value > MAX_TERRAIN_ZOOM) {
    throw new RangeError(
      `invalid ${flagName} "${raw}" — expected an integer in ${MIN_TERRAIN_ZOOM}..${MAX_TERRAIN_ZOOM}`,
    );
  }
  return value;
}

/** Validate that `[minzoom, maxzoom]` are finite integers within the supported terrain zoom range. */
export function validateZoomRange(minzoom: number, maxzoom: number): void {
  if (!Number.isInteger(minzoom) || minzoom < MIN_TERRAIN_ZOOM || minzoom > MAX_TERRAIN_ZOOM) {
    throw new RangeError(
      `invalid minzoom ${String(minzoom)} — expected an integer in ${MIN_TERRAIN_ZOOM}..${MAX_TERRAIN_ZOOM}`,
    );
  }
  if (!Number.isInteger(maxzoom) || maxzoom < MIN_TERRAIN_ZOOM || maxzoom > MAX_TERRAIN_ZOOM) {
    throw new RangeError(
      `invalid maxzoom ${String(maxzoom)} — expected an integer in ${MIN_TERRAIN_ZOOM}..${MAX_TERRAIN_ZOOM}`,
    );
  }
  if (minzoom > maxzoom) {
    throw new RangeError(`invalid zoom range ${minzoom}..${maxzoom} — minzoom must be <= maxzoom`);
  }
}

/** Runtime terrain mounting only decodes Terrarium RGB tiles; reject any other encoding. */
export function parseTerrainEncoding(raw?: string): TerrainEncoding {
  if (raw === undefined || raw === 'terrarium') return 'terrarium';
  throw new Error(
    `unsupported terrain encoding "${raw}" — only "terrarium" is supported at runtime`,
  );
}

export interface TerrainManifestEntry {
  name: string;
  bbox: [number, number, number, number];
  minzoom: number;
  maxzoom: number;
  encoding: TerrainEncoding;
  status: 'uploaded' | 'planned' | 'retired';
  sizeMb?: number;
  serves: string;
}

export interface TerrainManifest {
  dataset: string;
  sourceTemplate: string;
  encoding: TerrainEncoding;
  licence: string;
  attribution: string;
  servedFrom: string;
  builtBy: string;
  updatedAt: string;
  entries: TerrainManifestEntry[];
}

export interface TileCoord {
  z: number;
  x: number;
  y: number;
}

export interface TileInput extends TileCoord {
  data: Buffer;
}

export interface DirEntry {
  tileId: number;
  offset: number;
  length: number;
  runLength: number;
}

export interface BuildPmtilesOptions {
  name: string;
  bbox: [number, number, number, number];
  minzoom: number;
  maxzoom: number;
  encoding?: TerrainEncoding;
  tileType?: TileType;
  attribution?: string;
  description?: string;
  /** Maximum root directory + header + metadata bytes before splitting into leaves. */
  maxHeaderAndRootBytes?: number;
  /** Number of entries per leaf directory when splitting. */
  leafSize?: number;
  /** Expected square PNG tile dimension in pixels (default: 256). */
  tileSize?: number;
}

export interface BuildStats {
  requested: number;
  fetched: number;
  missing: number;
  uniqueBlobs: number;
  bytes: number;
}

const PMTILES_HEADER_BYTES = 127;
const MAX_INITIAL_FETCH_BYTES = 16384;
const DEFAULT_LEAF_SIZE = 4096;
const MAX_MERCATOR_LAT = 85.05112878;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_VALID_BIT_DEPTHS: Readonly<Record<number, readonly number[]>> = {
  0: [1, 2, 4, 8, 16],
  2: [8, 16],
  3: [1, 2, 4, 8],
  4: [8, 16],
  6: [8, 16],
};
const PNG_CHANNELS: Readonly<Record<number, number>> = {
  0: 1,
  2: 3,
  3: 1,
  4: 2,
  6: 4,
};
const ADAM7_PASSES: readonly {
  rowStart: number;
  rowStep: number;
  colStart: number;
  colStep: number;
}[] = [
  { rowStart: 0, rowStep: 8, colStart: 0, colStep: 8 },
  { rowStart: 0, rowStep: 8, colStart: 4, colStep: 8 },
  { rowStart: 4, rowStep: 8, colStart: 0, colStep: 4 },
  { rowStart: 0, rowStep: 4, colStart: 2, colStep: 4 },
  { rowStart: 2, rowStep: 4, colStart: 0, colStep: 2 },
  { rowStart: 0, rowStep: 2, colStart: 1, colStep: 2 },
  { rowStart: 1, rowStep: 2, colStart: 0, colStep: 1 },
];

export interface PngTileInfo {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
}

export interface ValidatePngTileOptions {
  expectedWidth?: number;
  expectedHeight?: number;
  label?: string;
}

/**
 * Strictly validate that a buffer is a well-formed, decodable PNG tile with
 * valid chunk CRCs, intact zlib IDAT scanlines, and expected dimensions.
 */
export function validatePngTile(data: Buffer, opts: ValidatePngTileOptions = {}): PngTileInfo {
  const prefix = opts.label ? `invalid PNG DEM tile (${opts.label})` : 'invalid PNG DEM tile';
  const expectedWidth = opts.expectedWidth ?? EXPECTED_DEM_TILE_SIZE;
  const expectedHeight = opts.expectedHeight ?? EXPECTED_DEM_TILE_SIZE;

  if (data.byteLength < 33 || !data.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error(`${prefix}: missing or invalid PNG signature`);
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlaceMethod = 0;
  let seenIhdr = false;
  let seenPlte = false;
  let seenIend = false;
  let prevChunkType = '';
  const idatChunks: Buffer[] = [];

  while (offset < data.byteLength) {
    if (offset + 12 > data.byteLength) {
      throw new Error(`${prefix}: truncated PNG chunk header at offset ${offset}`);
    }
    const chunkLen = data.readUInt32BE(offset);
    if (chunkLen > 0x7fffffff || offset + 12 + chunkLen > data.byteLength) {
      throw new Error(`${prefix}: truncated PNG chunk payload at offset ${offset}`);
    }
    const typeBytes = data.subarray(offset + 4, offset + 8);
    for (let i = 0; i < 4; i++) {
      const ch = typeBytes[i]!;
      const isAsciiLetter = (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122);
      if (!isAsciiLetter) {
        throw new Error(`${prefix}: invalid PNG chunk type at offset ${offset}`);
      }
    }
    const chunkType = typeBytes.toString('ascii');
    const chunkPayload = data.subarray(offset + 8, offset + 8 + chunkLen);
    const storedCrc = data.readUInt32BE(offset + 8 + chunkLen);
    const computedCrc = crc32(data.subarray(offset + 4, offset + 8 + chunkLen)) >>> 0;
    if (computedCrc !== storedCrc) {
      throw new Error(`${prefix}: CRC mismatch in ${chunkType} chunk`);
    }

    if (!seenIhdr) {
      if (chunkType !== 'IHDR' || chunkLen !== 13) {
        throw new Error(`${prefix}: first chunk must be 13-byte IHDR`);
      }
      width = chunkPayload.readUInt32BE(0);
      height = chunkPayload.readUInt32BE(4);
      bitDepth = chunkPayload[8]!;
      colorType = chunkPayload[9]!;
      const compressionMethod = chunkPayload[10]!;
      const filterMethod = chunkPayload[11]!;
      interlaceMethod = chunkPayload[12]!;
      if (width === 0 || height === 0) {
        throw new Error(`${prefix}: invalid PNG dimensions ${width}x${height}`);
      }
      const allowedDepths = PNG_VALID_BIT_DEPTHS[colorType];
      if (!allowedDepths || !allowedDepths.includes(bitDepth)) {
        throw new Error(`${prefix}: unsupported PNG colorType=${colorType} bitDepth=${bitDepth}`);
      }
      if (compressionMethod !== 0 || filterMethod !== 0 || interlaceMethod > 1) {
        throw new Error(`${prefix}: invalid PNG IHDR compression/filter/interlace fields`);
      }
      if (width !== expectedWidth || height !== expectedHeight) {
        throw new Error(
          `${prefix}: expected ${expectedWidth}x${expectedHeight} tile, got ${width}x${height}`,
        );
      }
      seenIhdr = true;
    } else if (chunkType === 'IHDR') {
      throw new Error(`${prefix}: duplicate IHDR chunk`);
    } else if (chunkType === 'PLTE') {
      if (
        seenPlte ||
        idatChunks.length > 0 ||
        chunkLen < 3 ||
        chunkLen > 768 ||
        chunkLen % 3 !== 0
      ) {
        throw new Error(`${prefix}: invalid PLTE chunk`);
      }
      seenPlte = true;
    } else if (chunkType === 'IDAT') {
      if (colorType === 3 && !seenPlte) {
        throw new Error(`${prefix}: indexed PNG missing PLTE chunk before IDAT`);
      }
      if (idatChunks.length > 0 && prevChunkType !== 'IDAT') {
        throw new Error(`${prefix}: non-consecutive IDAT chunks`);
      }
      idatChunks.push(chunkPayload);
    } else if (chunkType === 'IEND') {
      if (chunkLen !== 0) {
        throw new Error(`${prefix}: non-empty IEND chunk`);
      }
      seenIend = true;
      offset += 12;
      break;
    }

    prevChunkType = chunkType;
    offset += 12 + chunkLen;
  }

  if (!seenIhdr || !seenIend || idatChunks.length === 0) {
    throw new Error(`${prefix}: missing required PNG chunks (IHDR/IDAT/IEND)`);
  }
  if (offset !== data.byteLength) {
    throw new Error(`${prefix}: unexpected trailing bytes after IEND`);
  }

  const bpp = PNG_CHANNELS[colorType]! * bitDepth;
  let expectedBytes = 0;
  if (interlaceMethod === 0) {
    expectedBytes = height * (1 + Math.ceil((width * bpp) / 8));
  } else {
    for (const pass of ADAM7_PASSES) {
      const passW = Math.ceil((width - pass.colStart) / pass.colStep);
      const passH = Math.ceil((height - pass.rowStart) / pass.rowStep);
      if (passW > 0 && passH > 0) {
        expectedBytes += passH * (1 + Math.ceil((passW * bpp) / 8));
      }
    }
  }

  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(idatChunks), { maxOutputLength: expectedBytes });
  } catch (err) {
    throw new Error(`${prefix}: corrupt PNG IDAT zlib stream`, { cause: err });
  }

  if (interlaceMethod === 0) {
    const rowBytes = 1 + Math.ceil((width * bpp) / 8);
    if (raw.byteLength !== expectedBytes) {
      throw new Error(
        `${prefix}: decompressed scanline length ${raw.byteLength} does not match expected ${expectedBytes}`,
      );
    }
    for (let row = 0; row < height; row++) {
      if (raw[row * rowBytes]! > 4) {
        throw new Error(`${prefix}: invalid PNG scanline filter type at row ${row}`);
      }
    }
  } else {
    let pos = 0;
    for (const pass of ADAM7_PASSES) {
      const passW = Math.ceil((width - pass.colStart) / pass.colStep);
      const passH = Math.ceil((height - pass.rowStart) / pass.rowStep);
      if (passW <= 0 || passH <= 0) continue;
      const rowBytes = 1 + Math.ceil((passW * bpp) / 8);
      if (pos + passH * rowBytes > raw.byteLength) {
        throw new Error(`${prefix}: truncated interlaced PNG scanline data`);
      }
      for (let row = 0; row < passH; row++) {
        if (raw[pos + row * rowBytes]! > 4) {
          throw new Error(`${prefix}: invalid interlaced PNG scanline filter type`);
        }
      }
      pos += passH * rowBytes;
    }
    if (pos !== raw.byteLength) {
      throw new Error(
        `${prefix}: interlaced scanline length ${raw.byteLength} does not match expected ${pos}`,
      );
    }
  }

  return { width, height, bitDepth, colorType };
}

/** Convert geographic [lon, lat] into Web Mercator slippy-map tile indices at zoom `z`. */
export function lonLatToTile(lon: number, lat: number, z: number): { x: number; y: number } {
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
    throw new RangeError(`invalid coordinates lon=${String(lon)}, lat=${String(lat)}`);
  }
  if (!Number.isInteger(z) || z < MIN_TERRAIN_ZOOM || z > MAX_TERRAIN_ZOOM) {
    throw new RangeError(
      `invalid zoom ${String(z)} — expected an integer in ${MIN_TERRAIN_ZOOM}..${MAX_TERRAIN_ZOOM}`,
    );
  }
  const n = 2 ** z;
  const clampedLat = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
  const latRad = (clampedLat * Math.PI) / 180;
  const rawX = Math.floor(((lon + 180) / 360) * n);
  const rawY = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n,
  );
  return {
    x: Math.max(0, Math.min(n - 1, rawX)),
    y: Math.max(0, Math.min(n - 1, rawY)),
  };
}

/**
 * Validate a `[west, south, east, north]` bounding box against Web Mercator
 * and PMTiles v3 header invariants (`-180 <= west < east <= 180`,
 * `-85.05112878 <= south < north <= 85.05112878`).
 *
 * Antimeridian-crossing boxes (`west > east`) are explicitly rejected because
 * PMTiles v3 headers require `minLon < maxLon` and `pmtiles.Protocol` logs a
 * console error for inverted bounds.
 */
export function validateBbox(
  bbox: readonly number[],
  label = JSON.stringify(bbox),
): [number, number, number, number] {
  if (bbox.length !== 4 || bbox.some((n) => typeof n !== 'number' || !Number.isFinite(n))) {
    throw new Error(`invalid bbox ${label} — expected finite [west, south, east, north]`);
  }
  const [west, south, east, north] = bbox as [number, number, number, number];
  if (west < -180 || west > 180 || east < -180 || east > 180) {
    throw new Error(`longitude out of range [-180, 180] in bbox ${label}`);
  }
  if (south < -MAX_MERCATOR_LAT || north > MAX_MERCATOR_LAT || south >= north) {
    throw new Error(`latitude must satisfy -85.05 <= south < north <= 85.05 in bbox ${label}`);
  }
  if (west > east) {
    throw new Error(
      `antimeridian-crossing bbox ${label} (west > east) is not supported by PMTiles v3 — split into non-crossing archives or use a full-longitude extent (-180..180)`,
    );
  }
  if (west === east) {
    throw new Error(`west and east longitudes cannot be equal in bbox ${label}`);
  }
  if (Math.round(west * 1e7) >= Math.round(east * 1e7)) {
    throw new Error(`bbox longitude span too narrow for PMTiles v3 precision in bbox ${label}`);
  }
  if (Math.round(south * 1e7) >= Math.round(north * 1e7)) {
    throw new Error(`bbox latitude span too narrow for PMTiles v3 precision in bbox ${label}`);
  }
  return [west, south, east, north];
}

/**
 * Parse and validate a `west,south,east,north` bounding box string.
 * Rejects antimeridian-crossing boxes (`west > east`) so PMTiles v3 headers
 * always satisfy `minLon < maxLon`.
 */
export function parseBbox(raw: string): [number, number, number, number] {
  const parts = raw.split(',').map((s) => Number(s.trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    throw new Error(`invalid bbox "${raw}" — expected west,south,east,north`);
  }
  return validateBbox(parts, `"${raw}"`);
}

/** Count total XYZ tiles inside `bbox` across `[minzoom, maxzoom]` in O(zooms) time. */
export function countTilesForBbox(
  bbox: [number, number, number, number],
  minzoom: number,
  maxzoom: number,
): number {
  const [west, south, east, north] = validateBbox(bbox);
  validateZoomRange(minzoom, maxzoom);
  let total = 0;
  for (let z = minzoom; z <= maxzoom; z++) {
    const minX = lonLatToTile(west, 0, z).x;
    const maxX = lonLatToTile(east, 0, z).x;
    const minY = lonLatToTile(0, north, z).y;
    const maxY = lonLatToTile(0, south, z).y;
    total += (maxX - minX + 1) * (maxY - minY + 1);
  }
  return total;
}

/** Enumerate all XYZ tiles covering `bbox` from `minzoom` through `maxzoom`. */
export function tilesForBbox(
  bbox: [number, number, number, number],
  minzoom: number,
  maxzoom: number,
  maxTiles = MAX_TERRAIN_TILES,
): TileCoord[] {
  const [west, south, east, north] = validateBbox(bbox);
  validateZoomRange(minzoom, maxzoom);
  if (!Number.isInteger(maxTiles) || maxTiles <= 0) {
    throw new RangeError(`invalid maxTiles ${String(maxTiles)} — expected a positive integer`);
  }
  const total = countTilesForBbox([west, south, east, north], minzoom, maxzoom);
  if (total > maxTiles) {
    throw new RangeError(
      `tile request of ${total} tiles for z${minzoom}-${maxzoom} exceeds limit of ${maxTiles} tiles — tighten --bbox or lower --maxzoom`,
    );
  }
  const tiles: TileCoord[] = [];
  for (let z = minzoom; z <= maxzoom; z++) {
    const minX = lonLatToTile(west, 0, z).x;
    const maxX = lonLatToTile(east, 0, z).x;
    const minY = lonLatToTile(0, north, z).y;
    const maxY = lonLatToTile(0, south, z).y;
    for (let x = minX; x <= maxX; x++) {
      for (let y = minY; y <= maxY; y++) {
        tiles.push({ z, x, y });
      }
    }
  }
  return tiles;
}

/** Unsigned LEB128 varint encoder safe across full 53-bit JS integers (Hilbert tile IDs). */
export function encodeVarint(value: number): number[] {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`invalid varint value: ${value}`);
  }
  const out: number[] = [];
  let v = value;
  while (v >= 0x80) {
    out.push((v % 0x80) | 0x80);
    v = Math.floor(v / 0x80);
  }
  out.push(v);
  return out;
}

/** Serialize PMTiles v3 directory entries into column-oriented delta/RLE bytes. */
export function serializeDirectory(entries: readonly DirEntry[]): Buffer {
  const bytes: number[] = [];
  const push = (n: number) => {
    for (const b of encodeVarint(n)) bytes.push(b);
  };
  push(entries.length);
  let lastId = 0;
  for (const e of entries) {
    push(e.tileId - lastId);
    lastId = e.tileId;
  }
  for (const e of entries) push(e.runLength);
  for (const e of entries) push(e.length);
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]!;
    const prev = i > 0 ? entries[i - 1]! : undefined;
    if (prev && e.offset === prev.offset + prev.length) push(0);
    else push(e.offset + 1);
  }
  return Buffer.from(bytes);
}

/**
 * Pack raster DEM tiles into a spec-compliant PMTiles v3 archive.
 *
 * - Sorts entries in Hilbert-curve order (`zxyToTileId`).
 * - Deduplicates identical tile blobs by SHA-256 (flat ocean tiles are stored once).
 * - Coalesces adjacent Hilbert tile IDs sharing the same blob into RLE runs.
 * - Splits into leaf directories automatically if the root directory would exceed
 *   the initial 16 KiB header+root range fetch.
 */
export function buildPmtilesV3(tiles: Iterable<TileInput>, opts: BuildPmtilesOptions): Buffer {
  parseTerrainArchiveName(opts.name);
  const [west, south, east, north] = validateBbox(opts.bbox);
  validateZoomRange(opts.minzoom, opts.maxzoom);
  const tileType = opts.tileType ?? TileType.Png;
  const tileSize = opts.tileSize ?? EXPECTED_DEM_TILE_SIZE;
  const sorted = [...tiles]
    .map((t) => ({ tileId: zxyToTileId(t.z, t.x, t.y), z: t.z, x: t.x, y: t.y, data: t.data }))
    .sort((a, b) => a.tileId - b.tileId);

  if (sorted.length === 0) {
    throw new Error(
      `cannot build empty PMTiles archive "${opts.name}": at least one tile is required`,
    );
  }

  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i]!.tileId === sorted[i - 1]!.tileId) {
      const dup = sorted[i]!;
      throw new Error(
        `duplicate tile coordinate ${dup.z}/${dup.x}/${dup.y} in PMTiles archive "${opts.name}"`,
      );
    }
  }

  // Deduplicate identical payloads (e.g. uniform sea-level tiles) and assign offsets.
  const blobOffsets = new Map<string, { offset: number; length: number }>();
  const blobs: Buffer[] = [];
  let dataOffset = 0;
  const entries: DirEntry[] = [];

  for (const item of sorted) {
    const hash = createHash('sha256').update(item.data).digest('hex');
    let loc = blobOffsets.get(hash);
    if (!loc) {
      if (tileType === TileType.Png) {
        validatePngTile(item.data, {
          expectedWidth: tileSize,
          expectedHeight: tileSize,
          label: `${opts.name} tileId=${item.tileId}`,
        });
      }
      loc = { offset: dataOffset, length: item.data.byteLength };
      blobOffsets.set(hash, loc);
      blobs.push(item.data);
      dataOffset += item.data.byteLength;
    }
    const prev = entries.at(-1);
    if (
      prev &&
      prev.tileId + prev.runLength === item.tileId &&
      prev.offset === loc.offset &&
      prev.length === loc.length
    ) {
      prev.runLength += 1;
    } else {
      entries.push({
        tileId: item.tileId,
        offset: loc.offset,
        length: loc.length,
        runLength: 1,
      });
    }
  }

  const encoding = parseTerrainEncoding(opts.encoding);
  const metadata = {
    name: opts.name,
    description: opts.description ?? `Self-hosted ${encoding} DEM tiles for ${opts.name}`,
    ...(opts.attribution !== undefined ? { attribution: opts.attribution } : {}),
    type: 'baselayer',
    format: tileType === TileType.Webp ? 'webp' : 'png',
    encoding,
    bounds: opts.bbox.join(','),
    minzoom: String(opts.minzoom),
    maxzoom: String(opts.maxzoom),
  };
  const metaCompressed = gzipSync(Buffer.from(JSON.stringify(metadata), 'utf8'));

  const maxInitial = opts.maxHeaderAndRootBytes ?? MAX_INITIAL_FETCH_BYTES;
  let rootCompressed = gzipSync(serializeDirectory(entries));
  let leafChunks: Buffer[] = [];

  if (PMTILES_HEADER_BYTES + rootCompressed.byteLength + metaCompressed.byteLength > maxInitial) {
    const leafSize = Math.max(1, opts.leafSize ?? DEFAULT_LEAF_SIZE);
    const rootEntries: DirEntry[] = [];
    leafChunks = [];
    let leafOffset = 0;
    for (let i = 0; i < entries.length; i += leafSize) {
      const slice = entries.slice(i, i + leafSize);
      const leafBuf = gzipSync(serializeDirectory(slice));
      rootEntries.push({
        tileId: slice[0]!.tileId,
        offset: leafOffset,
        length: leafBuf.byteLength,
        runLength: 0,
      });
      leafChunks.push(leafBuf);
      leafOffset += leafBuf.byteLength;
    }
    rootCompressed = gzipSync(serializeDirectory(rootEntries));
  }

  const leafBuf = Buffer.concat(leafChunks);
  const rootDirOffset = PMTILES_HEADER_BYTES;
  const rootDirLength = rootCompressed.byteLength;
  const metaOffset = rootDirOffset + rootDirLength;
  const metaLength = metaCompressed.byteLength;
  const leafDirOffset = metaOffset + metaLength;
  const leafDirLength = leafBuf.byteLength;
  const tileDataOffset = leafDirOffset + leafDirLength;
  const tileDataLength = dataOffset;

  const centerLon = (west + east) / 2;
  const centerLat = (south + north) / 2;
  const centerZoom = Math.min(
    opts.maxzoom,
    Math.max(opts.minzoom, Math.floor((opts.minzoom + opts.maxzoom) / 2)),
  );

  const header = Buffer.alloc(PMTILES_HEADER_BYTES);
  header.write('PMTiles', 0, 'ascii');
  header.writeUInt8(3, 7);
  const u64 = (v: number, at: number) => header.writeBigUInt64LE(BigInt(v), at);
  u64(rootDirOffset, 8);
  u64(rootDirLength, 16);
  u64(metaOffset, 24);
  u64(metaLength, 32);
  u64(leafDirOffset, 40);
  u64(leafDirLength, 48);
  u64(tileDataOffset, 56);
  u64(tileDataLength, 64);
  u64(sorted.length, 72); // addressedTilesCount
  u64(entries.length, 80); // tileEntriesCount
  u64(blobs.length, 88); // tileContentsCount
  header.writeUInt8(1, 96); // clustered
  header.writeUInt8(Compression.Gzip, 97); // internalCompression
  header.writeUInt8(Compression.None, 98); // tileCompression (PNG/WebP already compressed)
  header.writeUInt8(tileType, 99);
  header.writeUInt8(opts.minzoom, 100);
  header.writeUInt8(opts.maxzoom, 101);
  header.writeInt32LE(Math.round(west * 1e7), 102);
  header.writeInt32LE(Math.round(south * 1e7), 106);
  header.writeInt32LE(Math.round(east * 1e7), 110);
  header.writeInt32LE(Math.round(north * 1e7), 114);
  header.writeUInt8(centerZoom, 118);
  header.writeInt32LE(Math.round(centerLon * 1e7), 119);
  header.writeInt32LE(Math.round(centerLat * 1e7), 123);

  return Buffer.concat([header, rootCompressed, metaCompressed, leafBuf, ...blobs]);
}

/** Read a pre-rendered tile `{dir}/{z}/{x}/{y}.{ext}` for offline GeoTIFF pipelines. */
export function loadTileFromDir(
  dir: string,
  z: number,
  x: number,
  y: number,
  ext = 'png',
): Buffer | undefined {
  const filePath = join(dir, String(z), String(x), `${y}.${ext}`);
  try {
    return readFileSync(filePath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw err;
  }
}

/** Render a `{z}/{x}/{y}` URL template for a tile coordinate. */
export function tileUrlFromTemplate(template: string, { z, x, y }: TileCoord): string {
  return template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
}

export interface FetchTerrainOptions {
  sourceDir?: string;
  sourceTemplate?: string;
  concurrency?: number;
  expectedTileSize?: number;
  maxTiles?: number;
  /** Credit line embedded in the archive metadata; omitted when the source is not known. */
  attribution?: string;
  fetchImpl?: typeof fetch;
  onProgress?: (done: number, total: number) => void;
}

/**
 * Fetch (or read from `--source-dir`) all DEM tiles for a target extent and
 * pack them into a self-hosted PMTiles v3 archive.
 */
export async function fetchTerrainArchive(
  target: Pick<
    TerrainManifestEntry,
    'name' | 'bbox' | 'minzoom' | 'maxzoom' | 'encoding' | 'serves'
  >,
  opts: FetchTerrainOptions = {},
): Promise<{ buffer: Buffer; stats: BuildStats }> {
  parseTerrainArchiveName(target.name);
  const bbox = validateBbox(target.bbox);
  validateZoomRange(target.minzoom, target.maxzoom);
  const tileSize = opts.expectedTileSize ?? EXPECTED_DEM_TILE_SIZE;
  if (!Number.isInteger(tileSize) || tileSize <= 0) {
    throw new RangeError(`invalid expectedTileSize ${String(tileSize)}`);
  }
  const concurrency = opts.concurrency ?? 8;
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new RangeError(
      `invalid concurrency ${String(concurrency)} — expected a positive integer`,
    );
  }

  if (opts.sourceDir !== undefined) {
    let isDir = false;
    try {
      isDir = statSync(opts.sourceDir).isDirectory();
    } catch {
      // Missing or unreadable path falls through to the guard below.
    }
    if (!isDir) {
      throw new Error(
        `terrain source directory does not exist or is not a directory: ${opts.sourceDir}`,
      );
    }
  }

  const coords = tilesForBbox(bbox, target.minzoom, target.maxzoom, opts.maxTiles);
  const template = opts.sourceTemplate ?? DEFAULT_TERRAIN_SOURCE_TEMPLATE;
  const fetchFn = opts.fetchImpl ?? fetch;
  const tiles: TileInput[] = [];
  const missingCoords: TileCoord[] = [];
  let completed = 0;
  let failed = false;

  let cursor = 0;
  const worker = async () => {
    while (!failed && cursor < coords.length) {
      const coord = coords[cursor++]!;
      try {
        let data: Buffer | undefined;
        let label: string;
        if (opts.sourceDir !== undefined) {
          label = join(opts.sourceDir, String(coord.z), String(coord.x), `${coord.y}.png`);
          data = loadTileFromDir(opts.sourceDir, coord.z, coord.x, coord.y);
        } else {
          label = tileUrlFromTemplate(template, coord);
          const res = await fetchFn(label);
          if (res.ok) {
            data = Buffer.from(await res.arrayBuffer());
          } else if (res.status !== 404) {
            throw new Error(`${label}: HTTP ${res.status}`);
          }
        }
        if (data !== undefined) {
          validatePngTile(data, {
            expectedWidth: tileSize,
            expectedHeight: tileSize,
            label,
          });
          tiles.push({ ...coord, data });
        } else {
          missingCoords.push(coord);
        }
        completed += 1;
        opts.onProgress?.(completed, coords.length);
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, Math.max(1, coords.length)) }, worker),
  );

  const origin =
    opts.sourceDir !== undefined
      ? `source directory "${opts.sourceDir}"`
      : `source template "${template}"`;

  if (tiles.length === 0) {
    throw new Error(
      `refusing to build empty terrain archive "${target.name}": fetched 0/${coords.length} tiles from ${origin}`,
    );
  }

  if (missingCoords.length > 0) {
    const sample = missingCoords
      .slice(0, 5)
      .map((c) => `${c.z}/${c.x}/${c.y}`)
      .join(', ');
    const more = missingCoords.length > 5 ? `, +${missingCoords.length - 5} more` : '';
    throw new Error(
      `refusing to build incomplete terrain archive "${target.name}": missing ${missingCoords.length}/${coords.length} tiles from ${origin} (${sample}${more})`,
    );
  }

  const uniqueHashes = new Set(tiles.map((t) => createHash('sha256').update(t.data).digest('hex')));
  const buffer = buildPmtilesV3(tiles, {
    name: target.name,
    bbox,
    minzoom: target.minzoom,
    maxzoom: target.maxzoom,
    encoding: target.encoding,
    description: target.serves,
    ...(opts.attribution !== undefined ? { attribution: opts.attribution } : {}),
    tileSize,
  });

  return {
    buffer,
    stats: {
      requested: coords.length,
      fetched: tiles.length,
      missing: 0,
      uniqueBlobs: uniqueHashes.size,
      bytes: buffer.byteLength,
    },
  };
}

export function readTerrainManifest(path = TERRAIN_MANIFEST_PATH): TerrainManifest {
  return JSON.parse(readFileSync(path, 'utf8')) as TerrainManifest;
}

/** Validate `terrain-manifest.json` against `TERRAIN_TILE_ARCHIVES` and geometry invariants. */
export function validateTerrainManifest(manifest = readTerrainManifest()): string[] {
  const errors: string[] = [];
  if (manifest.encoding !== 'terrarium') {
    errors.push(
      `manifest encoding "${String(manifest.encoding)}" is unsupported — only "terrarium" is supported at runtime`,
    );
  }
  const offered = manifest.entries.filter((e) => e.status !== 'retired').map((e) => e.name);
  if (JSON.stringify(offered) !== JSON.stringify([...TERRAIN_TILE_ARCHIVES])) {
    errors.push(
      `manifest non-retired entries [${offered.join(', ')}] do not match TERRAIN_TILE_ARCHIVES [${TERRAIN_TILE_ARCHIVES.join(', ')}]`,
    );
  }
  for (const e of manifest.entries) {
    if (!TERRAIN_ARCHIVE_NAME_RE.test(e.name)) {
      errors.push(`${e.name}: invalid archive name slug`);
    } else if (!TERRAIN_DEM_NAME_RE.test(e.name)) {
      errors.push(
        `${e.name}: archive name must end in "-dem-z<maxzoom>" to stay clear of basemaps`,
      );
    }
    try {
      validateBbox(e.bbox);
    } catch (err) {
      errors.push(`${e.name}: ${(err as Error).message}`);
    }
    if (
      !Number.isInteger(e.minzoom) ||
      !Number.isInteger(e.maxzoom) ||
      e.minzoom < MIN_TERRAIN_ZOOM ||
      e.maxzoom < e.minzoom ||
      e.maxzoom > MAX_TERRAIN_ZOOM
    ) {
      errors.push(`${e.name}: invalid zoom range ${e.minzoom}..${e.maxzoom}`);
    }
    if (e.encoding !== 'terrarium') {
      errors.push(
        `${e.name}: unsupported encoding "${String(e.encoding)}" — only "terrarium" is supported at runtime`,
      );
    }
    if (!e.serves.trim()) {
      errors.push(`${e.name}: missing serves description`);
    }
  }
  return errors;
}

export interface UploadArchiveOptions {
  timeoutMs?: number;
  execImpl?: typeof execFileSync;
}

export function uploadArchive(
  filePath: string,
  name: string,
  bucket: string,
  profile: string,
  opts: UploadArchiveOptions = {},
): void {
  const safeName = assertUploadableTerrainArchive(name);
  const dest = `s3://${bucket}/tiles/${safeName}.pmtiles`;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_UPLOAD_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError(`invalid upload timeoutMs: ${timeoutMs}`);
  }
  const exec = opts.execImpl ?? execFileSync;
  try {
    exec(
      'aws',
      [
        's3',
        'cp',
        filePath,
        dest,
        '--content-type',
        'application/vnd.pmtiles',
        '--cache-control',
        'public, max-age=86400',
        '--only-show-errors',
      ],
      {
        stdio: 'inherit',
        timeout: timeoutMs,
        env: { ...process.env, AWS_PROFILE: profile },
      },
    );
  } catch (err) {
    const e = err as NodeJS.ErrnoException & { status?: number | null; signal?: string | null };
    if (e.code === 'ETIMEDOUT') {
      throw new Error(`upload to ${dest} timed out after ${timeoutMs}ms`, { cause: err });
    }
    const detail =
      typeof e.status === 'number'
        ? `exit code ${e.status}`
        : e.signal
          ? `signal ${e.signal}`
          : e.message || String(err);
    throw new Error(`upload to ${dest} failed (${detail})`, { cause: err });
  }
}

export interface ParsedTerrainCliArgs {
  check: boolean;
  list: boolean;
  dryRun: boolean;
  upload: boolean;
  name?: string | undefined;
  bbox?: string | undefined;
  minzoom?: string | undefined;
  maxzoom?: string | undefined;
  encoding?: string | undefined;
  out?: string | undefined;
  sourceDir?: string | undefined;
  sourceUrl?: string | undefined;
  concurrency?: string | undefined;
}

type TerrainValueFlag =
  | '--bbox'
  | '--minzoom'
  | '--maxzoom'
  | '--encoding'
  | '--out'
  | '--source-dir'
  | '--source-url'
  | '--concurrency';

const BOOLEAN_FLAGS = new Set(['--check', '--list', '--dry-run', '--upload']);
const VALUE_FLAGS = new Set<TerrainValueFlag>([
  '--bbox',
  '--minzoom',
  '--maxzoom',
  '--encoding',
  '--out',
  '--source-dir',
  '--source-url',
  '--concurrency',
]);
const NUMERIC_VALUE_FLAGS = new Set<TerrainValueFlag>([
  '--bbox',
  '--minzoom',
  '--maxzoom',
  '--concurrency',
]);

function missingValueError(flag: TerrainValueFlag): Error {
  if (flag === '--minzoom' || flag === '--maxzoom') {
    return new RangeError(
      `${flag} requires an integer in ${MIN_TERRAIN_ZOOM}..${MAX_TERRAIN_ZOOM}`,
    );
  }
  if (flag === '--concurrency') {
    return new RangeError('--concurrency requires a positive integer');
  }
  if (flag === '--bbox') {
    return new Error('--bbox requires a west,south,east,north value');
  }
  if (flag === '--source-dir') {
    return new Error('--source-dir requires a directory path');
  }
  return new Error(`${flag} requires a value`);
}

/**
 * Strictly parse `scripts/fetch-terrain.ts` CLI arguments. Supports both
 * `--flag value` and `--flag=value` forms for every option and rejects
 * unknown, malformed, duplicate, or mutually exclusive flags before any
 * filesystem or network activity.
 */
export function parseTerrainCliArgs(args: readonly string[]): ParsedTerrainCliArgs {
  const parsed: ParsedTerrainCliArgs = {
    check: false,
    list: false,
    dryRun: false,
    upload: false,
  };
  const seenValueFlags = new Set<TerrainValueFlag>();
  let positionalOnly = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (!positionalOnly && arg === '--') {
      positionalOnly = true;
      continue;
    }

    if (!positionalOnly && arg.startsWith('-')) {
      const eqIdx = arg.indexOf('=');
      const flag = eqIdx >= 0 ? arg.slice(0, eqIdx) : arg;
      const inlineValue = eqIdx >= 0 ? arg.slice(eqIdx + 1) : undefined;

      if (BOOLEAN_FLAGS.has(flag)) {
        if (inlineValue !== undefined) {
          throw new Error(`${flag} does not take a value`);
        }
        if (flag === '--check') parsed.check = true;
        else if (flag === '--list') parsed.list = true;
        else if (flag === '--dry-run') parsed.dryRun = true;
        else if (flag === '--upload') parsed.upload = true;
        continue;
      }

      if (VALUE_FLAGS.has(flag as TerrainValueFlag)) {
        const valueFlag = flag as TerrainValueFlag;
        if (seenValueFlags.has(valueFlag)) {
          throw new Error(`duplicate flag: ${valueFlag}`);
        }
        seenValueFlags.add(valueFlag);

        let value: string;
        if (inlineValue !== undefined) {
          if (inlineValue.length === 0) {
            throw missingValueError(valueFlag);
          }
          value = inlineValue;
        } else {
          const next = args[i + 1];
          const nextIsFlag =
            next === undefined ||
            next === '--' ||
            (NUMERIC_VALUE_FLAGS.has(valueFlag)
              ? BOOLEAN_FLAGS.has(next) ||
                VALUE_FLAGS.has(next as TerrainValueFlag) ||
                /^--[a-z]/i.test(next)
              : next.startsWith('-'));
          if (nextIsFlag || next.length === 0) {
            throw missingValueError(valueFlag);
          }
          value = next;
          i += 1;
        }

        if (valueFlag === '--bbox') parsed.bbox = value;
        else if (valueFlag === '--minzoom') parsed.minzoom = value;
        else if (valueFlag === '--maxzoom') parsed.maxzoom = value;
        else if (valueFlag === '--encoding') parsed.encoding = value;
        else if (valueFlag === '--out') parsed.out = value;
        else if (valueFlag === '--source-dir') parsed.sourceDir = value;
        else if (valueFlag === '--source-url') parsed.sourceUrl = value;
        else if (valueFlag === '--concurrency') parsed.concurrency = value;
        continue;
      }

      throw new Error(`unknown flag: ${flag}`);
    }

    if (parsed.name !== undefined) {
      throw new Error(
        `unexpected positional argument "${arg}" (archive name "${parsed.name}" already specified)`,
      );
    }
    parsed.name = parseTerrainArchiveName(arg);
  }

  if (parsed.sourceDir !== undefined && parsed.sourceUrl !== undefined) {
    throw new Error('--source-dir and --source-url cannot be used together');
  }

  return parsed;
}

export interface WriteTerrainArchiveOptions {
  /** Require creating a brand-new file (`O_EXCL`), failing if the path already exists. */
  exclusive?: boolean;
}

/**
 * Create a private (`0o700`) temporary directory under `TMPDIR` (or `os.tmpdir()`)
 * and return the archive output path inside it so default runs never write to a
 * predictable shared `/tmp/<name>.pmtiles` path.
 */
export function createPrivateTerrainOutPath(
  name: string,
  baseTmpDir = process.env.TMPDIR || tmpdir(),
): string {
  const safeName = parseTerrainArchiveName(name);
  mkdirSync(baseTmpDir, { recursive: true });
  const privateDir = mkdtempSync(join(baseTmpDir, 'sandtable-terrain-'));
  chmodSync(privateDir, 0o700);
  return join(privateDir, `${safeName}.pmtiles`);
}

/**
 * Safely write a PMTiles archive without following symbolic links at `outPath`.
 * Uses `O_NOFOLLOW` (and `O_EXCL` for default temp outputs) with `0o600` mode,
 * and checks `fstatSync(fd).isFile()` before truncating or writing bytes. Every
 * check is made by the open itself or on the open descriptor, never on the path
 * beforehand, so the file cannot be swapped between check and write.
 * `O_NONBLOCK` makes opening a FIFO fail instead of waiting for a reader.
 */
export function writeTerrainArchiveFile(
  outPath: string,
  buffer: Buffer,
  opts: WriteTerrainArchiveOptions = {},
): void {
  const exclusive = opts.exclusive ?? false;

  const flags =
    fsConstants.O_WRONLY |
    fsConstants.O_CREAT |
    (exclusive ? fsConstants.O_EXCL : 0) |
    (fsConstants.O_NOFOLLOW ?? 0) |
    (fsConstants.O_NONBLOCK ?? 0);

  let fd: number;
  try {
    fd = openSync(outPath, flags, 0o600);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ELOOP' || code === 'EMLINK') {
      throw new Error(`refusing to write terrain archive through symbolic link "${outPath}"`, {
        cause: err,
      });
    }
    if (code === 'EISDIR' || code === 'ENXIO') {
      throw new Error(`refusing to write terrain archive to non-regular file "${outPath}"`, {
        cause: err,
      });
    }
    if (code === 'EEXIST') {
      throw new Error(`refusing to overwrite existing terrain archive "${outPath}"`, {
        cause: err,
      });
    }
    throw err;
  }

  try {
    const opened = fstatSync(fd);
    if (!opened.isFile()) {
      throw new Error(`refusing to write terrain archive to non-regular file "${outPath}"`);
    }
    if (!exclusive) {
      ftruncateSync(fd, 0);
    }
    let offset = 0;
    while (offset < buffer.byteLength) {
      const written = writeSync(fd, buffer, offset, buffer.byteLength - offset);
      if (written <= 0) {
        throw new Error(`short write while writing terrain archive "${outPath}"`);
      }
      offset += written;
    }
  } finally {
    closeSync(fd);
  }
}

export interface RunTerrainCliDeps {
  manifest?: TerrainManifest;
  fetchImpl?: typeof fetch;
  uploadImpl?: typeof uploadArchive;
  log?: (msg: string) => void;
  error?: (msg: string) => void;
}

export async function runTerrainCli(
  args: readonly string[],
  deps: RunTerrainCliDeps = {},
): Promise<number> {
  const parsed = parseTerrainCliArgs(args);
  const manifest = deps.manifest ?? readTerrainManifest();
  const log = deps.log ?? console.log;
  const logError = deps.error ?? console.error;
  const upload = deps.uploadImpl ?? uploadArchive;

  if (parsed.check) {
    const errors = validateTerrainManifest(manifest);
    if (errors.length) {
      for (const e of errors) logError(`✗ ${e}`);
      return 1;
    }
    log(`✓ ${manifest.entries.length} terrain archive(s) verified against schema`);
    return 0;
  }

  if (parsed.list || args.length === 0) {
    for (const e of manifest.entries) {
      const n = countTilesForBbox(e.bbox, e.minzoom, e.maxzoom);
      log(
        `${e.name.padEnd(24)} ${e.status.padEnd(9)} z${e.minzoom}-${e.maxzoom}  ${String(n).padStart(6)} tiles  [${e.bbox.join(', ')}]`,
      );
    }
    return 0;
  }

  if (!parsed.name) {
    throw new Error('usage: npm run terrain -- <name> [--dry-run] [--upload] [--out <path>]');
  }
  const name = parseTerrainArchiveName(parsed.name);

  const entry = manifest.entries.find((e) => e.name === name);
  const bboxArg = parsed.bbox;
  const minzoomArg = parsed.minzoom;
  const maxzoomArg = parsed.maxzoom;
  const encodingArg = parsed.encoding;

  if (!entry && (!bboxArg || maxzoomArg === undefined)) {
    throw new Error(
      `unknown terrain archive "${name}" — pass --bbox W,S,E,N --maxzoom N or pick from --list`,
    );
  }

  const minzoom =
    minzoomArg !== undefined ? parseZoom(minzoomArg, '--minzoom') : (entry?.minzoom ?? 4);
  const maxzoom = maxzoomArg !== undefined ? parseZoom(maxzoomArg, '--maxzoom') : entry!.maxzoom;
  validateZoomRange(minzoom, maxzoom);

  const target: Pick<
    TerrainManifestEntry,
    'name' | 'bbox' | 'minzoom' | 'maxzoom' | 'encoding' | 'serves'
  > = {
    name,
    bbox: bboxArg ? parseBbox(bboxArg) : entry!.bbox,
    minzoom,
    maxzoom,
    encoding: parseTerrainEncoding(encodingArg ?? entry?.encoding),
    serves: entry?.serves ?? `Custom DEM extract for ${name}`,
  };

  // Checked before the dry run and before any tile is fetched or file written.
  if (parsed.upload) {
    assertUploadableTerrainArchive(name);
    if (
      !entry ||
      target.minzoom !== entry.minzoom ||
      target.maxzoom !== entry.maxzoom ||
      target.bbox.some((n, i) => n !== entry.bbox[i])
    ) {
      throw new Error(
        `refusing to upload "${name}" with an extent that differs from ${TERRAIN_MANIFEST_PATH} — drop --upload for a custom build, or change the manifest entry first`,
      );
    }
  }

  const totalTiles = countTilesForBbox(target.bbox, target.minzoom, target.maxzoom);
  const baseTmpDir = process.env.TMPDIR || tmpdir();
  const dryRunOutPath =
    parsed.out ?? join(baseTmpDir, 'sandtable-terrain-XXXXXX', `${name}.pmtiles`);
  const bucket = process.env.ASSETS_BUCKET ?? DEFAULT_ASSETS_BUCKET;
  const profile = process.env.AWS_PROFILE ?? DEFAULT_AWS_PROFILE;

  if (parsed.dryRun) {
    log(
      `[dry-run] ${target.name}: bbox=[${target.bbox.join(', ')}] z${target.minzoom}-${target.maxzoom} (${totalTiles} tiles, encoding=${target.encoding}) -> ${dryRunOutPath}`,
    );
    if (parsed.upload) {
      log(
        `[dry-run] would upload to s3://${bucket}/tiles/${target.name}.pmtiles (profile=${profile})`,
      );
    }
    return 0;
  }

  const sourceDir = parsed.sourceDir;
  const sourceTemplate = parsed.sourceUrl ?? manifest.sourceTemplate;
  const concurrencyArg = parsed.concurrency;
  let concurrency = 8;
  if (concurrencyArg !== undefined) {
    const trimmed = concurrencyArg.trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new RangeError(
        `invalid --concurrency "${concurrencyArg}" — expected a positive integer`,
      );
    }
    concurrency = Number(trimmed);
    if (!Number.isInteger(concurrency) || concurrency < 1) {
      throw new RangeError(
        `invalid --concurrency "${concurrencyArg}" — expected a positive integer`,
      );
    }
  }

  log(
    `→ building ${target.name} (${totalTiles} tiles, z${target.minzoom}-${target.maxzoom}, ${target.encoding})`,
  );
  const { buffer, stats } = await fetchTerrainArchive(target, {
    ...(sourceDir !== undefined ? { sourceDir } : { sourceTemplate }),
    // The manifest credits its own source; another one needs its own credit line.
    ...(sourceDir === undefined && sourceTemplate === manifest.sourceTemplate
      ? { attribution: manifest.attribution }
      : {}),
    ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
    concurrency,
  });

  if (stats.fetched === 0) {
    throw new Error(
      `refusing to write empty terrain archive "${target.name}": fetched 0/${stats.requested} tiles`,
    );
  }
  if (stats.missing > 0 || stats.fetched < stats.requested) {
    throw new Error(
      `refusing to write incomplete terrain archive "${target.name}": fetched ${stats.fetched}/${stats.requested} tiles (${stats.missing} missing)`,
    );
  }

  let outPath: string;
  let exclusive = false;
  if (parsed.out !== undefined) {
    outPath = parsed.out;
    mkdirSync(dirname(outPath), { recursive: true });
  } else {
    outPath = createPrivateTerrainOutPath(name, baseTmpDir);
    exclusive = true;
  }

  writeTerrainArchiveFile(outPath, buffer, { exclusive });
  log(
    `✓ wrote ${outPath} (${(stats.bytes / (1024 * 1024)).toFixed(2)} MiB; ${stats.fetched}/${stats.requested} tiles, ${stats.uniqueBlobs} unique blobs, ${stats.missing} missing)`,
  );

  if (parsed.upload) {
    log(`→ uploading to s3://${bucket}/tiles/${target.name}.pmtiles`);
    upload(outPath, target.name, bucket, profile);
    log(`done: https://sandtable.davetashner.com/assets/tiles/${target.name}.pmtiles`);
  }
  return 0;
}

async function main() {
  const code = await runTerrainCli(process.argv.slice(2));
  if (code !== 0) process.exit(code);
}

if (process.argv[1] && /fetch-terrain\.ts$/.test(process.argv[1])) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
