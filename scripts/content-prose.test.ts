import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { composeRoutes, positionAt } from '../src/engine/layers/movement.js';
import type { Formation, Pack, Route } from '../src/packs/schema/index.js';
import { countCitations } from '../src/engine/bibliography.js';

const CONTENT = join(import.meta.dirname, '..', 'content');
const ERA_1914 = join(CONTENT, 'eras', '1914-schlieffen-marne');

/** Every string in a JSON value except `$comment`, which no reader sees. */
function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value && typeof value === 'object')
    return Object.entries(value).flatMap(([key, v]) => (key === '$comment' ? [] : strings(v)));
  return [];
}

const jsonIn = (dir: string) =>
  readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => join(dir, name));

const eras = readdirSync(join(CONTENT, 'eras')).map((name) => join(CONTENT, 'eras', name));
const beats = eras.flatMap((era) =>
  readdirSync(join(era, 'beats')).map((name) => join(era, 'beats', name)),
);
const data = [
  ...eras.flatMap(jsonIn),
  join(CONTENT, 'shared', 'arcs.json'),
  ...jsonIn(join(CONTENT, 'shared', 'sources')),
];

const prose = [
  ...beats.map((file) => ({ file, text: readFileSync(file, 'utf8') })),
  ...data.map((file) => ({
    file,
    text: strings(JSON.parse(readFileSync(file, 'utf8'))).join('\n'),
  })),
];
const matching = (pattern: RegExp) =>
  prose.filter(({ text }) => pattern.test(text)).map(({ file }) => file);

describe('reader-facing prose', () => {
  it('leaks no issue-tracker id', () => {
    expect(matching(/\bsand-[0-9a-z]{3}\b/)).toEqual([]);
  });

  it('never links the adjective "French" to Sir John French', () => {
    expect(matching(/\[French\]\(person:french-john\)/)).toEqual([]);
  });
});

const read1914 = <T>(name: string): T =>
  JSON.parse(readFileSync(join(ERA_1914, name), 'utf8')) as T;

