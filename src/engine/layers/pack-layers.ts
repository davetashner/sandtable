/**
 * The pack's own map layers, as native MapLibre sources and layers
 * (`sand-vys.12`, ADR 0025's second amendment).
 *
 * Everything the campaign draws — routes, trails, tokens, portraits, places,
 * strength markers and their labels — is a few hundred features at most, so
 * it is GeoJSON on the map's own renderer. There used to be a second WebGL
 * framework here, and compiling its programs froze every campaign load.
 *
 * Two decisions keep that cost from coming back:
 *
 * - **The layer list is a constant.** Everything that varies — colour, radius,
 *   width, where a label sits — is a property of the feature and is read by an
 *   expression. MapLibre builds one shader program per *shape* of paint, not
 *   per layer, so eleven circle layers with one paint between them are one
 *   program. It also means a layer never needs restyling: a theme change is new
 *   data like any other.
 * - **One source per family.** A token, its trail and its label travel to the
 *   worker and back in one piece, so a label cannot lag its army by a frame.
 *
 * The builders next door say what is drawn; this file says how, and
 * `syncPackLayers` puts it on a map.
 */
import type {
  CircleLayerSpecification,
  ExpressionSpecification,
  FillExtrusionLayerSpecification,
  FillLayerSpecification,
  GeoJSONSourceSpecification,
  LineLayerSpecification,
  SymbolLayerSpecification,
} from 'maplibre-gl';
import type { MovementMode } from '../../packs/schema/index.js';
import { MOTION } from '../../styles/motion.js';
import type { RGBA } from './colors.js';
import type { LabelPlacement } from './places.js';

type LngLat = [number, number];

/** An image a layer refers to by id, drawn only if the map does not hold it yet. */
export interface MapImage {
  id: string;
  /** Image pixels per CSS pixel. */
  pixelRatio: number;
  /** Undefined where there is no canvas to draw on. */
  pixels: () => ImageData | undefined;
}

export interface PackFeature {
  type: 'Feature';
  properties: Record<string, string | number>;
  geometry:
    | { type: 'Point'; coordinates: LngLat }
    | { type: 'LineString'; coordinates: LngLat[] }
    | { type: 'Polygon'; coordinates: LngLat[][] };
}

/** One layer's worth of what is drawn at this instant. */
export interface PackLayer {
  id: PackLayerId;
  /** The rows the features were made from — what the map probe counts. */
  data: readonly unknown[];
  features: readonly PackFeature[];
  images: readonly MapImage[];
  /** What a click on the feature carrying this `id` does. */
  onSelect?: ((id: string) => void) | undefined;
}

// ---------------------------------------------------------------- the styles

/** A colour with its alpha, as MapLibre wants it. */
export const css = ([r, g, b, a]: RGBA): string =>
  `rgba(${r}, ${g}, ${b}, ${Math.round((a / 255) * 1000) / 1000})`;

export const CLEAR = 'rgba(0, 0, 0, 0)';

const FILL: Pick<FillLayerSpecification, 'paint'> = {
  paint: {
    'fill-color': ['get', 'fill'],
    // Disable fill antialiasing so global night polygons meet cleanly across
    // world-copy tile seams at ±180° without a 1px hairline.
    'fill-antialias': false,
  },
};

const EXTRUSION: Pick<FillExtrusionLayerSpecification, 'paint'> = {
  paint: {
    'fill-extrusion-color': ['get', 'color'],
    'fill-extrusion-height': ['get', 'height'],
    'fill-extrusion-base': ['get', 'base'],
    'fill-extrusion-opacity': 0.92,
    'fill-extrusion-vertical-gradient': true,
  },
};

/** Battle zoom threshold at which geolocated archival photo sightline pins appear. */
export const MEDIA_PIN_MIN_ZOOM = 10;
/** Close battle zoom threshold at which 3D matte-brass miniatures emerge. */
export const MINIATURE_MIN_ZOOM = 12;

const TWILIGHT: Pick<LineLayerSpecification, 'layout' | 'paint'> = {
  // Butt caps prevent translucent twilight strokes from extending past ±180°
  // and doubling up into a visible dark blot where world copies meet.
  layout: { 'line-cap': 'butt', 'line-join': 'round' },
  paint: {
    'line-color': ['get', 'color'],
    'line-width': ['get', 'width'],
    'line-blur': ['get', 'blur'],
  },
};

