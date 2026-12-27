import { createContext, useContext } from 'react';
import type { Camera } from '../../packs/schema/index.js';

export interface OpeningValue {
  showing: boolean;
  /** Where the map settles while the premise is read. */
  camera: Camera | undefined;
}

export const OpeningCtx = createContext<OpeningValue>({ showing: false, camera: undefined });
export function useOpening(): OpeningValue {
  return useContext(OpeningCtx);
}
