import { useMemo } from 'react';
import { flushSync } from 'react-dom';
import type { Clock } from '../../engine/clock.js';
import { useClockControls, useViewStateControls } from '../../engine/ClockContext.js';
import type { UrlBinding } from '../../engine/url-state.js';
import type { Links } from '../../packs/schema/index.js';
import { packIndex } from '../../packs/seed.js';
import type { EntityLabeller } from '../../ui/TechCardView.js';
import { useFramingActions } from '../framing/framing-context.js';
import { useSetPinnedEntity, type PinnedEntity } from '../highlight/highlight-context.js';

/**
 * Frame and ring a place on the map without writing `?card=` or closing an open
 * card (`sand-y1s`, `sand-vys.18`). Shared by prose `place:` links and place
 * chips on cards.
 */
export function locatePlace(
  id: string,
  controls: Pick<UrlBinding, 'get'> | null,
  frameLocation: (id: string, point: [number, number], focusId?: string) => void,
  setPinned: (pin: PinnedEntity | undefined) => void,
): (() => void) | undefined {
  const place = packIndex.places.get(id);
  if (!place) return undefined;
  return () => {
    const slots = controls?.get();
    frameLocation(id, place.lngLat, slots?.focus);
    setPinned({ id, card: slots?.card, focus: slots?.focus });
  };
}

/**
 * Move the clock to an event's start instant, entering the battle whose
 * sub-timeline holds it or leaving a battle whose clock does not.
 *
 * `seek` clamps to the clock's range, and `FocusController` swaps the range in
 * an effect, so any focus change is flushed synchronously before seeking.
 */
export function seekToEvent(
  id: string,
  clock: Clock,
  controls: Pick<UrlBinding, 'get' | 'setCard' | 'setFocus'> | null,
  opts: { closeCard?: boolean } = {},
): { ok: boolean; focus: string | undefined } {
  const span = packIndex.spans.events.get(id);
  if (!span) return { ok: false, focus: controls?.get().focus };
  const battle = packIndex.battleOfEvent.get(id);
  if (battle && !controls) return { ok: false, focus: undefined };
  const { start, end } = clock.get().range;
  const onThisClock = span.from >= start && span.from <= end;
  const currentFocus = controls?.get().focus;
  // A battle's event is seen from inside that battle; a campaign one only
  // needs the reader to leave a battle whose clock lacks it.
  const targetFocus = battle ?? (onThisClock ? currentFocus : undefined);
  const needFocusChange = targetFocus !== currentFocus;
  const needCardClear = Boolean(opts.closeCard && controls?.get().card !== undefined);
  if (needFocusChange || needCardClear) {
    flushSync(() => {
      if (needCardClear) controls?.setCard(undefined);
      if (needFocusChange) controls?.setFocus(targetFocus);
    });
  }
  clock.seek(span.from);
  return { ok: true, focus: targetFocus };
}

/** Labels and actions for entity ids, shared by cards and beat chips. */
export function useLabeller(): EntityLabeller {
  const controls = useViewStateControls();
  const clock = useClockControls();
  const { frameLocation } = useFramingActions();
  const setPinned = useSetPinnedEntity();
  return useMemo(
    () => ({
      label: (id) => packIndex.labels.get(id),
      open(id, kind: keyof Links) {
        if (
          kind === 'tech' ||
          kind === 'science' ||
          kind === 'documents' ||
          kind === 'historiography' ||
          kind === 'people' ||
          kind === 'casualties' ||
          kind === 'formations'
        )
          return () => controls?.setCard(id);
        if (kind === 'battles') return () => controls?.setFocus(id);
        if (kind === 'places') return locatePlace(id, controls, frameLocation, setPinned);
        if (kind === 'events') {
          const span = packIndex.spans.events.get(id);
          if (!span) return undefined;
          const battle = packIndex.battleOfEvent.get(id);
          // Without a URL binding there is no focus to change, so an event on
          // a battle's own clock cannot be reached.
          if (battle && !controls) return undefined;
          return () => {
            seekToEvent(id, clock, controls);
          };
        }
        return undefined;
      },
    }),
    [controls, clock, frameLocation, setPinned],
  );
}
