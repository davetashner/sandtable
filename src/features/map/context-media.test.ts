import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildContentBundle } from '../../../scripts/lib/pack-bundle.js';
import { buildMediaPinLayers, mediaPins } from '../../engine/layers/media-pins.js';
import type { ContentBundle } from '../../packs/content-bundle.js';
import type { MediaIndex, MediaIndexEntry } from '../../packs/media-index.js';
import { buildPackIndex } from '../../packs/pack-index.js';
import {
  Battle,
  BeatFrontMatter,
  CasualtyRecord,
  CausalLink,
  DecisionPoint,
  Document,
  Event,
  Formation,
  Historiography,
  Media,
  Pack,
  Person,
  PersonTrack,
  Place,
  Route,
  ScienceCard,
  ScoreEntry,
  Source,
  SupplyLine,
  Tally,
  TechCard,
  Timetable,
  Tour,
  Vignette,
} from '../../packs/schema/index.js';
import { packIndex, seed, type SeedPack } from '../../packs/seed.js';
import { mediaForContext } from './context-media.js';

const MONS_ID = 'media:scene/1914-mons-royal-fusiliers/royal-fusiliers-mons-colorized';
const PARIS_AUTOS_ID = 'media:scene/1914-paris-requisition-autos/requisition-des-autos-1914-08-05';
const FORT_LONCIN_ID = 'media:scene/1914-fort-loncin-destroyed/panzerfort-loncin-1914';
const MIDWAY_GUARD_ID =
  'media:scene/1942-midway-hiryu-survivors-guard/hiryu-survivors-guard-midway-1942-06';

function parseBundle(bundle: ContentBundle): SeedPack {
  const col = (file: string): unknown => bundle.collections[file] ?? [];
  return {
    id: bundle.id,
    pack: Pack.parse(bundle.pack),
    events: Event.array().parse(col('events.json')),
    battles: Battle.array().parse(col('battles.json')),
    formations: Formation.array().parse(col('formations.json')),
    routes: Route.array().parse(col('routes.json')),
    beats: bundle.beats.map(({ file, data, body }) => ({
      ...BeatFrontMatter.parse(data),
      body,
      file,
    })),
    sources: Source.array().parse(bundle.shared.sources),
    places: Place.array().parse(bundle.shared.places),
    people: Person.array().parse(bundle.shared.people),
    tech: TechCard.array().parse(col('tech.json')),
    science: ScienceCard.array().parse(col('science.json')),
    documents: Document.array().parse(col('documents.json')),
    historiography: Historiography.array().parse(col('historiography.json')),
    links: CausalLink.array().parse(col('links.json')),
    cast: [],
    decisions: DecisionPoint.array().parse(col('decisions.json')),
    clocks: Timetable.array().parse(col('clocks.json')),
    tallies: Tally.array().parse(col('tallies.json')),
    supply: SupplyLine.array().parse(col('supply.json')),
    casualties: CasualtyRecord.array().parse(col('casualties.json')),
    vignettes: Vignette.array().parse(col('vignettes.json')),
    tours: Tour.array().parse(col('tours.json')),
    score: ScoreEntry.array().parse(col('score.json')),
    tracks: PersonTrack.array().parse(col('tracks.json')),
    diagrams: bundle.diagrams,
  };
}

function walkManifests(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== '.derived') walkManifests(p, out);
    } else if (name === 'media.json') out.push(p);
  }
  return out;
}

function inRegion([lng, lat]: readonly [number, number], region: readonly number[]): boolean {
  const [west, south, east, north] = region;
  return lng >= west! && lng <= east! && lat >= south! && lat <= north!;
}

