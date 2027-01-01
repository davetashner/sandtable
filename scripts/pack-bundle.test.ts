/**
 * The build step that assembles the fetched content bundle (ADR 0018).
 *
 * The browser re-validates every field with the schema, so what matters here
 * is not the content but the two properties the deployment depends on: that
 * nothing in `content/` is left out, and that the same tree always produces
 * the same bytes — otherwise the content hash in the file name changes on
 * every build and the immutable cache header is a lie.
 */
import { describe, expect, it } from 'vitest';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { ContentBundle } from '../src/packs/content-bundle.js';
import { SHARED_REGISTRY_DIRS } from '../src/packs/schema/files.js';
import { readRegistry } from './lib/registry.js';
import { validateContent } from '../src/packs/validate/validate.js';
import { splitFrontMatter } from '../src/packs/validate/frontmatter.js';
import { readContent } from './lib/read-content.js';
import {
  SEED_PACK_ID,
  buildContentBundle,
  bundleFileName,
  contentBundleJson,
  listPackIds,
  packSummary,
} from './lib/pack-bundle.js';

const CONTENT = join(process.cwd(), 'content');
const ERA = join(CONTENT, 'eras', SEED_PACK_ID);

describe('buildContentBundle', () => {
  const bundle = buildContentBundle(CONTENT);

  it('carries every JSON collection in the era directory', () => {
    const onDisk = readdirSync(ERA)
      .filter((f) => f.endsWith('.json') && f !== 'pack.json' && f !== 'archival-audio.json')
      .sort();
    expect(Object.keys(bundle.collections).sort()).toEqual(onDisk);
  });

  it('leaves out the list of recordings to splice, which is for Audio Studio', () => {
    const root = mkdtempSync(join(tmpdir(), 'sandtable-bundle-'));
    try {
      const era = join(root, 'eras', 'test');
      mkdirSync(era, { recursive: true });
      for (const name of ['pack.json', 'events.json', 'archival-audio.json'])
        writeFileSync(join(era, name), '[]');
      expect(Object.keys(buildContentBundle(root, 'test').collections)).toEqual(['events.json']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('carries every beat and every schematic', () => {
    const beats = readdirSync(join(ERA, 'beats')).filter((f) => f.endsWith('.md'));
    const diagrams = readdirSync(join(ERA, 'diagrams')).filter((f) => f.endsWith('.svg'));
    expect(bundle.beats).toHaveLength(beats.length);
    expect(Object.keys(bundle.diagrams)).toHaveLength(diagrams.length);
    // Split here, so that the browser needs no YAML parser.
    for (const { file, data, body } of bundle.beats)
      expect({ data, body }).toEqual(splitFrontMatter(readFileSync(join(ERA, file), 'utf8')));
  });

  it('joins the shared registries and the generated manifests', () => {
    expect(bundle.shared.people).toBeInstanceOf(Array);
    expect(bundle.shared.places).toBeInstanceOf(Array);
    expect(bundle.shared.sources).toBeInstanceOf(Array);
    expect(bundle.shared.media).toHaveProperty('entries');
    expect(bundle.shared.audio).toHaveProperty('entries');
  });

  it('omits authoring-only notes on routes, tracks and places while keeping Source.notes', () => {
    const routes = bundle.collections['routes.json'] as { notes?: unknown }[];
    const tracks = bundle.collections['tracks.json'] as { notes?: unknown }[];
    const battles = bundle.collections['battles.json'] as { routes?: { notes?: unknown }[] }[];
    const places = bundle.shared.places as { notes?: unknown }[];
    const sources = bundle.shared.sources as { notes?: unknown }[];

    expect(routes.every((r) => r.notes === undefined)).toBe(true);
    expect(tracks.every((t) => t.notes === undefined)).toBe(true);
    expect(battles.every((b) => (b.routes ?? []).every((r) => r.notes === undefined))).toBe(true);
    expect(places.every((p) => p.notes === undefined)).toBe(true);
    expect(sources.some((s) => typeof s.notes === 'string' && s.notes.length > 0)).toBe(true);

    const mediaEntries = (bundle.shared.media as { entries: Record<string, unknown>[] }).entries;
    const audioEntries = (bundle.shared.audio as { entries: Record<string, unknown>[] }).entries;
    expect(mediaEntries.every((e) => e['dir'] === undefined && e['licence'] === undefined)).toBe(
      true,
    );
    expect(mediaEntries.every((e) => typeof e['credit'] === 'string')).toBe(true);
    expect(
      audioEntries.every(
        (e) => e['dir'] === undefined && e['licence'] === undefined && e['loudness'] === undefined,
      ),
    ).toBe(true);
    expect(audioEntries.every((e) => typeof e['credit'] === 'string')).toBe(true);
  });
});

// ------------------------------------------------ shared registries, per era

/**
 * The registries are the union of every era; a bundle carries the part its own
 * era reaches (`sand-shn.15`, ADR 0018's second amendment). The size win is
 * the reason and is measured by `npm run bundle:budget`; what is worth a test
 * is the failure it could cause instead — an entity that resolves in the
 * validator and is missing in the browser, which no gate would otherwise see.
 */
const REGISTRY = join(CONTENT, 'shared');
const registryIds = (): Map<string, string> => {
  const out = new Map<string, string>();
  // The three registries are a directory of one file per entity (ADR 0022);
  // the two generated indexes are still one file with an `entries` array.
  for (const dir of SHARED_REGISTRY_DIRS)
    for (const e of readRegistry<{ id: string }>(CONTENT, dir)) out.set(e.id, dir);
  for (const kind of ['media', 'audio'] as const) {
    const path = join(REGISTRY, kind, 'index.json');
    if (!existsSync(path)) continue;
    const { entries } = JSON.parse(readFileSync(path, 'utf8')) as { entries: { id: string }[] };
    for (const e of entries) out.set(e.id, kind);
  }
  return out;
};

/** Every shared entity a bundle carries, whichever registry it came from. */
function carried(bundle: ContentBundle): Set<string> {
  const of = (v: unknown) => (v as { id: string }[]).map((e) => e.id);
  const entries = (v: unknown) => (v as { entries: { id: string }[] }).entries.map((e) => e.id);
  return new Set([
    ...of(bundle.shared.people),
    ...of(bundle.shared.places),
    ...of(bundle.shared.sources),
    ...entries(bundle.shared.media),
    ...entries(bundle.shared.audio),
  ]);
}

describe('the shared registries a bundle carries (sand-shn.15)', () => {
  const all = registryIds();
  const ids = listPackIds('content');

  it('is a subset of the registry, not the whole of it', () => {
    // 1915 is a seed pack that names three works and nobody; if it is carrying
    // the 1914 cast, the narrowing has stopped working.
    const trimmed = ids.filter((id) => carried(buildContentBundle(CONTENT, id)).size < all.size);
    expect(trimmed).toEqual(ids);
  });

  it('leaves nothing dangling: every shared id in a bundle is in that bundle', () => {
    // Deliberately not the emitter's own walk — this re-reads the finished
    // bytes and asks the question the browser will ask.
    const ID = /(?<![a-z0-9._/-])[a-z0-9][a-z0-9-]*:[a-z0-9][a-z0-9._/-]*/g;
    for (const id of ids) {
      const json = contentBundleJson(CONTENT, id);
      const has = carried(buildContentBundle(CONTENT, id));
      const missing = [...new Set(json.match(ID) ?? [])]
        .filter((token) => all.has(token) && !has.has(token))
        .sort();
      expect({ pack: id, missing }).toEqual({ pack: id, missing: [] });
    }
  });

  it('carries everything the validator resolved for that pack', () => {
    // The validator is the other answer to "what does this era reference".
    // Two answers that disagree is how a dangling reference reaches production
    // without CI noticing, so they are held against each other here.
    const { content } = readContent('content');
    const { sharedRefs } = validateContent(content);
    for (const id of ids) {
      const has = carried(buildContentBundle(CONTENT, id));
      // The index no longer lags the manifests: `npm run media` was run over
      // all 90 of them (sand-shn.16), `scripts/media-index-backlog.txt` is
      // gone, and section 6 of `scripts/check-content.sh` fails the build if
      // the two ever drift again. So the `all.has(ref)` guard this filter used
      // to carry — which excused an id the registry never held — is a no-op,
      // and every reference the validator resolved must now be carried.
      const missing = (sharedRefs[id] ?? []).filter((ref) => !has.has(ref));
      expect({ pack: id, missing }).toEqual({ pack: id, missing: [] });
    }
    // …and the validator must have had something to say about the seed pack,
    // or this test would pass by resolving nothing at all.
    expect((sharedRefs[SEED_PACK_ID] ?? []).length).toBeGreaterThan(20);
  });

  it('carries the portrait of everyone it carries', () => {
    // `portraitFor` (src/packs/media-index.ts) looks a picture up by its
    // sitter, so a portrait's own id need appear nowhere in the era. This is
    // the one reference the byte scan cannot see.
    const media = JSON.parse(readFileSync(join(REGISTRY, 'media', 'index.json'), 'utf8')) as {
      entries: { id: string; person?: string }[];
    };
    for (const id of ids) {
      const bundle = buildContentBundle(CONTENT, id);
      const has = carried(bundle);
      const people = new Set((bundle.shared.people as { id: string }[]).map((p) => p.id));
      const missing = media.entries
        .filter((e) => e.person !== undefined && people.has(e.person) && !has.has(e.id))
        .map((e) => e.id);
      expect({ pack: id, missing }).toEqual({ pack: id, missing: [] });
    }
  });
});

describe('the emitted file name', () => {
  it('is a function of the bytes alone, so an unchanged tree keeps its URL', () => {
    const a = contentBundleJson(CONTENT);
    const b = contentBundleJson(CONTENT);
    expect(a).toBe(b);
    expect(bundleFileName(a)).toBe(bundleFileName(b));
    expect(bundleFileName(a)).toMatch(/^pack\/1914-schlieffen-marne-[0-9a-f]{8}\.json$/);
  });

  it('changes when the content does', () => {
    expect(bundleFileName('{"id":"a"}')).not.toBe(bundleFileName('{"id":"b"}'));
  });
});

describe('many packs (sand-shn.1)', () => {
  it('lists every era directory that has a pack.json, chronologically', () => {
    const ids = listPackIds('content');
    expect(ids).toContain(SEED_PACK_ID);
    expect(ids.length).toBeGreaterThan(1);
    // `<yyyy>-<slug>` sorts chronologically, which is the order the atlas wants.
    expect([...ids].sort()).toEqual(ids);
  });

  it('summarises a pack from its own header, without its bundle', () => {
    const s = packSummary('content', SEED_PACK_ID);
    expect(s.id).toBe(SEED_PACK_ID);
    expect(s.title).toMatch(/Schlieffen/);
    expect(s.timeRange.start).toMatch(/^1914-/);
    expect(s.region).toHaveLength(4);
    // The atlas is honest about what opening an era costs.
    expect(s.bytes).toBeGreaterThan(1000);
  });

  it('counts what each era holds, for the atlas (sand-vys.7)', () => {
    for (const id of listPackIds('content')) {
      const dir = join(CONTENT, 'eras', id);
      const read = (name: string): unknown[] =>
        existsSync(join(dir, name))
          ? (JSON.parse(readFileSync(join(dir, name), 'utf8')) as unknown[])
          : [];
      const { scope } = packSummary('content', id);
      expect(scope.beatCount).toBe(
        readdirSync(join(dir, 'beats')).filter((f) => f.endsWith('.md')).length,
      );
      expect(scope.battleCount).toBe(read('battles.json').length);
      expect(scope.branchCount).toBeGreaterThan(0);
      expect(scope.hasTour).toBe(read('tours.json').length > 0);
      expect(scope.tourMinutes !== undefined).toBe(scope.hasTour);
    }
    expect(packSummary('content', SEED_PACK_ID).scope.tourMinutes).toBeGreaterThan(5);
  });

  it('draws every era its theatre, and keeps the index small', () => {
    const all = listPackIds('content').map((id) => packSummary('content', id));
    for (const s of all) expect(s.theatre?.land).toMatch(/^M/);
    expect(gzipSync(JSON.stringify(all)).byteLength / all.length).toBeLessThan(3000);
  });

  it('gives every pack its own content-addressed file name', () => {
    const ids = listPackIds('content');
    const names = ids.map((id) => bundleFileName(contentBundleJson('content', id), id));
    expect(new Set(names).size).toBe(names.length);
    for (const [i, name] of names.entries()) expect(name).toContain(ids[i]!);
  });
});
