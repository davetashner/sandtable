import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { describe, expect, it, vi } from 'vitest';
import {
  circles,
  extrusions,
  icons,
  labels,
  lines,
  MEDIA_PIN_MIN_ZOOM,
  MINIATURE_MIN_ZOOM,
  packLayerId,
  PACK_LAYERS,
  recede,
  SELECTABLE_LAYERS,
  syncPackLayers,
  textAnchor,
  type PackHost,
} from './pack-layers.js';

const at = (id: string, position: [number, number] = [4, 50]) => ({ id, position });
const RED: [number, number, number, number] = [200, 30, 20, 255];

/** Enough of a map to be drawn on. */
function host() {
  const sources = new Map<string, { setData: ReturnType<typeof vi.fn>; data: unknown }>();
  const layers: string[] = [];
  const images = new Map<string, unknown>();
  const map: PackHost = {
    getSource: (id) => sources.get(id),
    addSource: (id, spec) => sources.set(id, { setData: vi.fn(), data: spec.data }),
    getLayer: (id) => layers.find((l) => l === id),
    addLayer: (l) => layers.push(l.id),
    hasImage: (id) => images.has(id),
    addImage: (id, image) => images.set(id, image),
  };
  return { map, sources, layers, images };
}

describe('the pack layers', () => {
  it('are a style MapLibre accepts', () => {
    const sources = Object.fromEntries(
      PACK_LAYERS.map((l) => [
        l.source,
        { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      ]),
    );
    const style = { version: 8, sources, layers: PACK_LAYERS };
    expect(validateStyleMin(style as never)).toEqual([]);
  });

  it('share one paint per type, so each type is one shader program', () => {
    const paints = (type: string) =>
      new Set(PACK_LAYERS.filter((l) => l.type === type).map((l) => JSON.stringify(l.paint)));
    expect(paints('circle').size).toBe(1);
    expect(paints('symbol').size).toBe(2); // text, and icons, which paint nothing
  });

  it('mounts solar shading underneath places, routes, tokens and labels', () => {
    const ids = PACK_LAYERS.map((l) => l.id);
    expect(ids.indexOf('solar-night')).toBe(0);
    expect(ids.indexOf('solar-twilight')).toBe(1);
    expect(ids.indexOf('solar-twilight')).toBeLessThan(ids.indexOf('places-fort-ring'));
    expect(ids.indexOf('solar-twilight')).toBeLessThan(ids.indexOf('movement-ghost'));
    expect(ids.indexOf('solar-twilight')).toBeLessThan(ids.indexOf('movement-tokens'));
    expect(ids.indexOf('solar-twilight')).toBeLessThan(ids.indexOf('places-labels'));
  });

  it('uses butt caps on solar-twilight so world copies do not double up at ±180°', () => {
    const twilight = PACK_LAYERS.find((l) => l.id === 'solar-twilight');
    expect(twilight?.type).toBe('line');
    if (twilight?.type === 'line') {
      expect(twilight.layout?.['line-cap']).toBe('butt');
      expect(twilight.layout?.['line-join']).toBe('round');
    }
  });

  it('gates sightline pins at battle zoom and 3D miniatures at close battle zoom (sand-4ft.8)', () => {
    const sightlines = PACK_LAYERS.find((l) => l.id === 'media-sightlines');
    const pinApprox = PACK_LAYERS.find((l) => l.id === 'media-pin-approx');
    const pins = PACK_LAYERS.find((l) => l.id === 'media-pins');
    const pinIcons = PACK_LAYERS.find((l) => l.id === 'media-pin-icons');
    const miniatures = PACK_LAYERS.find((l) => l.id === 'miniature-extrusions');
    expect(sightlines?.minzoom).toBe(MEDIA_PIN_MIN_ZOOM);
    expect(pinApprox?.minzoom).toBe(MEDIA_PIN_MIN_ZOOM);
    expect(pins?.minzoom).toBe(MEDIA_PIN_MIN_ZOOM);
    expect(pinIcons?.minzoom).toBe(MEDIA_PIN_MIN_ZOOM);
    expect(miniatures?.type).toBe('fill-extrusion');
    expect(miniatures?.minzoom).toBe(MINIATURE_MIN_ZOOM);
    expect(SELECTABLE_LAYERS).toContain('media-pins');
    expect(SELECTABLE_LAYERS).not.toContain('media-pins-receded');
  });
});

describe('features', () => {
  it('strokes a circle through its radius, where MapLibre strokes outside it', () => {
    const [f] = circles('places-dots', [at('a')], () => ({
      radius: 7,
      stroke: RED,
      strokeWidth: 2,
    })).features;
    expect(f!.properties).toMatchObject({
      layer: 'places-dots',
      radius: 6,
      strokeWidth: 2,
      stroke: 'rgba(200, 30, 20, 1)',
      fill: 'rgba(0, 0, 0, 0)',
    });
  });

  it('gives a line its mode, and a march when none is said', () => {
    const path: [number, number][] = [
      [147, 45],
      [203, 21],
    ];
    const draw = (mode?: 'sea') =>
      lines('movement-ghost', [{ id: 'a', path }], () => ({
        color: RED,
        width: 2,
        ...(mode ? { mode } : {}),
      })).features[0]!;
    expect(draw('sea').properties['mode']).toBe('sea');
    expect(draw().properties['mode']).toBe('march');
    expect(draw().geometry.coordinates).toEqual(path); // past 180 as it was unwrapped
  });

  it('hangs a label the way the layout pass decided, in ems', () => {
    const [f] = labels('movement-labels', [at('a')], () => ({
      text: '1. Armee',
      size: 12,
      color: RED,
      halo: RED,
      at: { anchor: 'end', baseline: 'bottom', offset: [-6, -12] },
    })).features;
    expect(f!.properties).toMatchObject({ anchor: 'bottom-right', offset: [-0.5, -1] });
    expect(textAnchor({ anchor: 'middle', baseline: 'top' })).toBe('top');
    expect(textAnchor({ anchor: 'start', baseline: 'center' })).toBe('left');
  });

  it('builds 3D fill-extrusion features with height and optional base', () => {
    const ring: [number, number][] = [
      [5.5, 50.6],
      [5.51, 50.6],
      [5.51, 50.61],
      [5.5, 50.6],
    ];
    const [f] = extrusions('miniature-extrusions', [{ id: 'fort-1', ring }], () => ({
      color: RED,
      height: 44,
      base: 22,
    })).features;
    expect(f!.properties).toEqual({
      layer: 'miniature-extrusions',
      id: 'fort-1',
      color: 'rgba(200, 30, 20, 1)',
      height: 44,
      base: 22,
    });
    expect(f!.geometry).toEqual({ type: 'Polygon', coordinates: [ring] });
  });
});

describe('syncPackLayers', () => {
  const tokens = (...ids: string[]) =>
    circles(
      'movement-tokens',
      ids.map((id) => at(id)),
      () => ({ radius: 7, fill: RED }),
    );

  it('mounts every layer in order, drawn or not, and mounts them once', () => {
    const { map, layers } = host();
    syncPackLayers(map, [tokens('a')]);
    syncPackLayers(map, []);
    expect(layers).toEqual(PACK_LAYERS.map((l) => l.id));
  });

  it('sends a source only what changed, and empties one that has nothing left', () => {
    const { map, sources } = host();
    syncPackLayers(map, [tokens('a')]);
    const { setData } = sources.get('pack-movement')!;
    syncPackLayers(map, [tokens('a')]); // rebuilt by a tick, and the same
    expect(setData).not.toHaveBeenCalled();
    syncPackLayers(map, [tokens('a', 'b')]);
    expect(setData.mock.lastCall![0].features).toHaveLength(2);
    syncPackLayers(map, []);
    expect(setData.mock.lastCall![0].features).toEqual([]);
    expect(sources.get('pack-places')!.setData).not.toHaveBeenCalled();
  });

  it('registers an image before the symbol that wants it, and draws it once', () => {
    const { map, images } = host();
    const pixels = vi.fn(() => ({}) as ImageData);
    const layer = icons('commander-portraits', [at('a'), at('b')], () => ({
      image: { id: 'portrait x', pixelRatio: 2, pixels },
    }));
    const addSource = vi.spyOn(map, 'addSource').mockImplementation((id) => {
      if (id === 'pack-commanders') expect(images.has('portrait x')).toBe(true);
    });
    syncPackLayers(map, [layer]);
    syncPackLayers(map, [layer]);
    expect(addSource).toHaveBeenCalled();
    expect(pixels).toHaveBeenCalledTimes(1);
  });
});

describe('the spotlight (sand-4ft.3)', () => {
  const tokens = circles('movement-tokens', [at('a'), at('b')], () => ({ radius: 7, fill: RED }));

  it('marks what steps back, and leaves the sun and the ring alone', () => {
    const ring = circles('highlight-ring', [at('b')], () => ({ radius: 9, stroke: RED }));
    const [t, r] = recede([tokens, ring], (id) => id === 'a');
    expect(t!.features.map((f) => f.properties['receded'])).toEqual([undefined, 1]);
    expect(t!.features[0]).toBe(tokens.features[0]);
    expect(tokens.features[1]!.properties).not.toHaveProperty('receded');
    expect(r).toBe(ring);
  });

  it('draws the receded under everything that is not, apart from the sun and the ghosts', () => {
    const ids = PACK_LAYERS.map((l) => l.id);
    const last = ids.lastIndexOf(ids.filter((id) => id.endsWith('-receded')).at(-1)!);
    const lit = ids.filter((id) => !/-receded$|^(solar|history)-/.test(id));
    expect(ids.indexOf(lit[0]!)).toBe(last + 1);
    expect(ids).not.toContain('highlight-ring-receded');
    expect(ids.indexOf('history-labels')).toBeLessThan(ids.findIndex((id) => /-receded$/.test(id)));
    expect(ids.at(-1)).toBe('measure-pins');
  });

  it('joins the pieces of a receded trail edge to edge, so none shows twice', () => {
    const cap = (id: string) =>
      (PACK_LAYERS.find((l) => l.id === id)!.layout as Record<string, unknown>)['line-cap'];
    expect(cap('movement-trail-receded')).toBe('butt');
    expect(cap('movement-trail')).toBe('round');
  });

  it('keeps a receded token clickable, as the layer it belongs to', () => {
    expect(SELECTABLE_LAYERS).toContain('movement-tokens-receded');
    expect(packLayerId('movement-tokens-receded')).toBe('movement-tokens');
    expect(packLayerId('movement-tokens')).toBe('movement-tokens');
  });

  it('fades by feature, in every layer the spotlight can step back', () => {
    const { map } = host();
    const addSource = vi.spyOn(map, 'addSource');
    syncPackLayers(map, []);
    for (const [, spec] of addSource.mock.calls) expect(spec.promoteId).toBe('id');
    for (const l of PACK_LAYERS.filter((l) => l.id.endsWith('-receded')))
      expect(JSON.stringify(l.paint), l.id).toContain('["feature-state","opacity"]');
  });
});
