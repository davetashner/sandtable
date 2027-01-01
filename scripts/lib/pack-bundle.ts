/**
 * Assemble the content bundle the app fetches (ADR 0018, `sand-shn.1.1`).
 *
 * Node-only. It reads one era directory plus the part of the shared registries
 * that era reaches, and writes them into a single JSON document whose shape is
 * `ContentBundle` (`src/packs/content-bundle.ts`). Nothing here validates: the
 * browser parses the whole thing with the schema on arrival
 * (`src/packs/seed.ts`), so the schema stays the only contract. The one thing
 * parsed here is a beat's YAML front matter, which goes out as JSON.
 *
 * "The part that era reaches" is `scripts/lib/shared-refs.ts`, and is the one
 * thing here that is not a straight copy of a file. It has to exist: the
 * registries are the union of every era, and copying them whole put every
 * other campaign's cast, places and bibliography in front of a reader who
 * asked for one (`sand-shn.15`, ADR 0018's second amendment).
 *
 * The output is deterministic — files read in sorted order, no timestamp — so
 * an unchanged `content/` produces an unchanged bundle and therefore an
 * unchanged content hash in the emitted file name.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { PACK_BUNDLE_DIR, type ContentBundle } from '../../src/packs/content-bundle.js';
import { tourMinutes } from '../../src/engine/tour-length.js';
import type { Tour } from '../../src/packs/schema/index.js';
import {
  ARCHIVAL_AUDIO_FILE,
  BEATS_DIR,
  DIAGRAMS_DIR,
  PACK_FILE,
} from '../../src/packs/schema/files.js';
import { splitFrontMatter } from '../../src/packs/validate/frontmatter.js';
import { readRegistry } from './registry.js';
import { sharedFor, type SharedRegistries } from './shared-refs.js';
import { COAST_FILE, theatreFor, type Borders, type Theatre } from './theatre.js';

/** The pack the shell boots into when the URL names none (`sand-shn.1`). */
export const SEED_PACK_ID = '1914-schlieffen-marne';

/**
 * Every era directory under `content/eras`, sorted, so the build emits a
 * bundle per pack and the atlas has something to list (`sand-shn.1`). Sorted
 * by name, which is `<yyyy>-<slug>` and therefore chronological — the order
 * the atlas wants anyway.
 */
export function listPackIds(root: string): string[] {
  const dir = join(root, 'eras');
  try {
    if (!statSync(dir).isDirectory()) return [];
  } catch {
    return [];
  }
  return readdirSync(dir)
    .filter((name) => {
      try {
        return statSync(join(dir, name)).isDirectory() && existsSync(join(dir, name, PACK_FILE));
      } catch {
        return false;
      }
    })
    .sort();
}

/**
 * Map each era's `pack.json#id` (`1917-russian-revolution:pack`,
 * `1914:schlieffen-marne`) to the directory slug `?pack=` expects
 * (`1917-russian-revolution`, `1914-schlieffen-marne`).
 */
export function packEntityIds(root: string, dirs: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const dir of dirs) {
    const raw = optionalJson(join(root, 'eras', dir, PACK_FILE)) as { id?: unknown } | undefined;
    if (typeof raw?.id === 'string' && raw.id) out[raw.id] = dir;
  }
  return out;
}

/**
 * How much there is in an era, counted from the files the bundle carries, so
 * the atlas can tell a full campaign from two beats and a plan (`sand-vys.7`).
 */
export interface PackScope {
  /** Every beat, the ones inside zoom-ins and on counterfactual branches included. */
  beatCount: number;
  /** Entries in `battles.json`: every zoom-in, not all of which are battles. */
  battleCount: number;
  /** Branches, the historical one included. */
  branchCount: number;
  hasTour: boolean;
  /** Length of the first tour, the one the launcher offers. Absent without one. */
  tourMinutes?: number;
}

/**
 * What the atlas needs to draw an era without fetching its whole bundle: the
 * pack's own header, its scope, and an outline of its theatre. A few kilobytes
 * each, so the landing page costs one small request rather than one bundle per
 * era.
 */
export interface PackSummary {
  id: string;
  title: string;
  subtitle?: string;
  summary: string;
  /** Which arc the atlas files it under (`pack.json#arc`, ADR 0024). */
  arc?: string;
  timeRange: { start: string; end: string };
  region: [number, number, number, number];
  status: string;
  /** Bytes of the era's own bundle, so the atlas can be honest about the cost. */
  bytes: number;
  scope: PackScope;
  /** Absent when the coastline file is; the atlas then draws no map. */
  theatre?: Theatre;
}

/** An arc as `content/shared/arcs.json` declares it (ADR 0024, `sand-shn.14`). */
export interface ArcSummary {
  id: string;
  title: string;
  argument: string;
}

/**
 * The arc table, read from content so that adding an arc is authoring rather
 * than a code change. A missing or malformed file yields an empty table: the
 * atlas then files every era under its "Elsewhere" group and still lists all
 * of them, which is the same failure mode as an unknown slug and is far better
 * than a front door that throws. `validate:content` is what refuses the
 * malformed file loudly, at the point where an author can act on it.
 */