describe('the 1914 pack and the notes in its bibliography', () => {
  const APPARATUS =
    /\b(this|the) (pack|project|repository|registry|card)\b|\bpack's\b|\bADR\b|borrow-only|\b403\b|pace check|\bmanifest\b|docs\/|own slot|source:[a-z]/i;
  const leaks = (texts: string[]) => texts.filter((text) => APPARATUS.test(text));

  /**
   * An entity id left where a reader sees it. A string that is nothing but an
   * id is a reference, and the target of a Markdown link is never displayed.
   */
  const exposedIds = (text: string) =>
    /\s/.test(text)
      ? (text
          .replace(/\]\([^()\s]+\)/g, ']')
          .match(/(?<![\w:/])(?:\d{4}|[a-z]+):[a-z][a-z0-9]*(?:-[a-z0-9]+)*/g) ?? [])
      : [];

  it('tells an exposed entity id from a link to one', () => {
    expect(exposedIds('as `1914:event-ruffey-relieved` already carries it')).toEqual([
      '1914:event-ruffey-relieved',
    ]);
    expect(exposedIds("Bohr's atom (1914:science-bohr-atom-1913)")).toHaveLength(1);
    expect(exposedIds('[1914:ypres](1914:ypres) and more')).toEqual(['1914:ypres']);
    expect(exposedIds('cited from source:edmonds-1922 here')).toHaveLength(1);
    expect(exposedIds('[Ruffey](1914:event-ruffey-relieved) went')).toEqual([]);
    expect(exposedIds('see https://example.org/a at 20:30, 1914: a year')).toEqual([]);
    expect(exposedIds('1914:event-ruffey-relieved')).toEqual([]);
  });

  it('exposes no entity id in the JSON', () => {
    const exposed = [...jsonIn(ERA_1914), join(CONTENT, 'shared', 'arcs.json')].flatMap((file) =>
      strings(JSON.parse(readFileSync(file, 'utf8')))
        .flatMap(exposedIds)
        .map((id) => `${file}: ${id}`),
    );
    expect(exposed).toEqual([]);
  });

  it('exposes no entity id in a beat, its title or its citation notes', () => {
    const exposed = readdirSync(join(ERA_1914, 'beats')).flatMap((name) => {
      const [head = '', ...body] = readFileSync(join(ERA_1914, 'beats', name), 'utf8').split(
        '\n---\n',
      );
      const shown = [...head.matchAll(/^\s*(?:title|dateLabel|note): (.+)$/gm)].map((m) => m[1]!);
      return [...shown, body.join('\n---\n')].flatMap(exposedIds).map((id) => `${name}: ${id}`);
    });
    expect(exposed).toEqual([]);
  });

  it('keeps the apparatus out of the beats', () => {
    const bodies = readdirSync(join(ERA_1914, 'beats')).map(
      (name) => readFileSync(join(ERA_1914, 'beats', name), 'utf8').split('\n---\n')[1] ?? '',
    );
    expect(leaks(bodies)).toEqual([]);
  });

  it.each(['tech.json', 'science.json', 'historiography.json'])('keeps it out of %s', (name) => {
    const prose = strings(read1914(name)).filter((text) => /\s/.test(text));
    expect(leaks(prose)).toEqual([]);
  });

  it('keeps it out of the notes of every work the pack cites', () => {
    const cited = new Set(
      jsonIn(ERA_1914).flatMap((f) => [
        ...countCitations(JSON.parse(readFileSync(f, 'utf8'))).keys(),
      ]),
    );
    for (const name of readdirSync(join(ERA_1914, 'beats')))
      for (const [id] of readFileSync(join(ERA_1914, 'beats', name), 'utf8').matchAll(
        /source:[a-z0-9][a-z0-9-]*/g,
      ))
        cited.add(id);
    const notes = jsonIn(join(CONTENT, 'shared', 'sources'))
      .map((f) => JSON.parse(readFileSync(f, 'utf8')) as { id: string; notes?: string })
      .filter(({ id }) => cited.has(id));
    expect(notes.length).toBeGreaterThan(90);
    expect(notes.filter(({ notes: n }) => n && APPARATUS.test(n)).map(({ id }) => id)).toEqual([]);
  });
});

describe('the success branch after 16 September', () => {
  const routes = read1914<Route[]>('routes.json');
  const formations = read1914<Formation[]>('formations.json');
  const { sides, branches } = read1914<Pack>('pack.json');
  const composed = (branch: string) =>
    composeRoutes(
      routes,
      formations,
      sides,
      branches.find((b) => b.id === branch)!,
    );
  const success = composed('1914:schlieffen-success');
  const historical = composed('1914:historical');
  const from = Date.parse('1914-09-16T00:00:00Z');
  const to = Date.parse('1914-11-25T00:00:00Z');

  it('stops every army it diverted, the escaped BEF and French 6th Army included', () => {
    const diverted = success.filter((r) => r.hypothetical);
    expect(diverted.map((r) => r.formation.id).sort()).toEqual([
      '1914:army-de-1',
      '1914:army-de-2',
      '1914:army-de-3',
      '1914:army-fr-4',
      '1914:army-fr-5',
      '1914:army-fr-6',
      '1914:army-fr-9',
      '1914:bef',
    ]);
    for (const r of diverted)
      expect(positionAt(r.points, to).lngLat).toEqual(positionAt(r.points, from).lngLat);
  });

  it('leaves every other formation on its historical course', () => {
    const others = success.filter((r) => !r.hypothetical);
    expect(others.length).toBeGreaterThan(0);
    for (const r of others)
      expect(r.points).toEqual(historical.find((h) => h.formation.id === r.formation.id)?.points);
  });
});

