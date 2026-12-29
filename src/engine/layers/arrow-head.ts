/**
 * The head of a movement arrow (sand-4ft.3): a notched staff-map point drawn
 * once on a canvas per side colour, facing north. The layer turns it to the
 * heading and scales it to the formation's weight.
 */
import type { RGBA } from './colors.js';
import { css, type MapImage } from './pack-layers.js';
import type { Box } from './places.js';

/** Geometry in the image's own 64×64 box, the middle of the head at its centre. */
const BOX = 64;
const TIP = 7;
const BARB = 57;
const NOTCH = 45;
const HALF_WIDTH = 22;
const EDGE = 6;
const PIXEL_RATIO = 2;

/** Tip to barbs at scale 1, in screen pixels. */
export const ARROW_HEAD = (BARB - TIP) / PIXEL_RATIO;

/**
 * The screen box a drawn head fills, for labels to keep clear of. `at` is the
 * point it is anchored to and `ahead` any point further along its heading, both
 * projected; `head` and `forward` are the arrow's own, in pixels.
 */
export function arrowHeadBox(
  at: readonly [number, number],
  ahead: readonly [number, number],
  { head, forward }: { head: number; forward: number },
): Box {
  const length = Math.hypot(ahead[0] - at[0], ahead[1] - at[1]) || 1;
  const [ux, uy] = [(ahead[0] - at[0]) / length, (ahead[1] - at[1]) / length];
  const scale = head / ARROW_HEAD;
  const barb = (HALF_WIDTH / PIXEL_RATIO) * scale;
  const edge = (EDGE / 2 / PIXEL_RATIO) * scale;
  // The tip, then the two barbs: how far along the heading, and how far off it.
  const corners = [
    [forward + head / 2, 0],
    [forward - head / 2, barb],
    [forward - head / 2, -barb],
  ].map(([f, s]) => [at[0] + ux * f! - uy * s!, at[1] + uy * f! + ux * s!] as const);
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  return {
    x0: Math.min(...xs) - edge,
    y0: Math.min(...ys) - edge,
    x1: Math.max(...xs) + edge,
    y1: Math.max(...ys) + edge,
  };
}

/** The head in one colour, edged in the panel's so it reads over another side's trail. */
export function arrowHead(color: RGBA, edge: RGBA): MapImage {
  const fill = css(color);
  const stroke = css(edge);
  return {
    id: `arrow-head ${fill} ${stroke}`,
    pixelRatio: PIXEL_RATIO,
    pixels: () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = BOX;
      const ctx = canvas.getContext('2d');
      if (!ctx) return undefined;
      const mid = BOX / 2;
      ctx.beginPath();
      ctx.moveTo(mid, TIP);
      ctx.lineTo(mid + HALF_WIDTH, BARB);
      ctx.lineTo(mid, NOTCH);
      ctx.lineTo(mid - HALF_WIDTH, BARB);
      ctx.closePath();
      ctx.lineJoin = 'round';
      ctx.lineWidth = EDGE;
      ctx.strokeStyle = stroke;
      ctx.stroke();
      ctx.fillStyle = fill;
      ctx.fill();
      return ctx.getImageData(0, 0, BOX, BOX);
    },
  };
}
