import { useMemo } from 'react';
import { flushSync } from 'react-dom';
import { useClockControls, useViewStateControls } from '../../engine/ClockContext.js';
import type { Links } from '../../packs/schema/index.js';
import { packIndex } from '../../packs/seed.js';
import type { EntityLabeller } from '../../ui/TechCardView.js';

/** Labels and actions for entity ids, shared by cards and beat chips. */
export function useLabeller(): EntityLabeller {
  const controls = useViewStateControls();
  const clock = useClockControls();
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
        if (kind === 'events') {
          const span = packIndex.spans.events.get(id);
          if (!span) return undefined;
          const battle = packIndex.battleOfEvent.get(id);
          // Without a URL binding there is no focus to change, so an event on
          // a battle's own clock cannot be reached.
          if (battle && !controls) return undefined;
          return () => {
            const { start, end } = clock.get().range;
            const onThisClock = span.from >= start && span.from <= end;
            // A battle's event is seen from inside that battle; a campaign one
            // only needs the reader to leave a battle whose clock lacks it.
            // `seek` clamps to the range, and `FocusController` swaps the range
            // in an effect, so the focus has to be committed before seeking.
            if (battle || !onThisClock) flushSync(() => controls?.setFocus(battle));
            clock.seek(span.from);
          };
        }
        return undefined;
      },
    }),
    [controls, clock],
  );
}
