import { describe, expect, it } from 'vitest';
import type { NarrativeBeat } from '../packs/schema/index.js';
import { seed } from '../packs/seed.js';
import { beatPosition, stripFootnotes } from './beats.js';

const beat = (id: string, from: number, to: number, extra: Partial<NarrativeBeat> = {}) =>
  ({
    id,
    from: new Date(Date.UTC(1914, 7, from)).toISOString(),
    to: new Date(Date.UTC(1914, 7, to)).toISOString(),
    ...extra,
  }) as NarrativeBeat;
const day = (d: number) => Date.UTC(1914, 7, d);

const BEATS = [
  beat('c', 10, 15),
  beat('a', 2, 4),
  beat('b', 4, 6),
  beat('other-branch', 4, 6, { branch: '1914:what-if' }),
  beat('inside', 4, 5, { focus: '1914:liege' }),
];
const at = (d: number, focus?: string, end?: number) => {
  const p = beatPosition(BEATS, day(d), '1914:historical', focus, end);
  return [p.previous?.id, p.beat?.id, p.next?.id, `${p.number}/${p.total}`];
};

describe('beatPosition', () => {
  it('numbers the run for one branch and focus, in time order', () => {
    expect(at(2)).toEqual([undefined, 'a', 'b', '1/3']);
    expect(at(5)).toEqual(['a', 'b', 'c', '2/3']);
    expect(at(10)).toEqual(['b', 'c', undefined, '3/3']);
    expect(at(4, '1914:liege')).toEqual([undefined, 'inside', undefined, '1/1']);
  });

  it('has neighbours in a gap, before the first beat and after the last', () => {
    expect(at(8)).toEqual(['b', undefined, 'c', '0/3']);
    expect(at(1)).toEqual([undefined, undefined, 'a', '0/3']);
    expect(at(20)).toEqual(['c', undefined, undefined, '0/3']);
    // At the very end of the range the last beat is still on.
    expect(at(15, undefined, day(15))).toEqual(['b', 'c', undefined, '3/3']);
  });

  // Next is a seek to a beat's start, so a beat hidden there behind another
  // would be one the reader could never step to.
  it('reaches every beat of the pack from the one before, on every branch and level', () => {
    const levels = [undefined, ...seed.battles.map((b) => b.id)];
    let walked = 0;
    for (const branch of seed.pack.branches)
      for (const focus of levels) {
        let p = beatPosition(seed.beats, -Infinity, branch.id, focus);
        for (let n = 1; p.next; n++, walked++) {
          p = beatPosition(seed.beats, Date.parse(p.next.from), branch.id, focus);
          expect(p.number, `${branch.id} ${focus}`).toBe(n);
        }
        expect(p.number, `${branch.id} ${focus}`).toBe(p.total);
      }
    expect(walked).toBeGreaterThan(50);
  });
});

describe('stripFootnotes', () => {
  it('removes inline citation markers without mangling spacing or definitions', () => {
    expect(stripFootnotes('Forts fell.[^strachan-2001]')).toBe('Forts fell.');
    expect(stripFootnotes('Field guns.[^a] [^b] Next sentence.')).toBe(
      'Field guns. Next sentence.',
    );
    expect(stripFootnotes('In 1904;[^a] [^b] Belgium bought Krupp.')).toBe(
      'In 1904; Belgium bought Krupp.',
    );
    expect(stripFootnotes('See [Mons](place:mons)[^a] for details.')).toBe(
      'See [Mons](place:mons) for details.',
    );
    expect(stripFootnotes('Paragraph one.[^a]\n\nParagraph two.[^b]')).toBe(
      'Paragraph one.\n\nParagraph two.',
    );
    expect(stripFootnotes('[^a]: Definition stays.')).toBe('[^a]: Definition stays.');
  });
});
