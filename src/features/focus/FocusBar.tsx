import { useMemo } from 'react';
import { useViewStateControls } from '../../engine/ClockContext.js';
import { useActiveBeat } from '../../engine/useActiveBeat.js';
import { packIndex, seed } from '../../packs/seed.js';
import { Breadcrumb } from '../../ui/Breadcrumb.js';
import type { ChapterBeat } from '../../ui/ChapterIndex.js';
import { useBranch, useFocus } from '../view/view.js';
import { useGoToBeat } from './useGoToBeat.js';

export function FocusBar() {
  const branch = useBranch();
  const focus = useFocus();
  const controls = useViewStateControls();
  const goToBeat = useGoToBeat();
  const activeBeat = useActiveBeat(seed.beats, branch.id, focus?.id, packIndex.spans.beats);

  const beats = useMemo<ChapterBeat[]>(
    () =>
      seed.beats
        .filter((b) => !b.focus && (!b.branch || b.branch === branch.id))
        .map((b) => ({
          id: b.id,
          title: b.title,
          dateLabel: b.dateLabel,
          ...(branch.kind === 'counterfactual' && b.branch === branch.id
            ? { hypothetical: true }
            : {}),
        })),
    [branch],
  );

  return (
    <Breadcrumb
      campaignTitle={seed.pack.title}
      battles={seed.battles}
      focus={focus}
      beats={beats}
      activeBeatId={activeBeat?.id}
      onSelectBeat={goToBeat}
      onEnter={(id) => controls?.setFocus(id)}
      onExit={() => controls?.setFocus(undefined)}
    />
  );
}
