import { useMemo } from 'react';
import { linksTouching } from '../../engine/causal.js';
import { useViewStateControls } from '../../engine/ClockContext.js';
import type { NarrativeBeat } from '../../packs/schema/index.js';
import { seed } from '../../packs/seed.js';
import type { CardChipLike } from '../../ui/Dossier.js';
import { useLabeller } from '../view/useLabeller.js';
import { useFocus } from '../view/view.js';

/**
 * The chips under a beat: everything the beat links to, in the order the
 * families are listed, and then the causal links that touch what it names.
 *
 * A chip either opens a card or enters a focus level — the two doors ADR 0006
 * gives the dossier — and the battle you are already standing in is dropped,
 * because a chip back to here is not a door.
 */
export function useRelatedChips(beat: NarrativeBeat | undefined): CardChipLike[] {
  const focus = useFocus();
  const controls = useViewStateControls();
  const labeller = useLabeller();
  const focusId = focus?.id;
  return useMemo<CardChipLike[]>(() => {
    const links = beat?.links;
    if (!links) return [];
    const out: CardChipLike[] = [];
    for (const [kind, ids] of [
      ['person', links.people],
      ['formation', links.formations],
      ['tech', links.tech],
      ['science', links.science],
      ['document', links.documents],
      ['casualties', links.casualties],
    ] as const) {
      for (const id of ids ?? []) {
        const label = labeller.label(id);
        if (label) out.push({ id, label, kind, onClick: () => controls?.setCard(id) });
      }
    }
    for (const id of links.battles ?? []) {
      const label = labeller.label(id);
      if (label && id !== focusId)
        out.push({ id, label, kind: 'battle', onClick: () => controls?.setFocus(id) });
    }
    for (const l of linksTouching(seed.links, [
      ...(links.events ?? []),
      ...(links.battles ?? []),
    ])) {
      const from = labeller.label(l.from) ?? l.from;
      const to = labeller.label(l.to) ?? l.to;
      out.push({
        id: l.id,
        label: `${from} → ${to}`,
        kind: 'causal',
        onClick: () => controls?.setCard(l.id),
      });
    }
    return out;
  }, [beat, labeller, controls, focusId]);
}
