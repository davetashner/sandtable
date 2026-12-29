/**
 * The card views, fetched once the campaign is on screen (sand-vys.6).
 *
 * `DossierCard` imports a view for every family of card the pack holds, and
 * none of them is on the page until a reader opens one. They are asked for when
 * the browser is idle, or at once when the URL already names a card.
 *
 * Not `React.lazy`: that suspends for a moment even when the module has already
 * arrived, and the ways back through a card's trail and a tour's scroll both
 * look for the card in the render that opened it. A chunk that never arrives
 * has to leave the reader a way back, too, rather than take the page down.
 */
import { useEffect, useSyncExternalStore } from 'react';
import type { DossierCard } from './DossierCard.js';

export type CardViews =
  { status: 'loading' } | { status: 'failed' } | { status: 'ready'; Card: typeof DossierCard };

const LOADING: CardViews = { status: 'loading' };
let state: CardViews = LOADING;
let pending: Promise<void> | undefined;
const listeners = new Set<() => void>();

function set(next: CardViews) {
  state = next;
  for (const listener of listeners) listener();
}

/**
 * `try` around the awaited import, not `import().then(ok, failed)`: Vite moves a
 * chained `.then` inside its preload wrapper, where a stylesheet that fails to
 * load rejects before either handler is attached. Vite 8.4+ tracks failed CSS
 * preload `<link>` elements itself and replaces them on the next `import()`.
 */
async function fetchViews(): Promise<void> {
  try {
    const { DossierCard: Card } = await import('./DossierCard.js');
    set({ status: 'ready', Card });
  } catch {
    pending = undefined;
    set({ status: 'failed' });
  }
}

/** Fetches the views once; after a failure, asking again tries again. */
export function loadCardViews(): Promise<void> {
  if (pending) return pending;
  if (state.status === 'failed') set(LOADING);
  pending = fetchViews();
  return pending;
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** The card views as they stand. `wanted` is whether a card is open now. */
export function useCardViews(wanted: boolean): CardViews {
  useEffect(() => {
    if (wanted) {
      void loadCardViews();
      return;
    }
    // Safari has no `requestIdleCallback`.
    if (typeof window.requestIdleCallback !== 'function') {
      const timer = window.setTimeout(() => void loadCardViews(), 1500);
      return () => window.clearTimeout(timer);
    }
    const idle = window.requestIdleCallback(() => void loadCardViews());
    return () => window.cancelIdleCallback(idle);
  }, [wanted]);
  return useSyncExternalStore(subscribe, () => state);
}