/**
 * How strongly one feature is drawn. Feature state rather than a property, so
 * the spotlight can fade each feature on its own without sending its source to
 * the worker again (`spotlight-fade.ts`). Whole until something says otherwise.
 */
const OPACITY: ExpressionSpecification = ['number', ['feature-state', 'opacity'], 1];

const CIRCLE: Pick<CircleLayerSpecification, 'paint'> = {
  paint: {
    'circle-opacity': OPACITY,
    'circle-stroke-opacity': OPACITY,
    'circle-radius': ['get', 'radius'],
    'circle-color': ['get', 'fill'],
    'circle-stroke-color': ['get', 'stroke'],
    'circle-stroke-width': ['get', 'strokeWidth'],
    // A token is a size on the screen, wherever it stands on a tilted map.
    'circle-pitch-scale': 'viewport',
  },
};

const ICON: Pick<SymbolLayerSpecification, 'layout' | 'paint'> = {
  paint: { 'icon-opacity': OPACITY },
  layout: {
    'icon-image': ['get', 'icon'],
    'icon-size': ['get', 'scale'],
    'icon-overlap': 'always',
    'icon-ignore-placement': true,
    'symbol-z-order': 'source',
  },
};

/** An arrowhead: an icon turned to its heading and pushed forward along it. */
const ARROW: Pick<SymbolLayerSpecification, 'layout' | 'paint'> = {
  ...ICON,
  layout: {
    ...ICON.layout,
    'icon-rotate': ['get', 'bearing'],
    'icon-rotation-alignment': 'map',
    'icon-offset': ['array', 'number', 2, ['get', 'offset']] as never,
  },
};

/**
 * Labels arrive with their place already chosen: `placeLabels` ranks armies
 * over commanders over markers over towns and keeps every label off every
 * dot, which MapLibre's collision index — symbols only, and blind to circles —
 * has no way to be told. So a pack label is always drawn. It is still *in* the
 * index, which is what makes the basemap's own labels give way to it.
 */
const label = (font: PackFont): Pick<SymbolLayerSpecification, 'layout' | 'paint'> => ({
  layout: {
    'text-field': ['get', 'text'],
    'text-font': [font],
    'text-size': ['get', 'size'],
    'text-anchor': ['get', 'anchor'],
    'text-offset': ['array', 'number', 2, ['get', 'offset']] as never,
    'text-line-height': 1,
    // In ems, and MapLibre wraps at ten unless told otherwise.
    'text-max-width': 100,
    'text-overlap': 'always',
    'symbol-z-order': 'source',
  },
  paint: {
    'text-opacity': OPACITY,
    'text-color': ['get', 'color'],
    'text-halo-color': ['get', 'halo'],
    'text-halo-width': 1.5,
  },
});

/**
 * How each mode draws. A march is a solid line — the army is on the ground
 * the whole way. A transfer by rail, sea or air is the long dash: the
 * formation is aboard something and off the map until it arrives. The road
 * gets a dash of its own, short and close, so a column of cars reads as
 * movement over the ground but not as a march (sand-23b.8). In line widths.
 */
export const DASH: Record<Exclude<MovementMode, 'march'>, [number, number]> = {
  motor: [1, 1.5],
  rail: [3, 2],
  sea: [3, 2],
  air: [3, 2],
};

const LINE = {
  layout: { 'line-cap': 'round', 'line-join': 'round' },
  paint: {
    'line-color': ['get', 'color'],
    'line-width': ['get', 'width'],
    'line-opacity': OPACITY,
  },
} as const satisfies Pick<LineLayerSpecification, 'layout' | 'paint'>;

/**
 * The faces the pack's labels are set in. MapLibre takes one name per face;
 * `map/glyphs.ts` knows which web font and weight each one is.
 */
export type PackFont = 'IBM Plex Mono SemiBold' | 'IBM Plex Sans Medium' | 'IBM Plex Sans SemiBold';
const MONO: PackFont = 'IBM Plex Mono SemiBold';
const SANS: PackFont = 'IBM Plex Sans Medium';
const SANS_BOLD: PackFont = 'IBM Plex Sans SemiBold';

/** A line whose dash is its feature's `mode`. */
const DASHED = {
  layout: LINE.layout,
  paint: {
    ...LINE.paint,
    'line-dasharray': [
      'match',
      ['get', 'mode'],
      'motor',
      ['literal', DASH.motor],
      ['rail', 'sea', 'air'],
      ['literal', DASH.rail],
      ['literal', [1, 0]],
    ],
  },
} satisfies Pick<LineLayerSpecification, 'layout' | 'paint'>;