export function readArcs(root: string): ArcSummary[] {
  let raw: unknown;
  try {
    raw = readJson(join(root, 'shared', 'arcs.json'));
  } catch {
    return [];
  }
  const arcs = (raw as { arcs?: unknown })?.arcs;
  if (!Array.isArray(arcs)) return [];
  return arcs
    .filter((a): a is ArcSummary => {
      const o = a as Record<string, unknown>;
      return (
        typeof o?.['id'] === 'string' &&
        typeof o?.['title'] === 'string' &&
        typeof o?.['argument'] === 'string'
      );
    })
    .map((a) => ({ id: a.id, title: a.title, argument: a.argument }));
}

export function packSummary(root: string, id: string): PackSummary {
  const bundle = buildContentBundle(root, id);
  const pack = bundle.pack as Record<string, unknown>;
  const region = pack['region'] as [number, number, number, number];
  const coast = optionalJson(join(root, 'shared', 'geo', 'borders', COAST_FILE)) as
    Borders | undefined;
  return {
    id,
    title: String(pack['title'] ?? id),
    ...(pack['subtitle'] ? { subtitle: String(pack['subtitle']) } : {}),
    summary: String(pack['summary'] ?? ''),
    ...(pack['arc'] ? { arc: String(pack['arc']) } : {}),
    timeRange: pack['timeRange'] as { start: string; end: string },
    region,
    status: String(pack['status'] ?? 'seed'),
    bytes: Buffer.byteLength(serialise(bundle)),
    scope: packScope(bundle),
    ...(coast ? { theatre: theatreFor(coast, region) } : {}),
  };
}

function packScope(bundle: ContentBundle): PackScope {
  const count = (v: unknown) => (Array.isArray(v) ? v.length : 0);
  const tour = (bundle.collections['tours.json'] as Tour[] | undefined)?.[0];
  return {
    beatCount: bundle.beats.length,
    battleCount: count(bundle.collections['battles.json']),
    branchCount: count((bundle.pack as Record<string, unknown>)['branches']),
    hasTour: tour !== undefined,
    ...(tour ? { tourMinutes: tourMinutes(tour) } : {}),
  };
}

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));

function listing(dir: string, ext: string): string[] {
  try {
    if (!statSync(dir).isDirectory()) return [];
  } catch {
    return [];
  }
  return readdirSync(dir)
    .filter((n) => n.endsWith(ext))
    .sort();
}

function optionalJson(path: string): unknown {
  try {
    return readJson(path);
  } catch {
    return undefined;
  }
}

/**
 * Read one era plus `content/shared/` into a bundle.
 *
 * `root` is the `content/` directory. It is passed in rather than derived from
 * `import.meta.url` because the caller is a Vite plugin whose module is bundled
 * into the config, and Vite's own `config.root` is the honest answer there.
 */
export function buildContentBundle(root: string, id = SEED_PACK_ID): ContentBundle {
  const dir = join(root, 'eras', id);
  const shared = join(root, 'shared');

  const collections: Record<string, unknown> = {};
  for (const name of listing(dir, '.json')) {
    if (name === PACK_FILE || name === ARCHIVAL_AUDIO_FILE) continue;
    collections[name] = readJson(join(dir, name));
  }

  const beatsDir = join(dir, BEATS_DIR);
  // A file with no front matter is not a beat; `validate:content` reports it.
  const beats = listing(beatsDir, '.md').flatMap((name) => {
    const split = splitFrontMatter(readFileSync(join(beatsDir, name), 'utf8'));
    return split ? [{ file: `${BEATS_DIR}/${name}`, ...split }] : [];
  });

  const diagramsDir = join(dir, DIAGRAMS_DIR);
  const diagrams: Record<string, string> = {};
  for (const name of listing(diagramsDir, '.svg')) {
    diagrams[name.replace(/\.svg$/, '')] = readFileSync(join(diagramsDir, name), 'utf8');
  }

  const registries: SharedRegistries = {
    // One file per entity (ADR 0022), gathered back into the array the browser
    // is handed. Name order, so the bundle — and therefore its content hash —
    // does not depend on what order a filesystem happens to list a directory in.
    people: readRegistry(root, 'people'),
    places: readRegistry(root, 'places'),
    sources: readRegistry(root, 'sources'),
    // Written by `npm run media` / `npm run audio`; absent on a fresh clone
    // that has not run them, and an empty manifest is the honest stand-in.
    media: optionalJson(join(shared, 'media', 'index.json')) ?? {
      generatedAt: '',
      base: '/assets/media/',
      entries: [],
    },
    audio: optionalJson(join(shared, 'audio', 'index.json')) ?? {
      generatedAt: '',
      base: '/assets/audio/',
      entries: [],
    },
  };

  // The era half first, then the registries narrowed against it: what is
  // scanned for references is exactly what the bundle ships.
  const era = { id, pack: readJson(join(dir, PACK_FILE)), collections, beats, diagrams };
  const narrowed = sharedFor(registries, era);
  return {
    ...era,
    collections: stripCollectionAuthorNotes(collections),
    shared: {
      ...narrowed,
      places: stripAuthorNotes(narrowed.places),
      media: stripMediaPipelineMetadata(narrowed.media),
      audio: stripAudioPipelineMetadata(narrowed.audio),
    },
  };
}

