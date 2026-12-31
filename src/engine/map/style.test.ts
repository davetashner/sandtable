import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GLYPHS_URL,
  DEFAULT_SUPPRESS_RADIUS_M,
  defaultSpriteUrl,
  filterToExpression,
  BASEMAP_SOURCE,
  buildStyle,
  DEFAULT_TILES_URL,
  DROPPED_LAYERS,
  GRATICULE_LAYER_ID,
  GRATICULE_SOURCE,
  HILLSHADE_LAYER_ID,
  HILLSHADE_SOURCE,
  MAP_PALETTE,
  TERRAIN_SOURCE,
} from './style.js';

describe('filterToExpression', () => {
  it('rewrites legacy filters into expressions and passes expressions through', () => {
    expect(filterToExpression(['==', 'kind', 'locality'])).toEqual([
      '==',
      ['get', 'kind'],
      'locality',
    ]);
    expect(filterToExpression(['in', 'kind', 'a', 'b'])).toEqual([
      'in',
      ['get', 'kind'],
      ['literal', ['a', 'b']],
    ]);
    expect(filterToExpression(['!in', '$type', 'Point'])).toEqual([
      '!',
      ['in', ['geometry-type'], ['literal', ['Point']]],
    ]);
    expect(
      filterToExpression(['all', ['has', 'name'], ['!has', 'x'], ['>=', 'pmap:rank', 2]]),
    ).toEqual(['all', ['has', 'name'], ['!', ['has', 'x']], ['>=', ['get', 'pmap:rank'], 2]]);
    expect(filterToExpression(['none', ['==', '$id', 1]])).toEqual([
      '!',
      ['any', ['==', ['id'], 1]],
    ]);
    const expr = ['==', ['get', 'kind'], 'locality'];
    expect(filterToExpression(expr)).toBe(expr);
    expect(filterToExpression(undefined)).toEqual(['literal', true]);
  });
});

