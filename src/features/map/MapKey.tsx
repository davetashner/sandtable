import { useCallback } from 'react';
import { useViewStateControls } from '../../engine/ClockContext.js';
import { sideFormation } from '../../engine/formations.js';
import { packIndex, seed } from '../../packs/seed.js';
import { SideKey } from '../../ui/SideKey.js';

const FORMATIONS = [...packIndex.formations.values()];

/**
 * Which side is which, and what a dashed ring means — on the map, because it
 * is a key to the map's colours (sand-neh.26, amending ADR 0006).
 */
export function MapKey() {
  const controls = useViewStateControls();
  // The key names sides; a formation card is one army's. Where a side put a
  // single army in the field the entry opens it — the BEF, the Belgian Field
  // Army — and where it put nine there is no card called "France", so the
  // entry stays a swatch and a name (sand-y0u.29).
  const openSide = useCallback(
    (sideId: string) => {
      const f = sideFormation(FORMATIONS, sideId);
      return f ? { label: f.name, onClick: () => controls?.setCard(f.id) } : undefined;
    },
    [controls],
  );
  return <SideKey sides={seed.pack.sides} openSide={openSide} />;
}
