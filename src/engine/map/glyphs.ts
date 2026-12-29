/**
 * Client-side SDF glyph generator for MapLibre (`sand-vys.12`, extended to all
 * map faces in `sand-4ft.1` for zero external network origins).
 *
 * MapLibre takes its letterforms as ranges of 256 signed-distance glyphs from
 * `style.glyphs`. Both the pack's own labels (IBM Plex Sans / Mono) and the
 * basemap's labels (Protomaps' Noto Sans stacks) are rasterised on demand from
 * our self-hosted `/fonts/` webfonts through MapLibre's custom protocol
 * (`pack-glyphs://{fontstack}/{range}`), so no font or glyph PBF ever crosses
 * an external origin.
 */
import TinySDF from '@mapbox/tiny-sdf';
import type { RequestParameters } from 'maplibre-gl';
import type { PackFont } from '../layers/pack-layers.js';

export const GLYPH_PROTOCOL = 'pack-glyphs';
export const DEFAULT_GLYPHS_URL = `${GLYPH_PROTOCOL}://{fontstack}/{range}`;

export interface GlyphFace {
  readonly family: string;
  readonly fallback: string;
  readonly weight: number;
  readonly style: 'normal' | 'italic';
}

const PACK_FACES: Record<PackFont, GlyphFace> = {
  'IBM Plex Mono SemiBold': {
    family: 'IBM Plex Mono',
    fallback: 'monospace',
    weight: 600,
    style: 'normal',
  },
  'IBM Plex Sans Medium': {
    family: 'IBM Plex Sans',
    fallback: 'sans-serif',
    weight: 500,
    style: 'normal',
  },
  'IBM Plex Sans SemiBold': {
    family: 'IBM Plex Sans',
    fallback: 'sans-serif',
    weight: 600,
    style: 'normal',
  },
};

const BASEMAP_FACES: Record<string, GlyphFace> = {
  'Noto Sans Regular': {
    family: 'IBM Plex Sans',
    fallback: 'sans-serif',
    weight: 400,
    style: 'normal',
  },
  'Noto Sans Medium': {
    family: 'IBM Plex Sans',
    fallback: 'sans-serif',
    weight: 500,
    style: 'normal',
  },
  'Noto Sans Italic': {
    family: 'IBM Plex Sans',
    fallback: 'sans-serif',
    weight: 400,
    style: 'italic',
  },
};

/** Resolve any requested MapLibre font stack to a local self-hosted face. */
export function resolveFace(stack: string): GlyphFace {
  const first = stack.split(',')[0]?.trim() ?? stack;
  const known = (PACK_FACES as Record<string, GlyphFace>)[first] ?? BASEMAP_FACES[first];
  if (known) return known;
  const mono = /mono/i.test(first);
  const italic = /italic/i.test(first);
  const weight = /bold/i.test(first) ? 600 : /medium/i.test(first) ? 500 : 400;
  return {
    family: mono ? 'IBM Plex Mono' : 'IBM Plex Sans',
    fallback: mono ? 'monospace' : 'sans-serif',
    weight,
    style: italic ? 'italic' : 'normal',
  };
}

/** What a glyph server's ranges are drawn at, and the border round each glyph. */
const FONT_SIZE = 24;
const BORDER = 3;
/** From the alphabetic baseline to where a glyph server measures `top` from. */
const BASELINE = 27;
/** Glyphs drawn before the page is given a turn. */
const BATCH = 32;

const packFontOf = (url: string): PackFont | undefined =>
  (Object.keys(PACK_FACES) as PackFont[]).find((f) => url.includes(`/${f}/`));

/**
 * Rewrites pack-font glyph requests when a caller supplies a custom HTTP
 * `glyphs` template; leaves `pack-glyphs://` URLs and non-glyph requests alone.
 */
export function transformRequest(url: string, type?: string): RequestParameters | undefined {
  if (type !== 'Glyphs' || url.startsWith(`${GLYPH_PROTOCOL}://`)) return undefined;
  const plain = decodeURI(url);
  const font = packFontOf(plain);
  const range = /(\d+-\d+)\.pbf/.exec(plain)?.[1];
  return font && range ? { url: `${GLYPH_PROTOCOL}://${font}/${range}` } : undefined;
}

