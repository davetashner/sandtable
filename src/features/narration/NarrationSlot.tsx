import { lazy, Suspense, type ComponentType } from 'react';
import { cueById } from '../../packs/audio-index.js';
import type { NarrationPlayerProps } from '../../ui/NarrationPlayer.js';

/**
 * Fetched only when something on screen has a recording, so a campaign with
 * none pays nothing for it. A failed fetch leaves the player out rather than
 * taking the dossier down: the prose is all there without it.
 */
const NarrationPlayer = lazy<ComponentType<NarrationPlayerProps>>(() =>
  import('../../ui/NarrationPlayer.js').then(
    (m) => ({ default: m.NarrationPlayer }),
    () => ({ default: () => null }),
  ),
);

export type NarrationSlotProps = Omit<NarrationPlayerProps, 'entry'> & { cue: string | undefined };

/** The player for a cue id, or nothing when there is no recording to play. */
export function NarrationSlot({ cue, ...rest }: NarrationSlotProps) {
  const entry = cue === undefined ? undefined : cueById(cue);
  if (!entry?.sources.length) return null;
  return (
    <Suspense fallback={null}>
      <NarrationPlayer entry={entry} {...rest} />
    </Suspense>
  );
}
