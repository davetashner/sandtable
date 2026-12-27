import { useCallback, useMemo, type ReactNode } from 'react';
import { useViewState, useViewStateControls } from '../../engine/ClockContext.js';
import { layerOn } from '../../engine/url-state.js';
import { COMMANDERS_DEFAULT, COMMANDERS_LAYER, CommandersCtx } from './commanders-context.js';

export function CommandersProvider({ children }: { children: ReactNode }) {
  const { layers } = useViewState();
  const controls = useViewStateControls();
  const on = layerOn(layers, COMMANDERS_LAYER, COMMANDERS_DEFAULT);
  const toggle = useCallback(
    // The default goes to `setLayer` too, or switching back to it would write
    // a redundant token instead of leaving the URL clean.
    () => controls?.setLayer(COMMANDERS_LAYER, !on, COMMANDERS_DEFAULT),
    [controls, on],
  );
  const value = useMemo(() => ({ on, toggle }), [on, toggle]);
  return <CommandersCtx.Provider value={value}>{children}</CommandersCtx.Provider>;
}
