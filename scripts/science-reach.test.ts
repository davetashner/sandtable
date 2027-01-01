import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Pack, ScienceCard } from '../src/packs/schema/index.js';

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
});
