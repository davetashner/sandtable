import { createContext, useContext } from 'react';

/** The entity under the pointer or the keyboard in the dossier; undefined for none. */
export const HoveredEntityCtx = createContext<string | undefined>(undefined);
/**
 * Apart from the value, and stable, so that what reports a hover does not
 * re-render with it: the dossier reports, the map listens.
 */
export const SetHoveredEntityCtx = createContext<(id: string | undefined) => void>(() => {});

export const useSetHoveredEntity = () => useContext(SetHoveredEntityCtx);
