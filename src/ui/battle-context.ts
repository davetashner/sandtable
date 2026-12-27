import { createContext } from 'react';

/**
 * Whether an id names one of the loaded pack's battles. An id's spelling does
 * not say so (`1941-pearl-harbor:oahu`), and `Prose` does not read the pack,
 * so the app supplies the answer.
 */
export const IsBattleContext = createContext<(id: string) => boolean>(() => false);
