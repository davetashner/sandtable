// @vitest-environment node
/**
 * The real content/ tree must validate, and the committed JSON Schema must
 * match what the Zod definitions generate. Run by `npm test`.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateContent } from '../src/packs/validate/validate.js';
import { readContent } from './lib/read-content.js';
import { staleSchemas } from './generate-schema.js';

describe('content/', () => {
  const { content, problems } = readContent('content');
  const report = validateContent(content);

  it('validates with no errors', () => {
    const errors = [...problems, ...report.errors].map(
      (e) => `${e.path}${e.id ? ` [${e.id}]` : ''}: ${e.message}`,
    );
    expect(errors).toEqual([]);
    expect(report.ok).toBe(true);
    expect(content.packs.length).toBeGreaterThan(0);
  });

  it('1917-russian-revolution covers its entire historical timeline with zero dead zones', () => {
    const pack1917 = report.content.packs.find((p) => p.dir === '1917-russian-revolution');
    expect(pack1917).toBeDefined();

    const mainBeats = pack1917!.beats
      .filter((b) => !b.focus && (!b.branch || b.branch === pack1917!.pack.defaultBranch))
      .sort((a, b) => Date.parse(a.from) - Date.parse(b.from));

    expect(mainBeats.length).toBeGreaterThanOrEqual(11);
    expect(Date.parse(mainBeats[0]!.from)).toBe(Date.parse(pack1917!.pack.timeRange.start));
    expect(Date.parse(mainBeats[mainBeats.length - 1]!.to)).toBe(
      Date.parse(pack1917!.pack.timeRange.end),
    );

    for (let i = 1; i < mainBeats.length; i++) {
      expect(
        Date.parse(mainBeats[i]!.from),
        `gap or overlap between ${mainBeats[i - 1]!.id} and ${mainBeats[i]!.id}`,
      ).toBe(Date.parse(mainBeats[i - 1]!.to));
    }

    for (const battle of pack1917!.battles) {
      const chapterBeats = pack1917!.beats
        .filter((b) => b.focus === battle.id)
        .sort((a, b) => Date.parse(a.from) - Date.parse(b.from));
      expect(chapterBeats.length).toBeGreaterThan(0);
      expect(Date.parse(chapterBeats[0]!.from)).toBe(Date.parse(battle.timeRange.start));
      expect(Date.parse(chapterBeats[chapterBeats.length - 1]!.to)).toBe(
        Date.parse(battle.timeRange.end),
      );
    }
  });

  it('1917-russian-revolution cites the Molyneux chronology for every date it supplies', () => {
    const { cast, beats } = report.content.packs.find((p) => p.dir === '1917-russian-revolution')!;
    const trotsky = cast.find((c) => c.person === 'person:trotsky-leon')!;
    expect(trotsky.bio).toContain('4 September (O.S.),[^molyneux-2017]');
    expect(trotsky.sources.map((s) => s.source)).toContain('source:molyneux-2017');
    expect(beats.filter((b) => b.body.includes('[^molyneux-2017]')).map((b) => b.id)).toEqual([
      '1917-russian-revolution:beat-the-july-days',
      '1917-russian-revolution:beat-kerensky-and-the-summer-deadlock',
    ]);
  });

  it('1917-russian-revolution reader-facing prose has zero meta-leakage and concise beats', () => {
    const dir = 'content/eras/1917-russian-revolution';
    const files = [
      ...readdirSync(dir)
        .filter((f) => f.endsWith('.json'))
        .map((f) => join(dir, f)),
      ...readdirSync(join(dir, 'beats'))
        .filter((f) => f.endsWith('.md'))
        .map((f) => join(dir, 'beats', f)),
    ];

    const banned =
      /\b(?:this pack|the pack|pack's|this project|borrow-only|from here|pack README|pace check|sand-[a-z0-9]+|ADR|403)\b|docs\//i;
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      expect(text, `meta-leakage found in ${file}`).not.toMatch(banned);
    }

    // The bibliography prints the notes of every work the era cites.
    const cited = new Set(
      files.flatMap((file) =>
        [...readFileSync(file, 'utf8').matchAll(/\bsource:([a-z0-9-]+)/g)].map((m) => m[1]!),
      ),
    );
    expect(cited.size).toBeGreaterThan(15);
    const leaking = [...cited].filter((id) => {
      const source = JSON.parse(
        readFileSync(join('content/shared/sources', `${id}.json`), 'utf8'),
      ) as { notes?: string };
      return banned.test(source.notes ?? '');
    });
    expect(leaking, 'meta-leakage in the notes of cited sources').toEqual([]);

    const pack1917 = report.content.packs.find((p) => p.dir === '1917-russian-revolution');
    for (const beat of pack1917!.beats) {
      const words = beat.body
        .replace(/\[\^[^\]]+\]/g, '')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .trim()
        .split(/\s+/)
        .filter(Boolean).length;
      expect(words, `${beat.id} word count (${words})`).toBeGreaterThanOrEqual(180);
      expect(words, `${beat.id} word count (${words})`).toBeLessThanOrEqual(260);
    }
  });
});

describe('schema/', () => {
  it('is up to date with src/packs/schema (run `npm run schema`)', () => {
    expect(staleSchemas('schema')).toEqual([]);
  });
});