/**
 * Every layer, bottom to top: live solar day/night shading underneath
 * everything, then where history had the armies of a branch (sand-4ft.6), then
 * the tactical annotations (sand-4ft.4), then towns under the strength markers,
 * both under the armies, commanders over those, the ring round whatever the
 * dossier is pointing at, and the reader's own dividers over all of them.
 */
const LAYERS = [
  { id: 'solar-night', source: 'pack-solar', type: 'fill', ...FILL },
  { id: 'solar-twilight', source: 'pack-solar', type: 'line', ...TWILIGHT },
  { id: 'history-routes', source: 'pack-history', type: 'line', ...DASHED },
  { id: 'history-links', source: 'pack-history', type: 'line', ...DASHED },
  { id: 'history-tokens', source: 'pack-history', type: 'symbol', ...ICON },
  { id: 'history-labels', source: 'pack-history', type: 'symbol', ...label(SANS) },
  { id: 'annotation-fills', source: 'pack-annotations', type: 'fill', ...FILL },
  { id: 'annotation-lines', source: 'pack-annotations', type: 'line', ...DASHED },
  { id: 'annotation-heads', source: 'pack-annotations', type: 'symbol', ...ARROW },
  { id: 'annotation-labels', source: 'pack-annotations', type: 'symbol', ...label(SANS_BOLD) },
  {
    id: 'miniature-extrusions',
    source: 'pack-miniatures',
    type: 'fill-extrusion',
    minzoom: MINIATURE_MIN_ZOOM,
    ...EXTRUSION,
  },
  { id: 'places-fort-ring', source: 'pack-places', type: 'circle', ...CIRCLE },
  { id: 'places-dots', source: 'pack-places', type: 'circle', ...CIRCLE },
  { id: 'places-labels', source: 'pack-places', type: 'symbol', ...label(SANS) },
  { id: 'tally-markers', source: 'pack-tallies', type: 'circle', ...CIRCLE },
  { id: 'tally-marker-labels', source: 'pack-tallies', type: 'symbol', ...label(MONO) },
  { id: 'movement-ghost', source: 'pack-routes', type: 'line', ...DASHED },
  { id: 'movement-trail', source: 'pack-movement', type: 'line', ...LINE },
  { id: 'movement-arrows', source: 'pack-movement', type: 'symbol', ...ARROW },
  { id: 'movement-approx', source: 'pack-movement', type: 'symbol', ...ICON },
  { id: 'movement-tokens', source: 'pack-movement', type: 'circle', ...CIRCLE },
  { id: 'movement-labels', source: 'pack-movement', type: 'symbol', ...label(MONO) },
  { id: 'commander-approx', source: 'pack-commanders', type: 'symbol', ...ICON },
  { id: 'commander-rings', source: 'pack-commanders', type: 'circle', ...CIRCLE },
  { id: 'commander-fallback', source: 'pack-commanders', type: 'circle', ...CIRCLE },
  { id: 'commander-portraits', source: 'pack-commanders', type: 'symbol', ...ICON },
  { id: 'commander-labels', source: 'pack-commanders', type: 'symbol', ...label(SANS_BOLD) },
  {
    id: 'media-sightlines',
    source: 'pack-media',
    type: 'fill',
    minzoom: MEDIA_PIN_MIN_ZOOM,
    ...FILL,
  },
  {
    id: 'media-pin-approx',
    source: 'pack-media',
    type: 'symbol',
    minzoom: MEDIA_PIN_MIN_ZOOM,
    ...ICON,
  },
  {
    id: 'media-pins',
    source: 'pack-media',
    type: 'circle',
    minzoom: MEDIA_PIN_MIN_ZOOM,
    ...CIRCLE,
  },
  {
    id: 'media-pin-icons',
    source: 'pack-media',
    type: 'symbol',
    minzoom: MEDIA_PIN_MIN_ZOOM,
    ...ICON,
  },
  { id: 'highlight-pulse', source: 'pack-highlight', type: 'circle', ...CIRCLE },
  { id: 'highlight-casing', source: 'pack-highlight', type: 'circle', ...CIRCLE },
  { id: 'highlight-ground', source: 'pack-highlight', type: 'circle', ...CIRCLE },
  { id: 'highlight-token', source: 'pack-highlight', type: 'circle', ...CIRCLE },
  { id: 'highlight-portrait', source: 'pack-highlight', type: 'symbol', ...ICON },
  { id: 'highlight-ring', source: 'pack-highlight', type: 'circle', ...CIRCLE },
  { id: 'highlight-labels', source: 'pack-highlight', type: 'symbol', ...label(SANS_BOLD) },
  { id: 'measure-casing', source: 'pack-measure', type: 'line', ...LINE },
  { id: 'measure-arc', source: 'pack-measure', type: 'line', ...LINE },
  { id: 'measure-pins', source: 'pack-measure', type: 'circle', ...CIRCLE },
] as const satisfies readonly (
  | FillLayerSpecification
  | FillExtrusionLayerSpecification
  | CircleLayerSpecification
  | LineLayerSpecification
  | SymbolLayerSpecification
)[];

