import { createContext, useContext } from 'react';

/**
 * A place or event the reader clicked in prose to ring on the map, scoped to
 * the card and focus that were active when they clicked it. Opening or closing
 * a card, or switching focus, drops it immediately without waiting for an effect.
 */
export interface PinnedEntity {
  id: string;
  card: string | undefined;
  focus: string | undefined;
}

/** The entity under the pointer or the keyboard in the dossier; undefined for none. */
export const HoveredEntityCtx = createContext<string | undefined>(undefined);
/**
 * Apart from the value, and stable, so that what reports a hover does not
 * re-render with it: the dossier reports, the map listens.
 */
export const SetHoveredEntityCtx = createContext<(id: string | undefined) => void>(() => {});

/** A place or event clicked in prose; stays ringed until the view moves on. */
export const PinnedEntityCtx = createContext<PinnedEntity | undefined>(undefined);
export const SetPinnedEntityCtx = createContext<(pin: PinnedEntity | undefined) => void>(() => {});

export const useSetHoveredEntity = () => useContext(SetHoveredEntityCtx);
export const useSetPinnedEntity = () => useContext(SetPinnedEntityCtx);