describe('the 1914 counterfactual branches', () => {
  it.each(['1914:schlieffen-concept', '1914:schlieffen-success'])(
    '%s has a beat from its divergence to the end of the campaign',
    (branch) => {
      const windows = readdirSync(join(ERA_1914, 'beats'))
        .map((name) => readFileSync(join(ERA_1914, 'beats', name), 'utf8'))
        .filter((text) => text.includes(`\nbranch: ${branch}\n`))
        .map((text) => [/^from: (.+)$/m.exec(text)?.[1], /^to: (.+)$/m.exec(text)?.[1]])
        .sort(([a], [b]) => (a! < b! ? -1 : 1));
      expect(windows[0]?.[0]).toBe('1914-08-25T00:00:00Z');
      expect(windows.at(-1)?.[1]).toBe('1914-11-25T00:00:00Z');
      for (const [i, [from]] of windows.entries()) if (i > 0) expect(from).toBe(windows[i - 1]![1]);
    },
  );
});

describe('the 1941 pack', () => {
  const ERA_1941 = join(CONTENT, 'eras', '1941-pearl-harbor');
  const files = readdirSync(join(ERA_1941, 'beats')).map((name) => {
    const text = readFileSync(join(ERA_1941, 'beats', name), 'utf8');
    const [head = '', ...body] = text.split('\n---\n');
    const field = (key: string) => new RegExp(`^${key}: (.+)$`, 'm').exec(head)?.[1];
    return { name, head, body: body.join('\n---\n'), field };
  });
  const { timeRange, branches } = JSON.parse(
    readFileSync(join(ERA_1941, 'pack.json'), 'utf8'),
  ) as Pack;
  const battles = JSON.parse(readFileSync(join(ERA_1941, 'battles.json'), 'utf8')) as {
    id: string;
    timeRange: { start: string; end: string };
  }[];

  /** The stretches of [start, end] no beat on this strip covers. */
  const gaps = (start: string, end: string, branch: string, focus?: string) => {
    const windows = files
      .filter(
        ({ field }) => field('focus') === focus && [undefined, branch].includes(field('branch')),
      )
      .map(({ field }) => [Date.parse(field('from')!), Date.parse(field('to')!)] as const)
      .sort(([a], [b]) => a - b);
    const found: string[] = [];
    let covered = Date.parse(start);
    for (const [from, to] of [...windows, [Date.parse(end), Date.parse(end)] as const]) {
      if (from > covered)
        found.push(`${new Date(covered).toISOString()} to ${new Date(from).toISOString()}`);
      covered = Math.max(covered, to);
    }
    return found;
  };

  it.each(branches.map(({ id }) => id))('has a beat at every moment of %s', (branch) => {
    expect(gaps(timeRange.start, timeRange.end, branch)).toEqual([]);
  });

  it.each(battles.map((b) => [b.id, b.timeRange] as const))(
    'has a beat at every moment of the %s zoom-in',
    (id, range) => {
      expect(gaps(range.start, range.end, '1941-pearl-harbor:historical', id)).toEqual([]);
    },
  );

  it('narrates the attack and the wider offensive on the main strip', () => {
    const main = files
      .filter(({ field }) => !field('focus'))
      .map(({ body }) => body)
      .join('\n');
    expect(main).toContain('](1941-pearl-harbor:oahu)');
    expect(main).toContain('](1941-pearl-harbor:the-other-openings)');
    expect(main).toContain('[Doris Miller](person:miller-doris)');
  });

  it('keeps the apparatus and raw ids out of what a reader sees', () => {
    const shown = [
      ...files.flatMap(({ name, head, body }) => [
        { file: name, text: body },
        ...[...head.matchAll(/^\s*(?:- )?(?:title|dateLabel|note): (.+(?:\n {6,}.+)*)$/gm)].map(
          (m) => ({ file: name, text: m[1]! }),
        ),
      ]),
      ...jsonIn(ERA_1941).flatMap((file) =>
        strings(JSON.parse(readFileSync(file, 'utf8')))
          .filter((text) => /\s/.test(text))
          .map((text) => ({ file, text })),
      ),
    ];
    const LEAK =
      /\b(this|the) (pack|project|repository|registry)\b|\bpack's\b|pace check|could not open|\bREADME\b|\bADR\b|docs\/|this environment|(?:1941-pearl-harbor|source):[a-z]/i;
    const leaks = shown.filter(({ text }) => LEAK.test(text.replace(/\]\([^()\s]+\)/g, ']')));
    expect(leaks).toEqual([]);
  });

  it('keeps every beat body to a readable length', () => {
    const words = files.map(({ name, body }) => ({
      name,
      count: body
        .replace(/\[\^[^\]]+\]/g, '')
        .replace(/\]\([^()\s]+\)/g, ']')
        .trim()
        .split(/\s+/).length,
    }));
    expect(words.filter(({ count }) => count < 180 || count > 260)).toEqual([]);
  });
});