describe('buildStyle', () => {
  it('drops basemap settlement labels near the places the pack labels itself (sand-3uq)', () => {
    const filterOf = (l: object | undefined) =>
      (l as { filter?: unknown } | undefined)?.filter ?? null;
    const plain = buildStyle();
    const locality = plain.layers.find((l) => l.id === 'places_locality');
    expect(locality).toBeDefined();
    expect(JSON.stringify(filterOf(locality))).not.toContain('distance');

    const paris: [number, number] = [2.3522, 48.8566];
    const style = buildStyle({ suppressLocalityLabelsNear: [paris] });
    const filter = filterOf(style.layers.find((l) => l.id === 'places_locality')) as unknown[];
    // existing filter kept — as an expression, legacy syntax can't mix — and
    // the distance test appended (zoom-dependent radius by default)
    expect(filter[0]).toBe('all');
    expect(filter[1]).toEqual(['==', ['get', 'kind'], 'locality']);
    expect(filter[filter.length - 1]).toEqual([
      '>',
      ['distance', { type: 'MultiPoint', coordinates: [paris] }],
      DEFAULT_SUPPRESS_RADIUS_M,
    ]);
    const fixed = buildStyle({ suppressLocalityLabelsNear: [paris], suppressRadiusM: 5000 });
    const fixedFilter = filterOf(fixed.layers.find((l) => l.id === 'places_locality')) as unknown[];
    expect(fixedFilter[fixedFilter.length - 1]).toEqual([
      '>',
      ['distance', { type: 'MultiPoint', coordinates: [paris] }],
      5000,
    ]);
    // other symbol layers untouched
    const other = style.layers.filter((l) => l.type === 'symbol' && !/^places_/.test(l.id));
    expect(other.every((l) => !JSON.stringify(filterOf(l)).includes('distance'))).toBe(true);
    // no points → no change
    expect(buildStyle({ suppressLocalityLabelsNear: [] }).layers).toEqual(plain.layers);
  });

  it('builds a v8 style with our PMTiles source and themed basemap layers', () => {
    const style = buildStyle();
    expect(style.version).toBe(8);
    const src = style.sources[BASEMAP_SOURCE] as { type: string; url: string; attribution: string };
    expect(src.type).toBe('vector');
    expect(src.url).toBe(`pmtiles://${DEFAULT_TILES_URL}`);
    expect(src.attribution).toMatch(/OpenStreetMap/);
    expect(style.layers.length).toBeGreaterThan(30);
    expect(
      style.layers.every(
        (l) =>
          l.type === 'background' ||
          (l as { source?: string }).source === BASEMAP_SOURCE ||
          (l as { source?: string }).source === GRATICULE_SOURCE,
      ),
    ).toBe(true);
    const bg = style.layers.find((l) => l.type === 'background') as {
      paint: { 'background-color': string };
    };
    expect(bg.paint['background-color']).toBe(MAP_PALETTE.light.background);
  });

  it('switches palette with the theme and accepts a custom archive', () => {
    const dark = buildStyle({ theme: 'dark', tilesUrl: 'https://example.org/tiles/x.pmtiles' });
    const bg = dark.layers.find((l) => l.type === 'background') as {
      paint: { 'background-color': string };
    };
    expect(bg.paint['background-color']).toBe(MAP_PALETTE.dark.background);
    expect((dark.sources[BASEMAP_SOURCE] as { url: string }).url).toBe(
      'pmtiles://https://example.org/tiles/x.pmtiles',
    );
  });

  it('refines the basemap into a staff map: rivers and rails early, modern political layers gone', () => {
    const style = buildStyle();
    const ids = new Set(style.layers.map((l) => l.id));
    for (const dropped of DROPPED_LAYERS) expect(ids.has(dropped)).toBe(false);
    const river = style.layers.find((l) => l.id === 'water_river')!;
    expect(river.minzoom).toBe(6);
    const rail = style.layers.find((l) => l.id === 'roads_rail')!;
    expect(rail.minzoom).toBe(6);
    expect((rail as { paint: { 'line-dasharray': number[] } }).paint['line-dasharray']).toEqual([
      4, 2,
    ]);
    const label = style.layers.find((l) => l.id === 'water_waterway_label')!;
    expect(label.minzoom).toBe(7);
    expect(style.layers.find((l) => l.id === 'buildings')!.minzoom).toBe(13);
    expect(style.layers.find((l) => l.id === 'places_locality')).toBeDefined();
  });
});

describe('the coastline (sand-neh.31)', () => {
  it.each(['light', 'dark'] as const)('is valid MapLibre inside the whole style in %s', (theme) => {
    // Not paranoia. `sand-neh.33` was a layer MapLibre dropped in silence for
    // an illegal expression — it does not throw, it drops and logs a warning,
    // so an invisible layer and a correct one look identical from outside.
    expect(validateStyleMin(buildStyle({ theme }))).toEqual([]);
  });

  it('strokes the land polygons, immediately above the fill it belongs to', () => {
    const layers = buildStyle({ theme: 'light' }).layers;
    const earth = layers.findIndex((l) => l.id === 'earth');
    const coast = layers.findIndex((l) => l.id === 'earth-coastline');
    expect(earth).toBeGreaterThanOrEqual(0);
    expect(coast).toBe(earth + 1);
    // `LayerSpecification` is a union and `background` carries no source, so
    // both ends are read through the same narrow shape.
    const sourced = (i: number) =>
      layers[i] as { type: string; source?: string; 'source-layer'?: string };
    expect(sourced(coast).type).toBe('line');
    // Same source layer as the fill: the basemap has no coastline of its own.
    expect(sourced(coast)['source-layer']).toBe('earth');
    expect(sourced(coast).source).toBe(sourced(earth).source);
  });

  it('is drawn in both themes, because the sea and the land differ in both', () => {
    const colour = (theme: 'light' | 'dark') => {
      const l = buildStyle({ theme }).layers.find((x) => x.id === 'earth-coastline');
      return (l as { paint: Record<string, unknown> }).paint['line-color'];
    };
    expect(colour('light')).not.toBe(colour('dark'));
  });
});

