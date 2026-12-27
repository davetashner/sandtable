import { describe, expect, it } from 'vitest';
import { followCard, NO_TRAIL, retreat, type CardTrail } from './card-trail.js';

const follow = (...cards: (string | undefined)[]) =>
  cards.reduce<CardTrail>((t, c) => followCard(t, c), NO_TRAIL);

describe('the card trail', () => {
  it('has nothing behind the first card, and each card behind the next', () => {
    expect(follow('kluck').behind).toEqual([]);
    expect(follow('kluck', 'army', 'source')).toEqual({
      current: 'source',
      behind: ['kluck', 'army'],
    });
  });

  it('ends at the story, and does not resume from it', () => {
    expect(follow('kluck', 'army', undefined)).toEqual(NO_TRAIL);
    expect(follow('kluck', undefined, 'army').behind).toEqual([]);
  });

  it('is unchanged, by identity, while the same card is open', () => {
    const t = follow('kluck', 'army');
    expect(followCard(t, 'army')).toBe(t);
  });

  it('steps back one card at a time, and following the result adds nothing', () => {
    const back = retreat(follow('kluck', 'army', 'source'));
    expect(back).toEqual({ current: 'army', behind: ['kluck'] });
    expect(followCard(back, 'army')).toBe(back);
    expect(retreat(retreat(back))).toEqual(NO_TRAIL);
  });

  it('starts afresh for a card nobody followed a link to', () => {
    expect(followCard(follow('kluck'), 'army', true)).toEqual({ current: 'army', behind: [] });
  });
});
