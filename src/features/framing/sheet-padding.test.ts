import { describe, expect, it } from 'vitest';
import { MIN_VISIBLE_MAP_HEIGHT, sheetBottomPadding } from './sheet-padding.js';

describe('sheetBottomPadding (sand-vys.19)', () => {
  const PHONE_844 = {
    mapRect: { top: 132, bottom: 572, height: 440 },
    viewportHeight: 844,
  };

  it('returns 0 off-phone, at full detent, or before the map has layout', () => {
    expect(sheetBottomPadding({ sheet: undefined, ...PHONE_844 })).toBe(0);
    expect(sheetBottomPadding({ sheet: { detent: 'full', peek: 'tall' }, ...PHONE_844 })).toBe(0);
    expect(
      sheetBottomPadding({
        sheet: { detent: 'half', peek: 'tall' },
        mapRect: { top: 0, bottom: 0, height: 0 },
        viewportHeight: 844,
      }),
    ).toBe(0);
  });

  it('returns 0 when the lowered sheet sits entirely below the map on a 390x844 phone', () => {
    expect(sheetBottomPadding({ sheet: { detent: 'peek', peek: 'title' }, ...PHONE_844 })).toBe(0);
    expect(sheetBottomPadding({ sheet: { detent: 'peek', peek: 'tall' }, ...PHONE_844 })).toBe(0);
  });

  it('returns the exact covered bottom strip when half-raised on a 390x844 phone', () => {
    // 50dvh = 422px -> sheetTop = 422 -> overlap = 572 - 422 = 150px
    expect(sheetBottomPadding({ sheet: { detent: 'half', peek: 'tall' }, ...PHONE_844 })).toBe(150);
  });

  it('accounts for peek height on shorter phones where the peek overlaps the map', () => {
    const shortPhone = {
      mapRect: { top: 145, bottom: 565, height: 420 },
      viewportHeight: 667,
    };
    // title peek = 112px -> sheetTop = 555 -> overlap = 10px
    expect(sheetBottomPadding({ sheet: { detent: 'peek', peek: 'title' }, ...shortPhone })).toBe(
      10,
    );
    // tall peek = 148px -> sheetTop = 519 -> overlap = 46px
    expect(sheetBottomPadding({ sheet: { detent: 'peek', peek: 'tall' }, ...shortPhone })).toBe(46);
    // half = 333.5px -> sheetTop = 333.5 -> overlap = 231.5 -> 232px
    expect(sheetBottomPadding({ sheet: { detent: 'half', peek: 'tall' }, ...shortPhone })).toBe(
      232,
    );
  });

  it('clamps so at least MIN_VISIBLE_MAP_HEIGHT stays uncovered for fitBounds', () => {
    const landscape = {
      mapRect: { top: 100, bottom: 520, height: 420 },
      viewportHeight: 375,
    };
    // half = 187.5 -> overlap = 332.5, clamped to 420 - 160 = 260
    expect(sheetBottomPadding({ sheet: { detent: 'half', peek: 'tall' }, ...landscape })).toBe(
      420 - MIN_VISIBLE_MAP_HEIGHT,
    );
  });

  it('returns 0 when the sheet covers the entire map', () => {
    expect(
      sheetBottomPadding({
        sheet: { detent: 'half', peek: 'tall' },
        mapRect: { top: 450, bottom: 870, height: 420 },
        viewportHeight: 844,
      }),
    ).toBe(0);
  });
});