export type PackLayerId = (typeof LAYERS)[number]['id'];

type PackLayerSpec =
  | FillLayerSpecification
  | FillExtrusionLayerSpecification
  | CircleLayerSpecification
  | LineLayerSpecification
  | SymbolLayerSpecification;

/**
 * The spotlight (sand-4ft.3). A feature marked `receded` is drawn by its
 * layer's twin, which lies under everything still lit. How faint it is belongs
 * to the feature, not to the twin: see `spotlight-fade.ts`.
 */
const RECEDED = '-receded';
/** How far the background steps back while something is in the spotlight. */
export const RECEDED_OPACITY = 0.35;
/** `--dur-base`, for paint that CSS cannot reach (`src/styles/motion.ts`). */
export const SPOTLIGHT_MS = MOTION.duration.base;

/**
 * Whether the spotlight can step a layer back: not the sun, nor the ring round
 * what is lit, nor an annotation, which is on the map because of the moment,
 * nor what the reader asked for: a ghost, already faint, or the dividers.
 */
export const recedes = (id: PackLayerId) =>
  !/^(solar|highlight|annotation|history|measure|media|miniature)-/.test(id);
/** What lies under even the receded: a ghost is never drawn over an army. */
const beneath = (id: PackLayerId) => /^(solar|history)-/.test(id);
const twinOf = (id: PackLayerId) => `${id}${RECEDED}`;

const specs = (receded: boolean, layers: readonly PackLayerSpec[]): PackLayerSpec[] =>
  layers.map((l) => {
    const id = l.id as PackLayerId;
    const spec = {
      ...l,
      id: receded ? twinOf(id) : id,
      filter: [
        'all',
        ['==', ['get', 'layer'], id],
        receded ? ['has', 'receded'] : ['!', ['has', 'receded']],
      ],
    } as PackLayerSpec;
    // A trail is several pieces end to end. Seen through, their round caps
    // would overlap into beads, so the twin's pieces meet edge to edge.
    if (receded && id === 'movement-trail') spec.layout = { ...LINE.layout, 'line-cap': 'butt' };
    return spec;
  });

/**
 * The specs as MapLibre is given them: each layer takes its own features from
 * its source. Everything receded lies under everything that is not, so no
 * faded portrait covers an army in the spotlight.
 */
export const PACK_LAYERS: readonly PackLayerSpec[] = [
  ...specs(
    false,
    LAYERS.filter((l) => beneath(l.id)),
  ),
  ...specs(
    true,
    LAYERS.filter((l) => recedes(l.id)),
  ),
  ...specs(
    false,
    LAYERS.filter((l) => !beneath(l.id)),
  ),
];

/** The lowest pack layer: what anything belonging to the basemap mounts beneath. */
export const LOWEST_PACK_LAYER: PackLayerId = LAYERS[0].id;

const SOURCES = [...new Set(LAYERS.map((l) => l.source))];
/** The sources whose features the spotlight can step back. */
export const RECEDING_SOURCES: readonly string[] = [
  ...new Set(LAYERS.filter((l) => recedes(l.id)).map((l) => l.source)),
];

/** The layers a click means something on. A ring or a label over one lets it through. */
const SELECTABLE: PackLayerId[] = [
  'tally-markers',
  'movement-tokens',
  'commander-rings',
  'media-pins',
];
/** With their twins: a token that has stepped back still opens its card. */
export const SELECTABLE_LAYERS: string[] = [
  ...SELECTABLE,
  ...SELECTABLE.filter(recedes).map(twinOf),
];

