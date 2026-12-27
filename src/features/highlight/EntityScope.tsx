import { useEffect, type ReactNode, type SyntheticEvent } from 'react';
import { packIndex } from '../../packs/seed.js';
import { useSetHoveredEntity } from './highlight-context.js';

/** Families the map can point to. A hovered source or tech card is nowhere on it. */
const LOCATED = [
  packIndex.formations,
  packIndex.people,
  packIndex.places,
  packIndex.battles,
  packIndex.events,
];

function entityAt(e: SyntheticEvent): string | undefined {
  const el = e.target instanceof Element ? e.target.closest('[data-entity]') : null;
  const id = el?.getAttribute('data-entity');
  return id && LOCATED.some((family) => family.has(id)) ? id : undefined;
}

/**
 * Reports the entity the reader is pointing at, by pointer or by keyboard, for
 * everything inside it (sand-vys.5). One listener rather than one per link: a
 * name in the prose, a chip and a face in the cast each carry `data-entity`,
 * and none of them has to know there is a map.
 *
 * `contentKey` is what is on screen. A link that is clicked is usually replaced
 * by what it opened, and an element that has gone reports no leaving.
 */
export function EntityScope({
  contentKey,
  children,
}: {
  contentKey: string | undefined;
  children: ReactNode;
}) {
  const setHovered = useSetHoveredEntity();
  useEffect(() => () => setHovered(undefined), [contentKey, setHovered]);
  return (
    <div
      className="entity-scope"
      onPointerOver={(e) => setHovered(entityAt(e))}
      onPointerLeave={() => setHovered(undefined)}
      onFocus={(e) => setHovered(entityAt(e))}
      onBlur={() => setHovered(undefined)}
    >
      {children}
    </div>
  );
}