describe('the 1918 pack', () => {
  const ERA_1918 = join(CONTENT, 'eras', '1918-russian-civil-war');
  const files = readdirSync(join(ERA_1918, 'beats')).map((name) => {
    const [head = '', ...body] = readFileSync(join(ERA_1918, 'beats', name), 'utf8').split(
      '\n---\n',
    );
    return { name, head, body: body.join('\n---\n') };
  });
  /** What the reader sees of a Markdown link: its text, not its target. */
  const visible = (text: string) => text.replace(/\]\([^()\s]+\)/g, ']');

  it('keeps the apparatus and raw ids out of what a reader sees', () => {
    const shown = [
      ...files.flatMap(({ name, head, body }) => [
        { file: name, text: body },
        ...[...head.matchAll(/^\s*(?:title|dateLabel|note): (.+)$/gm)].map((m) => ({
          file: name,
          text: m[1]!,
        })),
      ]),
      ...jsonIn(ERA_1918).flatMap((file) =>
        strings(JSON.parse(readFileSync(file, 'utf8')))
          .filter((text) => /\s/.test(text))
          .map((text) => ({ file, text })),
      ),
    ];
    const LEAK =
      /\b(this|the) (pack|project|repository|registry|card|beat)\b|\bpack's\b|what this beat does not say|could not (be )?(open|read)|read here|from here|\bREADME\b|\bADR\b|borrow-only|docs\/|this environment|no routes?\b|(?:1918-russian-civil-war|source):[a-z]/i;
    expect(shown.filter(({ text }) => LEAK.test(visible(text)))).toEqual([]);
  });

  it('keeps every beat body to a readable length', () => {
    const words = files.map(({ name, body }) => ({
      name,
      count: visible(body.replace(/\[\^[^\]]+\]/g, ''))
        .trim()
        .split(/\s+/).length,
    }));
    expect(words).toHaveLength(16);
    expect(words.filter(({ count }) => count < 200 || count > 280)).toEqual([]);
  });

  it('keeps it out of the notes of every work and person the era cites', () => {
    const text = [...files.map(({ name }) => join(ERA_1918, 'beats', name)), ...jsonIn(ERA_1918)]
      .map((file) => readFileSync(file, 'utf8'))
      .join('\n');
    const LEAK =
      /\b(this|the) (pack|project)\b|\b\d{4} pack\b|\bpack's\b|borrow-only|could not (be )?(open|read)|this environment|read here/i;
    const shared = (kind: string, prefix: string) =>
      [...new Set([...text.matchAll(new RegExp(`${prefix}:([a-z0-9-]+)`, 'g'))].map((m) => m[1]!))]
        .map((id) => join(CONTENT, 'shared', kind, `${id}.json`))
        .map((file) => ({ file, text: readFileSync(file, 'utf8') }));
    const cited = [...shared('sources', 'source'), ...shared('people', 'person')];
    expect(cited.length).toBeGreaterThan(20);
    expect(cited.filter((entry) => LEAK.test(entry.text)).map(({ file }) => file)).toEqual([]);
  });

  it('ties every beat to a place on the map', () => {
    expect(files.filter(({ body }) => !body.includes('](place:')).map(({ name }) => name)).toEqual(
      [],
    );
  });
});
