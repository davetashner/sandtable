import { describe, expect, it } from 'vitest';
import type { Formation, PersonTrack } from '../../packs/schema/index.js';
import { circles } from './pack-layers.js';
import { anyDrawn, isLit, spotlightIds } from './spotlight.js';

const formations = [
  { id: '1914:army-de-1', commander: 'person:kluck' },
  { id: '1914:army-de-2', commander: 'person:bulow' },
  { id: '1914:army-fr-6' },
] as unknown as Formation[];
const tracks = [
  { id: '1914:track-kluck', person: 'person:kluck' },
  { id: '1914:track-joffre', person: 'person:joffre' },
] as unknown as PersonTrack[];
const ids = (links: Parameters<typeof spotlightIds>[0]) =>
  [...spotlightIds(links, formations, tracks)].sort();

describe('spotlightIds', () => {
  it('lights a commander and their command together, whichever is named', () => {
    const both = ['1914:army-de-1', '1914:track-kluck'];
    expect(ids({ people: ['person:kluck'] })).toEqual(both);
    expect(ids({ formations: ['1914:army-de-1'] })).toEqual(both);
  });

  it('lights places, and a commander with no command of their own', () => {
    expect(ids({ places: ['place:paris'], people: ['person:joffre'] })).toEqual([
      '1914:track-joffre',
      'place:paris',
    ]);
  });

  it('lights nothing for links to none of the three', () => {
    expect(ids(undefined)).toEqual([]);
    expect(ids({ people: ['person:nobody'] })).toEqual([]);
  });
});

describe('what is drawn', () => {
  const layers = [
    circles('tally-markers', [{ id: 'x:tally/e', position: [4, 50] as [number, number] }], () => ({
      radius: 9,
    })),
  ];

  it('knows a strength marker by its ledger', () => {
    expect(isLit(new Set(['x:tally']), 'x:tally/e')).toBe(true);
    expect(anyDrawn(layers, new Set(['x:tally']))).toBe(true);
  });

  it('is nothing when the map has none of it', () => {
    expect(anyDrawn(layers, new Set(['x:other']))).toBe(false);
    expect(anyDrawn(layers, new Set())).toBe(false);
  });
});
