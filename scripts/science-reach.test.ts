import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Battle, Pack, ScienceCard } from '../src/packs/schema/index.js';

const ERAS = join(import.meta.dirname, '..', 'content', 'eras');

const json = <T>(era: string, name: string): T =>
  JSON.parse(readFileSync(join(ERAS, era, name), 'utf8')) as T;

const withScience = readdirSync(ERAS).filter((era) =>
  readdirSync(join(ERAS, era)).includes('science.json'),
);

describe('science cards', () => {
  // A ✦ is drawn only when its date is on the strip (ADR 0015), so a card dated
  // outside the campaign and named by no beat ships without a way to open it.
  // No other check sees that: the card is valid, cited and unreachable.
  it.each(withScience)('%s: every card is on the campaign strip or linked from a beat', (era) => {
    const { timeRange } = json<Pack>(era, 'pack.json');
    const beats = readdirSync(join(ERAS, era, 'beats')).map((name) =>
      readFileSync(join(ERAS, era, 'beats', name), 'utf8'),
    );
    const linked = new Set(
      beats
        .flatMap((text) => text.match(/^ {2}science: \[(.*)\]$/m)?.[1]?.split(',') ?? [])
        .map((id) => id.trim().replace(/^'|'$/g, '')),
    );
    const onStrip = (at: string) =>
      Date.parse(at) >= Date.parse(timeRange.start) && Date.parse(at) <= Date.parse(timeRange.end);
    const stranded = json<ScienceCard[]>(era, 'science.json')
      .filter((card) => !linked.has(card.id) && !onStrip(card.at))
      .map((card) => card.id);
    expect(stranded).toEqual([]);
  });

  it('1915-attrition: ideas & culture chapter covers all eight 1914–1920 cards contiguously', () => {
    const expectedIds = [
      '1915:science-dada-zurich-1916',
      '1915:science-lenin-exile-writings',
      '1915:science-war-poetry-1914-1918',
      '1915:science-wilson-fourteen-points',
      '1915:science-russell-imprisonment-1918',
      '1915:science-spengler-decline-1918',
      '1915:science-freud-war-neurosis',
      '1915:science-keynes-economic-consequences-1919',
    ];
    const cards = json<ScienceCard[]>('1915-attrition', 'science.json').filter(
      (c) => c.field === 'ideas-culture',
    );
    expect(cards.map((c) => c.id)).toEqual(expectedIds);
    for (const card of cards) {
      expect(card.sources.length).toBeGreaterThanOrEqual(3);
      expect(card.connections?.length ?? 0).toBeGreaterThanOrEqual(2);
    }

    const chapter = json<Battle[]>('1915-attrition', 'battles.json').find(
      (b) => b.id === '1915:meanwhile-ideas',
    );
    expect(chapter?.window).toBe('outside');
    expect(chapter?.links?.science).toEqual(expectedIds);

    const chapterBeats = readdirSync(join(ERAS, '1915-attrition', 'beats'))
      .map((name) => readFileSync(join(ERAS, '1915-attrition', 'beats', name), 'utf8'))
      .filter((text) => text.includes('\nfocus: 1915:meanwhile-ideas\n'))
      .map((text) => ({
        from: /^from: (.+)$/m.exec(text)?.[1] ?? '',
        to: /^to: (.+)$/m.exec(text)?.[1] ?? '',
      }))
      .sort((a, b) => (a.from < b.from ? -1 : 1));
    expect(chapterBeats).toHaveLength(3);
    expect(chapterBeats[0]?.from).toBe(chapter?.timeRange.start);
    expect(chapterBeats.at(-1)?.to).toBe(chapter?.timeRange.end);
    for (let i = 1; i < chapterBeats.length; i++) {
      expect(chapterBeats[i]?.from).toBe(chapterBeats[i - 1]?.to);
    }
  });
});
