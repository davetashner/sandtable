import { useMemo, type ReactNode } from 'react';
import { useClockControls, useViewStateControls } from '../../engine/ClockContext.js';
import { packSlugFor } from '../../packs/pack-loader.js';
import { packIndex } from '../../packs/seed.js';
import { EntityLinkContext, type EntityRoute } from '../../ui/entity-link-context.js';
import { locationOf } from '../framing/beat-frame.js';
import { useFramingActions } from '../framing/framing-context.js';
import { useSetPinnedEntity } from '../highlight/highlight-context.js';
import { seekToEvent } from './useLabeller.js';

/**
 * Resolves entity links inside `Prose` against the loaded pack (`sand-y1s`).
 *
 * Subscribes to neither the clock nor URL slots: all four hooks return stable
 * handles, so mounting this near the root never re-renders the shell on ticks
 * or URL changes.
 */
export function EntityLinkProvider({ children }: { children: ReactNode }) {
  const clock = useClockControls();
  const controls = useViewStateControls();
  const { frameLocation } = useFramingActions();
  const setPinned = useSetPinnedEntity();

  const resolve = useMemo(
    () =>
      (id: string): EntityRoute => {
        if (packIndex.battles.has(id)) return { kind: 'battle' };

        const eventSpan = packIndex.spans.events.get(id);
        if (eventSpan) {
          const battle = packIndex.battleOfEvent.get(id);
          return {
            kind: 'event',
            at: eventSpan.from,
            battle,
            ...(battle && !controls
              ? {}
              : {
                  open: () => {
                    const res = seekToEvent(id, clock, controls, { closeCard: true });
                    if (!res.ok) return;
                    const point = locationOf(id);
                    if (point) {
                      frameLocation(id, point, res.focus);
                      setPinned({ id, card: undefined, focus: res.focus });
                    }
                  },
                }),
          };
        }

        if (id.startsWith('place:')) {
          const place = packIndex.places.get(id);
          return {
            kind: 'place',
            ...(place
              ? {
                  locate: () => {
                    const slots = controls?.get();
                    frameLocation(id, place.lngLat, slots?.focus);
                    setPinned({ id, card: slots?.card, focus: slots?.focus });
                  },
                }
              : {}),
          };
        }

        const pack = packSlugFor(id);
        if (pack) return { kind: 'pack', pack };

        return { kind: 'card' };
      },
    [clock, controls, frameLocation, setPinned],
  );

  return <EntityLinkContext.Provider value={resolve}>{children}</EntityLinkContext.Provider>;
}
