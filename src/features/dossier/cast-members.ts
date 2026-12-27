import { portraitFor } from '../../packs/media-index.js';
import { packIndex, seed } from '../../packs/seed.js';
import type { CastMember } from '../../ui/CastStrip.js';

/** The pack's cast joined to the shared people and media registries (sand-9ts). */
export const CAST_MEMBERS: CastMember[] = seed.cast.map((c) => {
  const person = packIndex.people.get(c.person);
  return {
    id: c.id,
    person: c.person,
    name: person?.name ?? c.person,
    role: c.role,
    side: c.side,
    portrait: portraitFor(c.person),
  };
});
