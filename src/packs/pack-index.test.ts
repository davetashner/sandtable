import { afterEach, describe, expect, it, vi } from 'vitest';
import { selectBeat } from '../engine/beats.js';
import { allFormations } from '../engine/formations.js';
import { recordsToDate, vignettesFor } from '../engine/human.js';
import { buildPackIndex } from './pack-index.js';
import { packIndex, seed } from './seed.js';

/** Every family with ids, beside the array it was indexed from. */
const FAMILIES = {
  events: [...seed.events, ...seed.battles.flatMap((b) => b.events ?? [])],
  battles: seed.battles,
  formations: allFormations(seed.formations, seed.battles),
  routes: [...seed.routes, ...seed.battles.flatMap((b) => b.routes ?? [])],
  beats: seed.beats,
  sources: seed.sources,
  places: seed.places,
  people: seed.people,
  tech: seed.tech,
  science: seed.science,
  documents: seed.documents,
  historiography: seed.historiography,
  links: seed.links,
  cast: seed.cast,
  decisions: seed.decisions,
  clocks: seed.clocks,
  tallies: seed.tallies,
  supply: seed.supply,
  casualties: seed.casualties,
  vignettes: seed.vignettes,
  tours: seed.tours,
  tracks: seed.tracks,
  branches: seed.pack.branches,
  sides: seed.pack.sides,
} as const;

afterEach(() => vi.restoreAllMocks());

describe('PackIndex', () => {
  it.each(Object.entries(FAMILIES))('resolves every one of the %s by id', (family, items) => {
    const map = packIndex[family as keyof typeof FAMILIES] as ReadonlyMap<string, unknown>;
    expect(items.length).toBeGreaterThan(0);
    expect(map).toBeInstanceOf(Map);
    expect(map.size).toBe(new Set(items.map((e) => e.id)).size);
    for (const e of items) expect(map.get(e.id)).toBe(items.find((x) => x.id === e.id));
    expect(map.get('nothing:here')).toBeUndefined();
  });

  it('leaves out no collection of the seed pack but the score, which has no ids', () => {
    const arrays = Object.entries(seed)
      .filter(([, v]) => Array.isArray(v))
      .map(([k]) => k);
    expect(arrays.filter((k) => !(k in packIndex))).toEqual(['score']);
  });

  it('looks up without scanning: no array method runs once it is built', () => {
    const ids = Object.entries(FAMILIES).map(([f, items]) => [f, items.at(-1)!.id] as const);
    const scans = [
      vi.spyOn(Array.prototype, 'find'),
      vi.spyOn(Array.prototype, 'findIndex'),
      vi.spyOn(Array.prototype, 'filter'),
    ];
    const found = [];
    for (const [f, id] of ids) found.push(packIndex[f as keyof typeof FAMILIES].get(id));
    const calls = scans.map((s) => s.mock.calls.length);
    vi.restoreAllMocks();
    expect(found).not.toContain(undefined);
    expect(calls).toEqual([0, 0, 0]);
  });

  it('finds the cast by person, and a label for anything a chip can name', () => {
    for (const c of seed.cast) expect(packIndex.castByPerson.get(c.person)?.person).toBe(c.person);
    expect(packIndex.labels.get(seed.people[0]!.id)).toBe(seed.people[0]!.name);
    expect(packIndex.labels.get(seed.events[0]!.id)).toBe(seed.events[0]!.title);
    expect(packIndex.labels.get(seed.places[0]!.id)).toBe(seed.places[0]!.name);
  });

  it('indexes what a battle brings with it, beside the campaign’s own', () => {
    const events = seed.battles.flatMap((b) => b.events ?? []);
    const routes = seed.battles.flatMap((b) => b.routes ?? []);
    expect(events.length).toBeGreaterThan(0);
    expect(routes.length).toBeGreaterThan(0);
    for (const e of events) {
      expect(packIndex.events.get(e.id)).toBe(e);
      expect(packIndex.labels.get(e.id)).toBe(e.title);
      expect(packIndex.spans.events.get(e.id)!.from).toBe(Date.parse(e.at ?? e.timeRange!.start));
    }
    for (const b of seed.battles)
      for (const e of b.events ?? []) expect(packIndex.battleOfEvent.get(e.id)).toBe(b.id);
    for (const e of seed.events) expect(packIndex.battleOfEvent.has(e.id)).toBe(false);
    for (const r of routes) expect(packIndex.routes.get(r.id)).toBe(r);

    // One that a beat, a decision and a document all link to.
    const hentsch = packIndex.events.get('1914:marne-event-hentsch-mareuil')!;
    expect(seed.events).not.toContain(hentsch);
    expect(packIndex.labels.get(hentsch.id)).toBe(hentsch.title);
    expect(packIndex.spans.events.has(hentsch.id)).toBe(true);
  });

  it('knows every event the pack’s links name', () => {
    const named = [
      ...seed.beats,
      ...seed.decisions,
      ...seed.documents,
      ...seed.historiography,
    ].flatMap((x) => x.links?.events ?? []);
    expect(named.length).toBeGreaterThan(0);
    expect(named.filter((id) => !packIndex.events.has(id))).toEqual([]);
  });

  it('keeps the first of two entries that share an id, as a scan would', () => {
    const [first] = seed.events;
    const index = buildPackIndex({ ...seed, events: [first!, { ...first!, title: 'Impostor' }] });
    expect(index.events.get(first!.id)).toBe(first);
  });

  it('parses every time once, so asking the clock’s questions parses nothing', () => {
    const { spans } = packIndex;
    for (const b of seed.beats)
      expect(spans.beats.get(b.id)).toEqual({ from: Date.parse(b.from), to: Date.parse(b.to) });
    for (const e of seed.events)
      expect(spans.events.get(e.id)!.from).toBe(Date.parse(e.at ?? e.timeRange!.start));
    for (const [family, times] of Object.entries(spans))
      for (const [id, s] of times) expect([family, id, s.from <= s.to]).toEqual([family, id, true]);

    const beat = seed.beats.find((b) => !b.focus && !b.branch)!;
    const now = spans.beats.get(beat.id)!.from;
    const branch = seed.pack.defaultBranch;
    const plain = selectBeat(seed.beats, now, branch);
    const parse = vi.spyOn(Date, 'parse');
    expect(selectBeat(seed.beats, now, branch, undefined, undefined, spans.beats)).toBe(plain);
    expect(parse).not.toHaveBeenCalled();
  });

  it('counts voices and losses on an active beat without parsing', () => {
    const { spans } = packIndex;
    const branch = seed.pack.defaultBranch;
    // The beat with the most voices, at its last instant: every one has spoken.
    const last = (id: string) => spans.beats.get(id)!.to - 1;
    const voices = (b: (typeof seed.beats)[number]) =>
      vignettesFor(seed.vignettes, b, last(b.id), branch);
    const beat = seed.beats.reduce((a, b) => (voices(b).length > voices(a).length ? b : a));
    const spoken = voices(beat);
    expect(spoken.length).toBeGreaterThan(0);
    const end = Math.max(...seed.casualties.map((r) => Date.parse(r.timeRange.end)));
    const counted = recordsToDate(seed.casualties, end);
    expect(counted.length).toBe(seed.casualties.length);
    expect(counted.length).toBeGreaterThan(1);

    const parse = vi.spyOn(Date, 'parse');
    expect(vignettesFor(seed.vignettes, beat, last(beat.id), branch, spans)).toEqual(spoken);
    expect(recordsToDate(seed.casualties, end, spans.casualties)).toEqual(counted);
    expect(parse).not.toHaveBeenCalled();
  });
});
