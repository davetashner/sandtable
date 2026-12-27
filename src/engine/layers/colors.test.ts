import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Side } from '../../packs/schema/index.js';
import { parseCssColor, resetTokenColors, sideToken, tokenColor } from './colors.js';

describe('parseCssColor', () => {
  it('parses hex and rgb forms', () => {
    expect(parseCssColor('#9a2e22')).toEqual([154, 46, 34, 255]);
    expect(parseCssColor('#abc', 128)).toEqual([170, 187, 204, 128]);
    expect(parseCssColor('#9a2e2280')).toEqual([154, 46, 34, 128]);
    expect(parseCssColor('rgb(1, 2, 3)')).toEqual([1, 2, 3, 255]);
    expect(parseCssColor('rgba(1, 2, 3, 0.5)')).toEqual([1, 2, 3, 128]);
    expect(parseCssColor('nope')).toBeUndefined();
  });
});

describe('tokenColor', () => {
  beforeEach(() => resetTokenColors());
  it('reads a CSS custom property from the document and caches it', () => {
    document.documentElement.style.setProperty('--army-1', '#9a2e22');
    expect(tokenColor('--army-1')).toEqual([154, 46, 34, 255]);
    document.documentElement.style.setProperty('--army-1', '#000000');
    expect(tokenColor('--army-1')).toEqual([154, 46, 34, 255]); // cached
    resetTokenColors();
    expect(tokenColor('--army-1')).toEqual([0, 0, 0, 255]);
  });
  it('falls back to grey for unknown tokens', () => {
    expect(tokenColor('--no-such-token', 200)).toEqual([128, 128, 128, 200]);
  });
});

describe('sideToken', () => {
  const sides: Side[] = [
    { id: 'de', name: 'Germany', alliance: 'Central Powers' },
    { id: 'at', name: 'Austria-Hungary', alliance: 'Central Powers' },
    { id: 'fr', name: 'France', alliance: 'Entente' },
    { id: 'gb', name: 'Britain', alliance: 'Entente' },
    { id: 'xx', name: 'Neutral' },
  ];
  it('cycles the alliance family in pack order', () => {
    expect(sideToken(sides[0]!, sides)).toBe('--army-1');
    expect(sideToken(sides[1]!, sides)).toBe('--army-2');
    expect(sideToken(sides[2]!, sides)).toBe('--french');
    expect(sideToken(sides[3]!, sides)).toBe('--brass');
    // the neutral takes what the alliances left, not a colour one of them wears
    expect(sideToken(sides[4]!, sides)).toBe('--ink');
  });

  const packSides = (era: string) =>
    (JSON.parse(readFileSync(`content/eras/${era}/pack.json`, 'utf8')) as { sides: Side[] }).sides;
  const tokensOf = (era: string) => {
    const s = packSides(era);
    return Object.fromEntries(s.map((side) => [side.id, sideToken(side, s)]));
  };

  it('leaves 1914 the colours it has always had', () => {
    expect(tokensOf('1914-schlieffen-marne')).toEqual({
      de: '--army-1',
      fr: '--french',
      gb: '--brass',
      ru: '--muted',
      be: '--french',
    });
  });

  it('keeps the First World War alliances pinned whichever is listed first', () => {
    const flipped = [sides[2]!, sides[0]!];
    expect(sideToken(sides[2]!, flipped)).toBe('--french');
    expect(sideToken(sides[0]!, flipped)).toBe('--army-1');
  });

  it('tells Japan from the United States, and both from Britain, in 1941', () => {
    expect(tokensOf('1941-pearl-harbor')).toEqual({
      jp: '--army-1',
      us: '--french',
      gb: '--brass',
    });
  });

  it('gives all four parties of 1917 a colour of their own', () => {
    expect(tokensOf('1917-russian-revolution')).toEqual({
      crown: '--army-1',
      provisional: '--french',
      soviet: '--brass',
      bolshevik: '--olive',
    });
  });

  it('separates the four factions of 1918, and the two outside powers beside them', () => {
    // The Central Powers are here without the Entente, so they do not take
    // oxblood from the Red Army.
    expect(tokensOf('1918-russian-civil-war')).toEqual({
      red: '--army-1',
      white: '--french',
      green: '--olive',
      allied: '--ink',
      central: '--brass',
      national: '--muted',
    });
  });

  it('repeats an alliance’s own colours, never an opponent’s, when it runs out', () => {
    const many: Side[] = [
      ...['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id, name: id, alliance: 'One' })),
      { id: 'x', name: 'x', alliance: 'Two' },
    ];
    const enemy = sideToken(many[6]!, many);
    for (const s of many.slice(0, 6)) expect(sideToken(s, many)).not.toBe(enemy);
  });
});