describe('globe projection, atmosphere and ocean graticule (sand-4ft.1)', () => {
  it.each([
    ['light', 'mercator'],
    ['dark', 'mercator'],
    ['light', 'globe'],
    ['dark', 'globe'],
  ] as const)('produces a valid MapLibre v8 style for %s / %s', (theme, projection) => {
    expect(validateStyleMin(buildStyle({ theme, projection }))).toEqual([]);
  });

  it('sets native globe projection and war-room sky only when projection is globe', () => {
    const mercator = buildStyle({ theme: 'light' });
    expect(mercator.projection).toBeUndefined();
    expect(mercator.sky).toBeUndefined();

    const explicitMercator = buildStyle({ theme: 'dark', projection: 'mercator' });
    expect(explicitMercator.projection).toBeUndefined();
    expect(explicitMercator.sky).toBeUndefined();

    const lightGlobe = buildStyle({ theme: 'light', projection: 'globe' });
    expect(lightGlobe.projection).toEqual({ type: 'globe' });
    expect(lightGlobe.sky).toBeDefined();

    const darkGlobe = buildStyle({ theme: 'dark', projection: 'globe' });
    expect(darkGlobe.projection).toEqual({ type: 'globe' });
    expect(darkGlobe.sky).toBeDefined();
    expect(darkGlobe.sky!['sky-color']).not.toBe(lightGlobe.sky!['sky-color']);
  });

  it('embeds a pure inline GeoJSON graticule above earth/water and below rivers, rails and labels', () => {
    const style = buildStyle({ theme: 'light', projection: 'globe' });
    const src = style.sources[GRATICULE_SOURCE] as {
      type: string;
      data: { type: string; features: unknown[] };
    };
    expect(src.type).toBe('geojson');
    expect(src.data.type).toBe('FeatureCollection');
    expect(src.data.features.length).toBeGreaterThan(40);
    // Pure client-side data: no external URL.
    expect('url' in src).toBe(false);

    const water = style.layers.findIndex((l) => l.id === 'water');
    const graticule = style.layers.findIndex((l) => l.id === GRATICULE_LAYER_ID);
    const river = style.layers.findIndex((l) => l.id === 'water_river');
    const rail = style.layers.findIndex((l) => l.id === 'roads_rail');
    const firstSymbol = style.layers.findIndex((l) => l.type === 'symbol');

    expect(graticule).toBeGreaterThan(water);
    expect(graticule).toBeLessThan(river);
    expect(graticule).toBeLessThan(rail);
    expect(graticule).toBeLessThan(firstSymbol);
  });

  it('uses local self-hosted glyphs and same-origin sprites with zero external hosts', () => {
    for (const theme of ['light', 'dark'] as const) {
      const style = buildStyle({ theme, projection: 'globe' });
      expect(style.glyphs).toBe(DEFAULT_GLYPHS_URL);
      expect(style.sprite).toBe(defaultSpriteUrl(theme));
      expect(String(style.sprite)).toMatch(new RegExp(`/map/sprites/${theme}$`));
      expect(String(style.glyphs)).not.toContain('protomaps.github.io');
      expect(String(style.sprite)).not.toContain('protomaps.github.io');
    }
  });
});