/** The layer a hit belongs to, whichever of the two drew it. */
export const packLayerId = (drawnBy: string): string =>
  drawnBy.endsWith(RECEDED) ? drawnBy.slice(0, -RECEDED.length) : drawnBy;

// ------------------------------------------------------- features, by the kind

interface Row {
  id: string;
}
interface Placed extends Row {
  position: LngLat;
}

const point = (
  layer: PackLayerId,
  d: Placed,
  properties: Record<string, string | number>,
): PackFeature => ({
  type: 'Feature',
  properties: { layer, id: d.id, ...properties },
  geometry: { type: 'Point', coordinates: d.position },
});

export interface CircleStyle {
  /** To the middle of the stroke, in screen pixels. */
  radius: number;
  fill?: RGBA | undefined;
  stroke?: RGBA | undefined;
  strokeWidth?: number;
}

export function circles<D extends Placed>(
  id: PackLayerId,
  data: readonly D[],
  style: (d: D) => CircleStyle,
  onSelect?: ((d: D) => void) | undefined,
): PackLayer {
  return {
    id,
    data,
    images: [],
    features: data.map((d) => {
      const s = style(d);
      const width = s.stroke ? (s.strokeWidth ?? 1) : 0;
      return point(id, d, {
        // MapLibre strokes outside the radius; the radius given is to mid-stroke.
        radius: s.radius - width / 2,
        fill: s.fill ? css(s.fill) : CLEAR,
        stroke: s.stroke ? css(s.stroke) : CLEAR,
        strokeWidth: width,
      });
    }),
    ...(onSelect
      ? {
          onSelect: (picked: string) => {
            const d = data.find((row) => row.id === picked);
            if (d) onSelect(d);
          },
        }
      : {}),
  };
}

export interface LineStyle {
  color: RGBA;
  width: number;
  mode?: MovementMode;
}

export function lines<D extends Row & { path: LngLat[] }>(
  id: PackLayerId,
  data: readonly D[],
  style: (d: D) => LineStyle,
): PackLayer {
  return {
    id,
    data,
    images: [],
    features: data.map((d) => {
      const s = style(d);
      return {
        type: 'Feature',
        properties: {
          layer: id,
          id: d.id,
          color: css(s.color),
          width: s.width,
          mode: s.mode ?? 'march',
        },
        geometry: { type: 'LineString', coordinates: d.path },
      };
    }),
  };
}

/** Shapes given as one closed ring each. */
export function areas<D extends Row & { ring: LngLat[] }>(
  id: PackLayerId,
  data: readonly D[],
  fill: (d: D) => RGBA,
): PackLayer {
  return {
    id,
    data,
    images: [],
    features: data.map((d) => ({
      type: 'Feature',
      properties: { layer: id, id: d.id, fill: css(fill(d)) },
      geometry: { type: 'Polygon', coordinates: [d.ring] },
    })),
  };
}

export interface ExtrusionStyle {
  color: RGBA;
  /** Top elevation above ground, in metres. */
  height: number;
  /** Base elevation above ground, in metres (default 0). */
  base?: number;
}

/** 3D extruded footprints given as one closed ring each (sand-4ft.8). */
export function extrusions<D extends Row & { ring: LngLat[] }>(
  id: PackLayerId,
  data: readonly D[],
  style: (d: D) => ExtrusionStyle,
): PackLayer {
  return {
    id,
    data,
    images: [],
    features: data.map((d) => {
      const s = style(d);
      return {
        type: 'Feature',
        properties: {
          layer: id,
          id: d.id,
          color: css(s.color),
          height: s.height,
          base: s.base ?? 0,
        },
        geometry: { type: 'Polygon', coordinates: [d.ring] },
      };
    }),
  };
}

export interface IconStyle {
  image: MapImage;
  scale?: number;
  /** Set for an arrowhead: where it points, and how far ahead of its point it sits, in pixels. */
  heading?: { bearing: number; forward: number };
}

export function icons<D extends Placed>(
  id: PackLayerId,
  data: readonly D[],
  style: (d: D) => IconStyle,
): PackLayer {
  const images = new Map<string, MapImage>();
  const features = data.map((d) => {
    const { image, scale = 1, heading } = style(d);
    images.set(image.id, image);
    const feature = point(id, d, { icon: image.id, scale });
    if (!heading) return feature;
    // MapLibre scales the offset with the icon, and turns it with the icon.
    const offset = [0, -heading.forward / scale] as never;
    return {
      ...feature,
      properties: { ...feature.properties, bearing: heading.bearing, offset },
    };
  });
  return { id, data, features, images: [...images.values()] };
}

