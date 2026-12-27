import type { ReactNode } from 'react';
import { MeanwhileCtx, useMeanwhile } from './meanwhile.js';

export function MeanwhileProvider({ children }: { children: ReactNode }) {
  const value = useMeanwhile();
  return <MeanwhileCtx.Provider value={value}>{children}</MeanwhileCtx.Provider>;
}
