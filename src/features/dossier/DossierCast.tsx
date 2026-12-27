import { useViewStateControls } from '../../engine/ClockContext.js';
import { seed } from '../../packs/seed.js';
import { CastStrip } from '../../ui/CastStrip.js';
import type { OpenCard } from '../view/useCard.js';
import { CAST_MEMBERS } from './cast-members.js';

/**
 * The cast for the dossier's disclosure (sand-9ts). A face opens its person
 * card, and pressing the open one again closes it — so the strip is a toggle
 * rather than a one-way door into a card you then have to back out of.
 */
export function DossierCast({ card }: { card: OpenCard | undefined }) {
  const controls = useViewStateControls();
  const open = card?.kind === 'person' ? card.card.id : undefined;
  return (
    <CastStrip
      members={CAST_MEMBERS}
      sides={seed.pack.sides}
      selected={open}
      onSelect={(id) => controls?.setCard(open === id ? undefined : id)}
    />
  );
}
