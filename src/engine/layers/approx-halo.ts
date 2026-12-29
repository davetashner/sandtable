/**
 * The halo an approximate position wears on the map (`sand-23b.4`).
 *
 * MapLibre draws circles and it dashes lines, and it does not dash circles.
 * So the ring is an image: a broken circle stroked once on a canvas in the
 * token's own colour, which still comes from the design tokens at run time.
 * There is one image per colour, and a map has a handful of sides.
 *
 * Broken rather than solid on purpose. The difference between a documented
 * position and a derived one must survive a reader who cannot see the colour
 * difference at all, so the treatment is a shape — a disc closed and certain,
 * or a token inside a ring of dashes that says the point is the middle of a
 * zone — with the colour and the `≈` on the label as the second and third
 * channels.
 */
import type { RGBA } from './colors.js';
import { css, type MapImage } from './pack-layers.js';

/** Ring geometry, in the image's own 64×64 box. */
const BOX = 64;
const R = 27;
const STROKE = 7;
/** Sixteen dashes and sixteen gaps round the circumference: legible at 20 px. */
const DASH = (2 * Math.PI * R) / 32;
const PIXEL_RATIO = 2;

/** The dashed ring in one colour, slightly let back so the token stays in front. */
export function approxHalo(color: RGBA, alpha = 200): MapImage {
  const stroke = css([color[0], color[1], color[2], alpha]);
  return {
    id: `approx-halo ${stroke}`,
    pixelRatio: PIXEL_RATIO,
    pixels: () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = BOX;
      const ctx = canvas.getContext('2d');
      if (!ctx) return undefined;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = STROKE;
      ctx.setLineDash([DASH, DASH]);
      ctx.beginPath();
      ctx.arc(BOX / 2, BOX / 2, R, 0, Math.PI * 2);
      ctx.stroke();
      return ctx.getImageData(0, 0, BOX, BOX);
    },
  };
}

/**
 * How much to scale the image so the drawn ring clears a token of radius `r`
 * by `gap` screen pixels.
 */
export function haloScale(r: number, gap = 4): number {
  return ((r + gap) * PIXEL_RATIO) / R;
}
