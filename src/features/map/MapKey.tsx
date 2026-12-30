import { useCallback } from 'react';
import { useViewStateControls } from '../../engine/ClockContext.js';
import { sideCard } from '../../engine/formations.js';
import { packIndex, seed } from '../../packs/seed.js';
import { SideKey } from '../../ui/SideKey.js';

const FORMATIONS = [...packIndex.formations.values()];

/**
 * Which side is which, and what a dashed ring means — on the map, because it
 * is a key to the map's colours (sand-neh.26, amending ADR 0006).
 */
export function MapKey() {
  const controls = useViewStateControls();
  // Where a side declares a uniforms-and-kit card (`side.kit`), the legend
  // opens it (sand-y0u.5); otherwise, where a side put a single army in the
  // field the entry opens that formation (sand-y0u.29), and multi-army sides
  // without a kit card stay a swatch and a name.
  const openSide = useCallback(
    (sideId: string) => {
      const target = sideCard(packIndex.sides.get(sideId), FORMATIONS, (id) =>
        packIndex.labels.get(id),
      );
      return target
        ? { label: target.label, onClick: () => controls?.setCard(target.id) }
        : undefined;
    },
    [controls],
  );
  return <SideKey sides={seed.pack.sides} openSide={openSide} />;
}
