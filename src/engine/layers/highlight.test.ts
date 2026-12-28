import { describe, expect, it } from 'vitest';
import type { Formation, Place } from '../../packs/schema/index.js';
import type { CommanderDatum } from './commanders.js';
import { buildHighlightLayers, highlightMarks } from './highlight.js';
import type { TokenDatum } from './movement-layers.js';
import { SELECTABLE_LAYERS } from './pack-layers.js';

const token = { id: '1914:army-de-1', position: [4, 50], radius: 7.5 } as unknown as TokenDatum;
const commander = {
  id: '1914:track-kluck',
  person: 'person:kluck',
  position: [4.1, 50.1],
} as unknown as CommanderDatum;
const formations = [
  { id: '1914:army-de-1', commander: 'person:kluck' },
  { id: '1914:army-de-9', commander: 'person:elsewhere' },
] as unknown as Formation[];
const places = [
  { id: 'place:liege', name: 'Liège', kind: 'city', lngLat: [5.57, 50.63] },
  { id: 'place:tauride', name: 'Tauride Palace', kind: 'building', lngLat: [30.4, 59.9] },
] as unknown as Place[];

const find = (entityId: string | undefined, over = {}) =>
  highlightMarks({
    entityId,
    tokens: [token],
    commanders: [commander],
    formations,
    places,
    ...over,
  });

describe('highlightMarks', () => {
  it('rings an army where its token is, clear of the token', () => {
    const [mark] = find('1914:army-de-1');
    expect(mark!.position).toEqual([4, 50]);
    expect(mark!.radius).toBeGreaterThan(token.radius);
  });

  it('rings a commander’s portrait, or their army when the portrait is not drawn', () => {
    expect(find('person:kluck').map((m) => m.id)).toEqual(['1914:track-kluck']);
    expect(find('person:kluck', { commanders: [] }).map((m) => m.id)).toEqual(['1914:army-de-1']);
  });

  it('rings a place, and names one the map does not label itself', () => {
    expect(find('place:liege')[0]).not.toHaveProperty('label');
    expect(find('place:tauride')[0]!.label).toBe('Tauride Palace');
  });

  it('rings a point it is given for anything else', () => {
    expect(find('1914:marne', { at: [3, 49] })[0]!.position).toEqual([3, 49]);
  });

  it('rings nothing for an army that is not on the map, or a card that is nowhere', () => {
    expect(find('1914:army-de-9')).toEqual([]);
    expect(find('person:elsewhere')).toEqual([]);
    expect(find('1914:tech-railways')).toEqual([]);
    expect(find(undefined)).toEqual([]);
  });
});

describe('buildHighlightLayers', () => {
  const ids = (pulse?: number, id = 'place:liege') =>
    buildHighlightLayers(find(id), pulse).map((l) => l.id);

  it('lifts the token or the portrait clear of whatever overlaps it', () => {
    expect(ids(undefined, '1914:army-de-1')).toEqual([
      'highlight-casing',
      'highlight-ground',
      'highlight-token',
      'highlight-ring',
    ]);
    const face = find('person:kluck', {
      commanders: [
        { ...commander, icon: { id: 'portrait x', pixelRatio: 2, pixels: () => undefined } },
      ],
    });
    expect(buildHighlightLayers(face, undefined).map((l) => l.id)).toContain('highlight-portrait');
  });

  it('draws a ring at rest and a pulse while it lasts, and never takes a click', () => {
    expect(ids()).toEqual(['highlight-casing', 'highlight-ring']);
    expect(ids(0.5)).toContain('highlight-pulse');
    expect(ids(undefined, 'place:tauride')).toContain('highlight-labels');
    for (const l of buildHighlightLayers(find('place:tauride'), 0.5))
      expect(SELECTABLE_LAYERS).not.toContain(l.id);
    expect(buildHighlightLayers([], 0.5)).toEqual([]);
  });
});
