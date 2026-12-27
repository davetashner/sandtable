/**
 * The atlas's outline maps (`sand-vys.7`): that the ground lands where it
 * should, that frontiers dissolve, and that the Pacific survives 180°.
 */
import { describe, expect, it } from 'vitest';
import { THEATRE_VIEW_BOX } from '../src/atlas/theatre.js';
import { THEATRE_HEIGHT, THEATRE_WIDTH, theatreFor, type Borders } from './lib/theatre.js';

const square = (w: number, s: number, e: number, n: number) => ({
  geometry: {
    type: 'Polygon' as const,
    coordinates: [
      [
        [w, s],
        [w, n],
        [e, n],
        [e, s],
        [w, s],
      ],
    ],
  },
});
const world = (...features: Borders['features']): Borders => ({ features });
const rings = (land: string) => land.split('z').length - 1;

describe('theatreFor', () => {
  it('centres the region in the frame the atlas draws', () => {
    expect(THEATRE_VIEW_BOX).toBe(`0 0 ${THEATRE_WIDTH} ${THEATRE_HEIGHT}`);
    const [x, y, w, h] = theatreFor(world(), [0, 47, 9, 52]).box;
    expect(Math.abs(x + w / 2 - THEATRE_WIDTH / 2)).toBeLessThanOrEqual(1);
    expect(Math.abs(y + h / 2 - THEATRE_HEIGHT / 2)).toBeLessThanOrEqual(1);
    expect(x).toBeGreaterThan(0);
    expect(y).toBeGreaterThan(0);
  });

  it('dissolves the frontier between two countries into one coast', () => {
    const { land } = theatreFor(world(square(2, 48, 4, 50), square(4, 48, 6, 50)), [0, 47, 9, 52]);
    expect(rings(land)).toBe(1);
  });

  it('keeps two islands apart', () => {
    const { land } = theatreFor(world(square(1, 48, 2, 49), square(6, 48, 7, 49)), [0, 47, 9, 52]);
    expect(rings(land)).toBe(2);
  });

  it('leaves out ground that is nowhere near the region', () => {
    expect(theatreFor(world(square(100, 0, 110, 10)), [0, 47, 9, 52]).land).toBe('');
  });

  it('draws land on both sides of the antimeridian', () => {
    const region = [99, -12, -155, 52] as const;
    const { land, box } = theatreFor(
      world(square(130, 30, 140, 40), square(-160, 18, -154, 24)),
      region,
    );
    expect(rings(land)).toBe(2);
    expect(box[2]).toBeGreaterThan(0);
    // Hawaii is east of Japan here, not a world away to the west.
    const [japan, hawaii] = [...land.matchAll(/M(-?\d+)/g)].map((m) => Number(m[1]));
    expect(hawaii!).toBeGreaterThan(japan!);
  });

  it('skips a feature with no geometry', () => {
    expect(theatreFor(world({ geometry: null }), [0, 47, 9, 52]).land).toBe('');
  });
});