describe('self-hosted 3D terrain & shaded relief (sand-4ft.7)', () => {
  it.each([
    ['light', false, 'mercator'],
    ['dark', false, 'mercator'],
    ['light', true, 'mercator'],
    ['dark', true, 'mercator'],
    ['dark', true, 'globe'],
  ] as const)(
    'produces a valid MapLibre v8 style for %s / 3d=%s / %s',
    (theme, terrain3d, projection) => {
      const style = buildStyle({
        theme,
        projection,
        terrainTilesUrl: '/assets/tiles/oahu-dem-z12.pmtiles',
        terrain3d,
      });
      expect(validateStyleMin(style)).toEqual([]);
    },
  );

  it('omits DEM sources, hillshade layer, and 3D terrain when terrainTilesUrl is absent', () => {
    const style = buildStyle({ theme: 'light', terrain3d: true });
    expect(style.sources[HILLSHADE_SOURCE]).toBeUndefined();
    expect(style.sources[TERRAIN_SOURCE]).toBeUndefined();
    expect(style.layers.some((l) => l.id === HILLSHADE_LAYER_ID)).toBe(false);
    expect(style.terrain).toBeUndefined();
  });

  it('mounts distinct raster-dem sources for themed hillshade and optional 3D terrain', () => {
    const light2d = buildStyle({
      theme: 'light',
      terrainTilesUrl: '/assets/tiles/liege-meuse-dem-z12.pmtiles',
      terrain3d: false,
    });
    const hillshadeSrc = light2d.sources[HILLSHADE_SOURCE] as {
      type: string;
      url: string;
      encoding: string;
      tileSize: number;
    };
    expect(HILLSHADE_SOURCE).not.toBe(TERRAIN_SOURCE);
    expect(hillshadeSrc.type).toBe('raster-dem');
    expect(hillshadeSrc.url).toBe('pmtiles:///assets/tiles/liege-meuse-dem-z12.pmtiles');
    expect(hillshadeSrc.encoding).toBe('terrarium');
    expect(hillshadeSrc.tileSize).toBe(256);
    expect(light2d.sources[TERRAIN_SOURCE]).toBeUndefined();
    expect(light2d.terrain).toBeUndefined();

    const earth = light2d.layers.findIndex((l) => l.id === 'earth');
    const hillshade = light2d.layers.findIndex((l) => l.id === HILLSHADE_LAYER_ID);
    const water = light2d.layers.findIndex((l) => l.id === 'water');
    const river = light2d.layers.findIndex((l) => l.id === 'water_river');
    const firstSymbol = light2d.layers.findIndex((l) => l.type === 'symbol');
    expect(hillshade).toBeGreaterThan(earth);
    expect(hillshade).toBeLessThan(water);
    expect(hillshade).toBeLessThan(river);
    expect(hillshade).toBeLessThan(firstSymbol);
    expect((light2d.layers[hillshade] as { source: string }).source).toBe(HILLSHADE_SOURCE);

    const dark3d = buildStyle({
      theme: 'dark',
      terrainTilesUrl: '/assets/tiles/oahu-dem-z12.pmtiles',
      terrain3d: true,
      terrainExaggeration: 1.5,
    });
    expect(dark3d.terrain).toEqual({ source: TERRAIN_SOURCE, exaggeration: 1.5 });
    expect(dark3d.sources[HILLSHADE_SOURCE] as { url: string; encoding: string }).toEqual(
      expect.objectContaining({
        url: 'pmtiles:///assets/tiles/oahu-dem-z12.pmtiles',
        encoding: 'terrarium',
      }),
    );
    expect(dark3d.sources[TERRAIN_SOURCE] as { url: string; encoding: string }).toEqual(
      expect.objectContaining({
        url: 'pmtiles:///assets/tiles/oahu-dem-z12.pmtiles',
        encoding: 'terrarium',
      }),
    );
    const darkHillshadeLayer = dark3d.layers.find((l) => l.id === HILLSHADE_LAYER_ID) as {
      source: string;
      paint: Record<string, unknown>;
    };
    expect(darkHillshadeLayer.source).toBe(HILLSHADE_SOURCE);
    expect(darkHillshadeLayer.source).not.toBe(dark3d.terrain?.source);

    const lightPaint = (light2d.layers[hillshade] as { paint: Record<string, unknown> }).paint;
    const darkPaint = darkHillshadeLayer.paint;
    expect(lightPaint['hillshade-shadow-color']).not.toBe(darkPaint['hillshade-shadow-color']);
    expect(lightPaint['hillshade-highlight-color']).not.toBe(
      darkPaint['hillshade-highlight-color'],
    );
  });
});
