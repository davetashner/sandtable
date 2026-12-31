/**
 * MapLibre GL 6 `pmtiles://` protocol wrapper (`sand-4ft.7`).
 *
 * `pmtiles.Protocol` returns `{ data: null }` when a raster tile is absent from
 * a partially populated archive, while MapLibre 6's `ImageRequest` only settles
 * image requests when `response.data` is truthy or the protocol throws —
 * leaving missing DEM tiles loading indefinitely without triggering `MapView`'s
 * runtime fallback. Rejecting null-data `image` responses guarantees prompt
 * settlement and clean degradation to flat 2D.
 */
import type { AddProtocolAction } from 'maplibre-gl';
import type { Protocol } from 'pmtiles';

export function createPmtilesProtocolHandler(protocol: Pick<Protocol, 'tile'>): AddProtocolAction {
  return async (params, abortController) => {
    const res = await protocol.tile(params as Parameters<Protocol['tile']>[0], abortController);
    if (params.type === 'image' && res?.data == null) {
      throw new Error(`Missing raster tile in PMTiles archive: ${params.url}`);
    }
    return res;
  };
}
