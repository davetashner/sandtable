/**
 * The pack, indexed: every entity by id, and every time as epoch ms.
 *
 * The pack arrives as arrays in file order, which is right for listing and
 * wrong for looking up. Built once when the pack is parsed (`seed.ts`), so a
 * card id, a label or a beat's dates cost a `Map` read wherever they are asked
 * for — several of those places ask on every tick of the clock.
 *
 * `score` is the one family that is absent: its entries match a moment and
 * carry no id of their own.
 */
import { allFormations } from '../engine/formations.js';
import type { Span, Spans } from '../engine/spans.js';
import type { SeedPack } from './seed.js';

type ById<T> = ReadonlyMap<string, T>;

/** The seed's collections whose entries have ids, one map each. */
const FAMILIES = [
  'battles',
  'beats',
  'sources',
  'places',
  'people',
  'tech',
  'science',
  'documents',
  'historiography',
  'links',
  'cast',
  'decisions',
  'clocks',
  'tallies',
  'supply',
  'casualties',
  'vignettes',
  'tours',
  'tracks',
] as const satisfies readonly (keyof SeedPack)[];

type Family = (typeof FAMILIES)[number];

type FamilyMaps = { readonly [K in Family]: ById<SeedPack[K][number]> };

export interface PackIndex extends FamilyMaps {
  /**
   * The campaign's events plus the ones on each battle's sub-timeline: beats,
   * decisions and documents name both kinds in the same `links.events`.
   */
  readonly events: ById<SeedPack['events'][number]>;
  /**
   * The battle whose sub-timeline an event is on, for the ones that are not the
   * campaign's own. Its instant is only sure to be on that battle's clock: an
   * epilogue's events fall years outside the campaign (ADR 0015).
   */
  readonly battleOfEvent: ById<string>;
  /** The campaign's routes plus the ones a zoom-in brings with it. */
  readonly routes: ById<SeedPack['routes'][number]>;
  /**
   * The campaign's order of battle plus the corps and divisions a zoom-in
   * brings with it: a token clicked inside a battle is one of those
   * (sand-y0u.29).
   */
  readonly formations: ById<SeedPack['formations'][number]>;
  readonly branches: ById<SeedPack['pack']['branches'][number]>;
  readonly sides: ById<SeedPack['pack']['sides'][number]>;
  /** The cast by who they are (`person:…`) rather than by their entry's id. */
  readonly castByPerson: ById<SeedPack['cast'][number]>;
  /** What to call an entity, whichever family it belongs to. */
  readonly labels: ById<string>;
  /** When each dated entity happens. A tech card with no date has no entry. */
  readonly spans: {
    readonly events: Spans;
    readonly battles: Spans;
    readonly beats: Spans;
    readonly decisions: Spans;
    readonly vignettes: Spans;
    readonly casualties: Spans;
    readonly tech: Spans;
    readonly science: Spans;
    readonly documents: Spans;
  };
}

/** First declaration wins, as `Array.find` had it. */
function indexBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T> {
  const out = new Map<string, T>();
  for (const item of items) if (!out.has(key(item))) out.set(key(item), item);
  return out;
}

type Ends = { start: string; end: string } | string | undefined;

function spansBy<T extends { id: string }>(items: readonly T[], when: (item: T) => Ends): Spans {
  const out = new Map<string, Span>();
  for (const item of items) {
    const w = when(item);
    if (w === undefined || out.has(item.id)) continue;
    const [start, end] = typeof w === 'string' ? [w, w] : [w.start, w.end];
    out.set(item.id, { from: Date.parse(start), to: Date.parse(end) });
  }
  return out;
}

export function buildPackIndex(seed: SeedPack): PackIndex {
  const families = Object.fromEntries(
    FAMILIES.map((f) => [f, indexBy(seed[f] as readonly { id: string }[], (e) => e.id)]),
  ) as unknown as FamilyMaps;
  // `seed.events` and `seed.routes` stay the campaign's own, for listing.
  const allEvents = [...seed.events, ...seed.battles.flatMap((b) => b.events ?? [])];
  const battleOfEvent = new Map<string, string>();
  const campaignEvents = new Set(seed.events.map((e) => e.id));
  for (const b of seed.battles)
    for (const e of b.events ?? [])
      if (!campaignEvents.has(e.id) && !battleOfEvent.has(e.id)) battleOfEvent.set(e.id, b.id);
  const allRoutes = [...seed.routes, ...seed.battles.flatMap((b) => b.routes ?? [])];
  const formations = indexBy(allFormations(seed.formations, seed.battles), (f) => f.id);

  // The order is the precedence, should two families ever share an id.
  const labels = new Map<string, string>();
  const name = (id: string, label: string) => {
    if (!labels.has(id)) labels.set(id, label);
  };
  for (const p of seed.people) name(p.id, p.name);
  for (const family of [
    seed.decisions,
    seed.clocks,
    seed.tallies,
    seed.supply,
    seed.casualties,
    seed.vignettes,
    seed.tech,
    seed.science,
    seed.documents,
    seed.historiography,
    allEvents,
    seed.battles,
  ])
    for (const e of family) name(e.id, e.title);
  for (const f of formations.values()) name(f.id, f.name);
  for (const p of seed.places) name(p.id, p.name);
  for (const b of seed.beats) name(b.id, b.title);
  for (const l of seed.links) {
    if (l.fromLabel) name(l.from, l.fromLabel);
    if (l.toLabel) name(l.to, l.toLabel);
  }

  return {
    ...families,
    events: indexBy(allEvents, (e) => e.id),
    battleOfEvent,
    routes: indexBy(allRoutes, (r) => r.id),
    formations,
    branches: indexBy(seed.pack.branches, (b) => b.id),
    sides: indexBy(seed.pack.sides, (s) => s.id),
    castByPerson: indexBy(seed.cast, (c) => c.person),
    labels,
    spans: {
      events: spansBy(allEvents, (e) => (e.timeRange && !e.at ? e.timeRange : e.at)),
      battles: spansBy(seed.battles, (b) => b.timeRange),
      beats: spansBy(seed.beats, (b) => ({ start: b.from, end: b.to })),
      decisions: spansBy(seed.decisions, (d) => d.at),
      vignettes: spansBy(seed.vignettes, (v) => v.at),
      casualties: spansBy(seed.casualties, (c) => c.timeRange),
      tech: spansBy(seed.tech, (t) => t.introduced.at),
      science: spansBy(seed.science, (c) => c.at),
      documents: spansBy(seed.documents, (d) => d.date),
    },
  };
}
