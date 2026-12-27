import { createContext } from 'react';

/** The card the open one was reached from. */
export interface PreviousCard {
  label: string;
  onBack: () => void;
}

/**
 * Supplied by the dossier when there is a card to go back to (sand-vys.4). A
 * context rather than a prop: fourteen card families pass `onBack` through to
 * the frame, and none of them has anything to say about this.
 */
export const PreviousCardContext = createContext<PreviousCard | undefined>(undefined);