export interface LabelStyle {
  text: string;
  size: number;
  color: RGBA;
  halo: RGBA;
  /** Where the text hangs from its point, and how far off, in screen pixels. */
  at: Pick<LabelPlacement, 'anchor' | 'baseline' | 'offset'>;
}

/** Our slots name the side of the text that faces the point; so does `text-anchor`. */
export function textAnchor({ anchor, baseline }: Pick<LabelPlacement, 'anchor' | 'baseline'>) {
  const x = anchor === 'start' ? 'left' : anchor === 'end' ? 'right' : '';
  const y = baseline === 'center' ? '' : baseline;
  return [y, x].filter(Boolean).join('-') || 'center';
}

export function labels<D extends Placed>(
  id: PackLayerId,
  data: readonly D[],
  style: (d: D) => LabelStyle,
): PackLayer {
  return {
    id,
    data,
    images: [],
    features: data.map((d) => {
      const s = style(d);
      const feature = point(id, d, {
        text: s.text,
        size: s.size,
        color: css(s.color),
        halo: css(s.halo),
        anchor: textAnchor(s.at),
      });
      // Ems, not pixels.
      const offset = s.at.offset.map((px) => px / s.size);
      return { ...feature, properties: { ...feature.properties, offset: offset as never } };
    }),
  };
}

/** The same layers, with every feature `lit` says no to marked to step back. */
export function recede(
  layers: readonly PackLayer[],
  lit: (featureId: string) => boolean,
): PackLayer[] {
  return layers.map((l) =>
    recedes(l.id)
      ? {
          ...l,
          features: l.features.map((f) =>
            lit(String(f.properties['id']))
              ? f
              : { ...f, properties: { ...f.properties, receded: 1 } },
          ),
        }
      : l,
  );
}

// ------------------------------------------------------------------ the map

/** The slice of MapLibre's map this module touches, as for the front and the borders. */
export interface PackHost {
  getSource(id: string): unknown;
  addSource(id: string, spec: GeoJSONSourceSpecification): unknown;
  getLayer(id: string): unknown;
  addLayer(layer: PackLayerSpec): unknown;
  hasImage(id: string): boolean;
  addImage(id: string, image: ImageData, options: { pixelRatio: number }): unknown;
}

/**
 * What each source was last given. Keyed by the source object, so one that a
 * new style threw away takes its entry with it.
 */
const holding = new WeakMap<object, string>();

/**
 * Put this instant's layers on the map. The style must be loaded.
 *
 * Called on every tick and every camera move, and most of what it is handed
 * has not changed: a source already holding the same features is left alone,
 * because `setData` re-tiles in a worker whether or not anything differs.
 */
export function syncPackLayers(map: PackHost, layers: readonly PackLayer[]): void {
  // Images first: a symbol laid out before its image exists is drawn without it.
  for (const image of layers.flatMap((l) => l.images)) {
    if (map.hasImage(image.id)) continue;
    const pixels = image.pixels();
    if (pixels) map.addImage(image.id, pixels, { pixelRatio: image.pixelRatio });
  }

  const bySource = new Map<string, PackFeature[]>(SOURCES.map((s) => [s, []]));
  const sourceOf = new Map<string, string>(LAYERS.map((l) => [l.id, l.source]));
  for (const l of layers) bySource.get(sourceOf.get(l.id)!)!.push(...l.features);

  for (const [id, features] of bySource) {
    const data = { type: 'FeatureCollection' as const, features };
    const next = JSON.stringify(features);
    const source = map.getSource(id) as { setData: (d: unknown) => void } | undefined;
    if (source) {
      if (holding.get(source) === next) continue;
      source.setData(data);
      holding.set(source, next);
      continue;
    }
    // `promoteId`, so feature state can be set by the id the pack gives.
    map.addSource(id, { type: 'geojson', data, promoteId: 'id' });
    const added = map.getSource(id);
    if (added) holding.set(added, next);
  }
  for (const spec of PACK_LAYERS) if (!map.getLayer(spec.id)) map.addLayer(spec);
}
