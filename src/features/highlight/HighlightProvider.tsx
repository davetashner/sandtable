import { useState, type ReactNode } from 'react';
import { HoveredEntityCtx, SetHoveredEntityCtx } from './highlight-context.js';

export function HighlightProvider({ children }: { children: ReactNode }) {
  const [hovered, setHovered] = useState<string | undefined>(undefined);
  return (
    <SetHoveredEntityCtx.Provider value={setHovered}>
      <HoveredEntityCtx.Provider value={hovered}>{children}</HoveredEntityCtx.Provider>
    </SetHoveredEntityCtx.Provider>
  );
}
