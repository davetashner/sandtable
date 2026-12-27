import { createContext } from 'react';

/**
 * Whether the commander portraits are on the map (sand-1l0.27). The switch is
 * in the header and the layer is in the map section, which are siblings, so
 * the state is a context rather than a prop threaded through both. It is held
 * in the URL as `-commanders` when it is switched off — **on by default**
 * (sand-neh.30), so an ordinary link says nothing about it and a reader who
 * never touches the switch still sees who was where. The portraits were off
 * for as long as it took to be sure they could be read on a busy map; they
 * can, so the default catches up with them (sand-shn.3).
 */
export const COMMANDERS_LAYER = 'commanders';

export const COMMANDERS_DEFAULT = true;

export const CommandersCtx = createContext<{ on: boolean; toggle: () => void }>({
  on: COMMANDERS_DEFAULT,
  toggle: () => {},
});