describe('mediaForContext and production sightline provenance (sand-4ft.8)', () => {
  const fullIndex = JSON.parse(
    readFileSync('content/shared/media/index.json', 'utf8'),
  ) as MediaIndex;
  const pearlBundle = buildContentBundle('content', '1941-pearl-harbor');
  const pearlPack = parseBundle(pearlBundle);
  const pearlIndex = buildPackIndex(pearlPack);
  const pearlBundledMedia = (pearlBundle.shared.media as MediaIndex).entries;

  const petrogradPhoto: MediaIndexEntry = {
    id: 'media:scene/1917-petrograd/nevsky-prospekt',
    dir: 'scenes/test',
    original: { src: 'scenes/test/photo.jpg', width: 1200, height: 800, type: 'image/jpeg' },
    variants: [],
    width: 1200,
    height: 800,
    caption: 'Synthetic 1917 control photograph.',
    credit: 'Archive credit.',
    licence: 'public domain',
    colorized: false,
    present: true,
    cameraLocation: [30.335, 59.934],
    cameraBearing: 90,
    cameraBasis: 'verified',
  };
  const allEntries = [...fullIndex.entries, petrogradPhoto];

  it('prevents cross-era exposure across real production 1914 and 1941 packs', () => {
    const visible1914 = mediaForContext(seed, packIndex, undefined, allEntries);
    const geo1914 = visible1914.filter((e) => e.cameraLocation).map((e) => e.id);
    expect(geo1914).toEqual([MONS_ID, PARIS_AUTOS_ID]);
    expect(visible1914.some((e) => e.id === petrogradPhoto.id)).toBe(false);

    // 1941-pearl-harbor currently ships no published scene with an archive- or
    // landmark-established camera position, and must never inherit 1914 or 1917 pins.
    const visible1941 = mediaForContext(pearlPack, pearlIndex, undefined, allEntries);
    const geo1941 = visible1941.filter((e) => e.cameraLocation).map((e) => e.id);
    expect(geo1941).toEqual([]);
    expect(visible1941.some((e) => e.id === MONS_ID)).toBe(false);
    expect(visible1941.some((e) => e.id === PARIS_AUTOS_ID)).toBe(false);
    expect(visible1941.some((e) => e.id === petrogradPhoto.id)).toBe(false);
  });

  it('refuses ungrounded camera locations on composite plates and featureless close-ups', () => {
    // Regression guard: Fort Loncin is a two-panel close-up plate without a single
    // camera position, and Midway 80-G-79984-28 is a close-up against a steel wall
    // whose archive caption names only "Midway" without identifying an island or site.
    const loncin = fullIndex.entries.find((e) => e.id === FORT_LONCIN_ID);
    const midway = fullIndex.entries.find((e) => e.id === MIDWAY_GUARD_ID);
    expect(loncin?.cameraLocation).toBeUndefined();
    expect(midway?.cameraLocation).toBeUndefined();

    const oahu = pearlIndex.battles.get('1941-pearl-harbor:oahu')!;
    const otherOpenings = pearlIndex.battles.get('1941-pearl-harbor:the-other-openings')!;
    const epilogue = pearlIndex.battles.get('1941-pearl-harbor:the-six-months')!;
    for (const battle of [oahu, otherOpenings, epilogue]) {
      expect(
        mediaForContext(pearlPack, pearlIndex, battle, pearlBundledMedia).filter(
          (e) => e.cameraLocation,
        ),
      ).toEqual([]);
    }
  });

  it('restricts 1914 battle zoom-ins to photographs linked to that battle only', () => {
    const liege = packIndex.battles.get('1914:liege')!;
    const marne = packIndex.battles.get('1914:marne')!;
    const frontiersNorth = packIndex.battles.get('1914:frontiers-north')!;

    const frontiersGeo = mediaForContext(seed, packIndex, frontiersNorth, fullIndex.entries).filter(
      (e) => e.cameraLocation,
    );
    expect(frontiersGeo.map((e) => e.id)).toEqual([MONS_ID]);
    expect(frontiersGeo[0]!.cameraBasis).toBe('estimated');
    expect(frontiersGeo[0]!.cameraLocation).toEqual([3.9524, 50.4544]);
    expect(frontiersGeo[0]!.cameraBearing).toBe(3);
    expect(inRegion(frontiersGeo[0]!.cameraLocation!, frontiersNorth.region)).toBe(true);

    // Liège and Marne do not inherit Mons or campaign-level Paris Esplanade des Invalides
    expect(
      mediaForContext(seed, packIndex, liege, fullIndex.entries).filter((e) => e.cameraLocation),
    ).toEqual([]);
    expect(
      mediaForContext(seed, packIndex, marne, fullIndex.entries).filter((e) => e.cameraLocation),
    ).toEqual([]);
  });

  it('ships every committed geolocated entry with published self-hosted variants and honest provenance', () => {
    const manifests = walkManifests('content/shared/media').map((p) =>
      Media.parse(JSON.parse(readFileSync(p, 'utf8'))),
    );
    const geolocatedManifests = manifests.filter((m) => m.cameraLocation);
    const geolocatedIndex = fullIndex.entries.filter((e) => e.cameraLocation);

    expect(geolocatedManifests.map((m) => m.id)).toEqual([MONS_ID, PARIS_AUTOS_ID]);
    expect(geolocatedIndex.map((e) => e.id)).toEqual(geolocatedManifests.map((m) => m.id));

    // Each committed geolocated photo names its public plaza in the archive caption and
    // estimates exact camera coordinates + bearing from surveyed landmarks in the frame.
    for (const manifest of geolocatedManifests) {
      expect(manifest.cameraBasis).toBe('estimated');
      expect(manifest.cameraBearing).toBeTypeOf('number');
      expect(manifest.notes).toMatch(/Archive caption .* establishes/);
      expect(manifest.notes).toMatch(/not recorded in the archive/);
      expect(manifest.review?.frameChecked).toBe(true);
    }

    // Regression guard: every committed entry carrying cameraLocation must be published
    // (`present: true` with derived WebP variants), so clicking a sightline pin opens
    // the photograph rather than "Picture not in this build".
    for (const entry of geolocatedIndex) {
      expect(entry.cameraBasis).toBe('estimated');
      expect(entry.cameraBearing).toBeTypeOf('number');
      expect(entry.present).toBe(true);
      expect(entry.variants.length).toBeGreaterThan(0);
    }

    // Battle-zoom Mons sightline pin renders the full FOV wedge + dashed approximate halo stack
    const sightlineEntries = mediaForContext(
      seed,
      packIndex,
      packIndex.battles.get('1914:frontiers-north')!,
      fullIndex.entries,
    );
    const sightlinePins = mediaPins(sightlineEntries);
    expect(sightlinePins).toHaveLength(1);
    expect(sightlinePins[0]!.estimated).toBe(true);
    expect(sightlinePins[0]!.bearing).toBe(3);
    expect(buildMediaPinLayers({ entries: sightlineEntries }).map((l) => l.id)).toEqual([
      'media-sightlines',
      'media-pin-approx',
      'media-pins',
      'media-pin-icons',
    ]);
  });
});
