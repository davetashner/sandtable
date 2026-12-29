/**
 * React glue: routes for the active branch + the clock → the movement layers.
 * Composition is memoised per branch; the layers are rebuilt on every tick,
 * and `syncPackLayers` sends the map only what changed.
 */
import { useMemo } from 'react';
import type { Branch, Formation, Route, Side } from '../../packs/schema/index.js';
import { useClock } from '../ClockContext.js';
import { buildHistoryScene, type Ghost } from './history.js';
import { composeRoutes } from './movement.js';
import { buildMovementScene, type TokenDatum } from './movement-layers.js';
import type { PackLayer } from './pack-layers.js';
import type { Box } from './places.js';

export interface MovementSource {
  routes: Route[];
  formations: Formation[];
  sides: Side[];
}

export interface MovementLayoutOptions {
  /** Screen projection for label layout (MapLibre's map.project); omit for the static layout. */
  project?: ((lngLat: [number, number]) => [number, number] | null) | undefined;
  /** Bump when the projection changes (map moves) so labels re-lay-out while the clock is paused. */
  placementKey?: number | undefined;
  /** The theme the layers are painted in; a new one repaints them (`useMapTheme`). */
  theme?: string | undefined;
  /**
   * The formation to emphasise. The caller's, not the hook's: a click opens a
   * card and the open card is what is highlighted, so a second copy here could
   * only fall out of step with it (sand-vys.5).
   */
  highlight?: string | undefined;
  /** What a click on a token does: open the formation's card (sand-y0u.29). */
  onSelect?: ((formationId: string) => void) | undefined;
  /** Draw where history had the armies too, under a branch that moved them (sand-4ft.6). */
  compare?: boolean | undefined;
}

/** The branch every pack has, whatever it calls it: the base routes, uncut. */
const HISTORY: Branch = { id: '', title: '', kind: 'historical', summary: '' };
const NO_GHOSTS: Ghost[] = [];

export function useMovementLayers(
  source: MovementSource,
  branch: Branch,
  layout: MovementLayoutOptions = {},
): {
  layers: PackLayer[];
  /** The formations drawn at this instant — what the keyboard roster reads (sand-pmz.11). */
  tokens: TokenDatum[];
  /** Screen boxes of token dots and labels — obstacles for the place labels. */
  labelBoxes: Box[];
  /** The formations history had elsewhere, when comparing. */
  ghosts: Ghost[];
} {
  const { now, range } = useClock();
  const composed = useMemo(
    () => composeRoutes(source.routes, source.formations, source.sides, branch),
    [source, branch],
  );
  const { project, placementKey, theme, highlight, onSelect } = layout;
  const scene = useMemo(
    () =>
      buildMovementScene({
        routes: composed,
        now,
        rangeStart: range.start,
        sides: source.sides,
        ...(highlight ? { highlight } : {}),
        ...(onSelect ? { onSelect } : {}),
        project,
      }),
    // placementKey is a deliberate extra dependency: same projection function, new camera.
    // So is theme: the colours are read from the tokens while the scene is built.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [composed, now, range.start, source.sides, highlight, project, placementKey, theme, onSelect],
  );
  const comparing = layout.compare === true && branch.kind === 'counterfactual';
  const actual = useMemo(
    () =>
      comparing
        ? composeRoutes(source.routes, source.formations, source.sides, HISTORY)
        : undefined,
    [comparing, source],
  );
  const history = useMemo(
    () =>
      actual &&
      buildHistoryScene({
        actual,
        shown: composed,
        tokens: scene.tokens,
        now,
        sides: source.sides,
        project,
        under: scene.labelBoxes,
      }),
    // `scene` already changes with the camera and the theme.
    [actual, composed, scene, now, source.sides, project],
  );
  return useMemo(
    () => ({
      layers: history ? [...history.layers, ...scene.layers] : scene.layers,
      tokens: scene.tokens,
      labelBoxes: history ? [...scene.labelBoxes, ...history.labelBoxes] : scene.labelBoxes,
      ghosts: history?.ghosts ?? NO_GHOSTS,
    }),
    [scene, history],
  );
}
