import { useState, type ReactNode } from 'react';
import {
  HoveredEntityCtx,
  PinnedEntityCtx,
  SetHoveredEntityCtx,
  SetPinnedEntityCtx,
  type PinnedEntity,
} from './highlight-context.js';

export function HighlightProvider({ children }: { children: ReactNode }) {
  const [hovered, setHovered] = useState<string | undefined>(undefined);
  const [pinned, setPinned] = useState<PinnedEntity | undefined>(undefined);
  return (
    <SetPinnedEntityCtx.Provider value={setPinned}>
      <PinnedEntityCtx.Provider value={pinned}>
        <SetHoveredEntityCtx.Provider value={setHovered}>
          <HoveredEntityCtx.Provider value={hovered}>{children}</HoveredEntityCtx.Provider>
        </SetHoveredEntityCtx.Provider>
      </PinnedEntityCtx.Provider>
    </SetPinnedEntityCtx.Provider>
  );
}