export interface Glyph {
  id: number;
  /** Distances, `width + 6` by `height + 6`. */
  bitmap: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
  left: number;
  top: number;
  advance: number;
}

function varint(out: number[], value: number): void {
  let v = value;
  while (v > 0x7f) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
}

/** The protocol buffer a glyph server answers with: `glyphs.proto`, one font stack. */
export function encodeGlyphs(name: string, range: string, glyphs: readonly Glyph[]): Uint8Array {
  const uint = (out: number[], field: number, value: number) => {
    varint(out, field << 3);
    varint(out, value);
  };
  const sint = (out: number[], field: number, value: number) =>
    uint(out, field, value < 0 ? -value * 2 - 1 : value * 2);
  const bytes = (out: number[], field: number, value: ArrayLike<number>) => {
    varint(out, (field << 3) | 2);
    varint(out, value.length);
    for (let i = 0; i < value.length; i++) out.push(value[i]!);
  };
  const text = (value: string) => new TextEncoder().encode(value);

  const stack: number[] = [];
  bytes(stack, 1, text(name));
  bytes(stack, 2, text(range));
  for (const g of glyphs) {
    const body: number[] = [];
    uint(body, 1, g.id);
    bytes(body, 2, g.bitmap);
    uint(body, 3, g.width);
    uint(body, 4, g.height);
    sint(body, 5, g.left);
    sint(body, 6, g.top);
    uint(body, 7, g.advance);
    bytes(stack, 3, body);
  }
  const out: number[] = [];
  bytes(out, 1, stack);
  return Uint8Array.from(out);
}

const nextTurn = () => new Promise<void>((resolve) => setTimeout(resolve));

/** Draw one range of one face. */
async function drawRange(font: string, first: number, last: number): Promise<Glyph[]> {
  const { family, fallback, weight, style } = resolveFace(font);
  const chars: string[] = [];
  for (let id = first; id <= last; id++) {
    const char = String.fromCodePoint(id);
    // Controls, marks that sit on another letter, and code points nobody has assigned.
    if (!/[\p{C}\p{M}]/u.test(char)) chars.push(char);
  }
  // A glyph drawn before its face arrives is the fallback's, and MapLibre keeps
  // it for good. A face that never arrives is not a reason to have no labels.
  const fontSpec = `${style === 'italic' ? 'italic ' : ''}${weight} ${FONT_SIZE}px "${family}"`;
  await document.fonts?.load(fontSpec, chars.join('')).catch(() => undefined);

  const sdf = new TinySDF({
    fontSize: FONT_SIZE,
    buffer: BORDER,
    fontFamily: `"${family}", ${fallback}`,
    fontWeight: String(weight),
    fontStyle: style,
  });
  const out: Glyph[] = [];
  for (const [i, char] of chars.entries()) {
    if (i > 0 && i % BATCH === 0) await nextTurn();
    const g = sdf.draw(char);
    out.push({
      id: char.codePointAt(0)!,
      bitmap: g.data,
      width: g.glyphWidth,
      height: g.glyphHeight,
      left: g.glyphLeft,
      top: g.glyphTop - BASELINE,
      advance: Math.round(g.glyphAdvance),
    });
  }
  return out;
}

/** Ranges already drawn: a theme change makes MapLibre ask for all of them again. */
const drawn = new Map<string, Promise<Uint8Array>>();

/** The protocol handler: `pack-glyphs://<face>/<first>-<last>`. */
export async function loadGlyphs({ url }: RequestParameters): Promise<{ data: ArrayBuffer }> {
  let range = drawn.get(url);
  if (!range) {
    const body = decodeURI(url).slice(GLYPH_PROTOCOL.length + 3);
    const sep = body.lastIndexOf('/');
    const name = body.slice(0, sep);
    const span = body.slice(sep + 1);
    const [first, last] = span.split('-').map(Number) as [number, number];
    range = drawRange(name, first, last).then((glyphs) => encodeGlyphs(name, span, glyphs));
    drawn.set(url, range);
  }
  // A copy: whoever asked may hand the buffer on to a worker.
  return { data: (await range).slice().buffer as ArrayBuffer };
}
