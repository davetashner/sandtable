/** The shape of a campaign's outline map, and the two things worked out from it. */
export interface Theatre {
  land: string;
  box: [number, number, number, number];
}

export type Region = [number, number, number, number];

/** The frame `scripts/lib/theatre.ts` draws in; a test holds the two together. */
export const THEATRE_VIEW_BOX = '0 0 320 200';

const degrees = (v: number, positive: string, negative: string) =>
  v === 0 ? '0°' : `${Math.abs(v)}°${v < 0 ? negative : positive}`;

/** "47°N–52°N, 0°–9°E", from `[west, south, east, north]`. */
export function extentLabel([west, south, east, north]: Region): string {
  const lat = (v: number) => degrees(v, 'N', 'S');
  const lon = (v: number) => degrees(v, 'E', 'W');
  return `${lat(south)}–${lat(north)}, ${lon(west)}–${lon(east)}`;
}

/** Corner brackets rather than a closed box, so the coast stays legible. */
export function brackets([x, y, w, h]: Theatre['box']): string {
  const arm = Math.min(18, w / 3, h / 3);
  return [
    `M${x} ${y + arm}v${-arm}h${arm}`,
    `M${x + w - arm} ${y}h${arm}v${arm}`,
    `M${x + w} ${y + h - arm}v${arm}h${-arm}`,
    `M${x + arm} ${y + h}h${-arm}v${-arm}`,
  ].join('');
}
