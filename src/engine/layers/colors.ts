/**
 * Colours for data layers come from the design tokens (src/styles/tokens.css),
 * read at run time so light/dark and the design-system palette (sand-neh.1)
 * flow through without literal colours in the engine. The layers vary alpha
 * and mix channels, so we parse the CSS value once per token and cache it per
 * theme.
 */
import type { Side } from '../../packs/schema/index.js';

export type RGBA = [number, number, number, number];

const cache = new Map<string, RGBA>();

/** Parse `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()`/`rgba()`. */
export function parseCssColor(value: string, alpha = 255): RGBA | undefined {
  const v = value.trim();
  const hex = /^#([0-9a-f]{3,8})$/i.exec(v);
  if (hex) {
    let h = hex[1]!;
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
    if (h.length !== 6 && h.length !== 8) return undefined;
    const n = parseInt(h, 16);
    return h.length === 8
      ? [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
      : [(n >>> 16) & 255, (n >>> 8) & 255, n & 255, alpha];
  }
  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)$/i.exec(
    v,
  );
  if (rgb) {
    const a =
      rgb[4] === undefined
        ? alpha
        : rgb[4].endsWith('%')
          ? Math.round((parseFloat(rgb[4]) / 100) * 255)
          : Math.round(parseFloat(rgb[4]) * 255);
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), a];
  }
  return undefined;
}

/** Reset the cache (theme change, tests). */
export function resetTokenColors() {
  cache.clear();
}

/**
 * `--army-1` → [154, 46, 34, 255], from the document's computed style.
 * Falls back to a neutral grey when the token is missing or there is no DOM.
 */
export function tokenColor(token: string, alpha = 255): RGBA {
  const key = `${token}/${alpha}`;
  const hit = cache.get(key);
  if (hit) return hit;
  let rgba: RGBA | undefined;
  if (typeof document !== 'undefined') {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(token);
    if (raw) rgba = parseCssColor(raw, alpha);
  }
  const out: RGBA = rgba ?? [128, 128, 128, alpha];
  cache.set(key, out);
  return out;
}

/**
 * Token palettes, handed to a pack's alliances in the order the pack lists
 * them. The first token of each is the one its leading side takes, and those
 * six leads are what has to be told apart at a glance. That is why the second
 * and third oxbloods lead nothing: beside `--army-1` they are the same colour
 * to anyone not holding a swatch.
 */
const PALETTES: readonly (readonly string[])[] = [
  ['--army-1', '--army-2', '--army-3'],
  ['--french', '--brass', '--muted'],
  ['--olive', '--ink', '--muted'],
  ['--ink', '--muted'],
  ['--brass', '--muted'],
  ['--muted', '--ink'],
];

/**
 * The two sides of the First World War keep their colours whichever a pack
 * lists first. Only as a pair: where one appears without the other it is one
 * alliance among several — the Central Powers are the fifth of six in the
 * Russian Civil War — and it takes its turn.
 */
const PINNED: Readonly<Record<string, number>> = { 'central powers': 0, entente: 1 };

/** A side that belongs to no alliance takes what the alliances left. */
const UNALIGNED: readonly string[] = ['--brass', '--ink', '--muted'];

const EVERY_TOKEN: readonly string[] = [...new Set(PALETTES.flat())];

const allianceOf = (side: Side) => (side.alliance ?? '').trim().toLowerCase();

/** Which palette each alliance paints from, in pack order around the pinned ones. */
function palettesFor(alliances: readonly string[]): Map<string, readonly string[]> {
  const out = new Map<string, readonly string[]>();
  const reserved = new Set<number>();
  if (Object.keys(PINNED).every((a) => alliances.includes(a))) {
    for (const [a, i] of Object.entries(PINNED)) {
      out.set(a, PALETTES[i]!);
      reserved.add(i);
    }
  }
  const free = PALETTES.filter((_, i) => !reserved.has(i));
  let next = 0;
  for (const a of alliances) {
    if (out.has(a)) continue;
    out.set(a, free[next % free.length]!);
    next += 1;
  }
  return out;
}

/**
 * One token per side. Every alliance's leading side is served first, so no
 * alliance can lose its colour to another's second member; the rest of each
 * alliance then takes the free tokens of its own palette, and repeats its own
 * colours, never an opponent's, once those run out.
 */
function assignTokens(sides: readonly Side[]): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set<string>();
  const give = (side: Side, token: string) => {
    out.set(side.id, token);
    taken.add(token);
  };
  const firstFree = (tokens: readonly string[]) => tokens.find((t) => !taken.has(t));

  const alliances = [...new Set(sides.map(allianceOf))].filter((a) => a !== '');
  const palettes = palettesFor(alliances);
  const members = new Map(alliances.map((a) => [a, sides.filter((s) => allianceOf(s) === a)]));

  for (const a of alliances) {
    const palette = palettes.get(a)!;
    give(members.get(a)![0]!, firstFree(palette) ?? firstFree(EVERY_TOKEN) ?? palette[0]!);
  }
  for (const a of alliances) {
    const [lead, ...rest] = members.get(a)!;
    const own = [out.get(lead!.id)!];
    rest.forEach((side, i) => {
      const fresh = firstFree(palettes.get(a)!);
      if (fresh) own.push(fresh);
      give(side, fresh ?? own[(i + 1) % own.length]!);
    });
  }
  sides
    .filter((s) => allianceOf(s) === '')
    .forEach((side, i) => {
      give(
        side,
        firstFree(UNALIGNED) ?? firstFree(EVERY_TOKEN) ?? UNALIGNED[i % UNALIGNED.length]!,
      );
    });
  return out;
}

/** A pack's `sides` array is stable, and this is asked per token per tick. */
const assigned = new WeakMap<readonly Side[], Map<string, string>>();

/** The token a side paints with, given the pack's sides list (stable per pack). */
export function sideToken(side: Side, sides: Side[]): string {
  let tokens = assigned.get(sides);
  if (!tokens) {
    tokens = assignTokens(sides);
    assigned.set(sides, tokens);
  }
  return tokens.get(side.id) ?? UNALIGNED[0]!;
}

export function sideColor(side: Side, sides: Side[], alpha = 255): RGBA {
  return tokenColor(sideToken(side, sides), alpha);
}
