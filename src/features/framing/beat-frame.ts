import { frameAround } from '../../engine/framing.js';
import type { BBox, NarrativeBeat } from '../../packs/schema/index.js';
import { packIndex, seed } from '../../packs/seed.js';
import type { Framing } from '../../ui/MapSurface.js';

type Point = [number, number];

/** Where an entity is, for the kinds that stay in one place. */
export function locationOf(id: string): Point | undefined {
  const at = (place: string | undefined) => place && packIndex.places.get(place)?.lngLat;
  const battle = packIndex.battles.get(id);
  if (battle) return at(battle.place) || battle.camera.center;
  const event = packIndex.events.get(id);
  if (event) return at(event.place) || event.lngLat;
  return at(id) || undefined;
}

/**
 * Where the map goes for a beat: the camera its author gave it, or a frame
 * around the places, events and battles it links to. A beat that names nowhere
 * gets the whole theatre, because the frame of the beat before it would be
 * showing the reader the wrong ground.
 */
export function frameForBeat(beat: NarrativeBeat): Framing {
  if (beat.camera) return { camera: beat.camera };
  const theatre: BBox = packIndex.battles.get(beat.focus ?? '')?.region ?? seed.pack.region;
  const { places = [], events = [], battles = [] } = beat.links ?? {};
  const points = [...places, ...events, ...battles.filter((id) => id !== beat.focus)]
    .map(locationOf)
    .filter((p): p is Point => p !== undefined);
  return { region: frameAround(points, theatre) ?? theatre };
}