/**
 * Omit pipeline-only fields on media/audio index entries before emitting the
 * wire bundle (ADR 0018). The browser renders `credit`, `caption`, `originalUrl`,
 * `variants` (`src`, `width`) and audio `sources` (`src`, `type`); `dir`,
 * `licence`, `loudness`, `bpm`, `key`, `bitrateKbps` and `bytes` are checked
 * at build/validation time and never read in the app.
 */
function stripMediaVariantMeta(variants: unknown): unknown {
  if (!Array.isArray(variants)) return variants;
  return variants.map((v) => {
    if (!v || typeof v !== 'object') return v;
    const { height: _h, type: _t, ...rest } = v as Record<string, unknown>;
    return rest;
  });
}

function stripMediaPipelineMetadata(media: unknown): unknown {
  if (!media || typeof media !== 'object') return media;
  const m = media as Record<string, unknown>;
  if (!Array.isArray(m['entries'])) return media;
  return {
    ...m,
    entries: m['entries'].map((entry) => {
      if (!entry || typeof entry !== 'object') return entry;
      const { dir: _d, licence: _l, ...rest } = entry as Record<string, unknown>;
      return {
        ...rest,
        ...('original' in rest && rest['original'] && typeof rest['original'] === 'object'
          ? {
              original: { src: (rest['original'] as Record<string, unknown>)['src'] },
            }
          : {}),
        ...('variants' in rest ? { variants: stripMediaVariantMeta(rest['variants']) } : {}),
        ...('unaltered' in rest ? { unaltered: stripMediaVariantMeta(rest['unaltered']) } : {}),
      };
    }),
  };
}

function stripAudioPipelineMetadata(audio: unknown): unknown {
  if (!audio || typeof audio !== 'object') return audio;
  const a = audio as Record<string, unknown>;
  if (!Array.isArray(a['entries'])) return audio;
  return {
    ...a,
    entries: a['entries'].map((entry) => {
      if (!entry || typeof entry !== 'object') return entry;
      const {
        dir: _d,
        licence: _l,
        loudness: _ld,
        bpm: _b,
        key: _k,
        ...rest
      } = entry as Record<string, unknown>;
      return {
        ...rest,
        ...(Array.isArray(rest['sources'])
          ? {
              sources: rest['sources'].map((s) => {
                if (!s || typeof s !== 'object') return s;
                const { bitrateKbps: _br, bytes: _by, ...kept } = s as Record<string, unknown>;
                return kept;
              }),
            }
          : {}),
      };
    }),
  };
}

/**
 * Omit internal authoring `notes` on routes, tracks and places before emitting
 * the wire bundle (ADR 0018). The browser never displays them — `Source.notes`
 * is the one `notes` field the bibliography renders and stays intact.
 */
function stripAuthorNotes(items: unknown): unknown {
  if (!Array.isArray(items)) return items;
  return items.map((item) => {
    if (!item || typeof item !== 'object' || !('notes' in item)) return item;
    const copy = { ...(item as Record<string, unknown>) };
    delete copy['notes'];
    return copy;
  });
}

function stripCollectionAuthorNotes(collections: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...collections };
  if ('routes.json' in out) out['routes.json'] = stripAuthorNotes(out['routes.json']);
  if ('tracks.json' in out) out['tracks.json'] = stripAuthorNotes(out['tracks.json']);
  if (Array.isArray(out['battles.json'])) {
    out['battles.json'] = out['battles.json'].map((battle) => {
      if (!battle || typeof battle !== 'object' || !('routes' in battle)) return battle;
      const b = battle as Record<string, unknown>;
      return { ...b, routes: stripAuthorNotes(b['routes']) };
    });
  }
  return out;
}

/**
 * The bundle as it goes on the wire.
 *
 * U+2028 and U+2029 are legal in JSON and are escaped here because the same
 * string is also embedded as a JavaScript expression when Vitest inlines the
 * bundle instead of serving it.
 */
export function contentBundleJson(root: string, id = SEED_PACK_ID): string {
  return serialise(buildContentBundle(root, id));
}

function serialise(bundle: ContentBundle): string {
  return JSON.stringify(bundle)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/** `pack/<id>-<hash>.json` — content-addressed, so the deploy can call it immutable. */
export function bundleFileName(json: string, id = SEED_PACK_ID): string {
  const hash = createHash('sha256').update(json).digest('hex').slice(0, 8);
  return `${PACK_BUNDLE_DIR}/${id}-${hash}.json`;
}
