/**
 * The theme the map is drawn in, followed live.
 *
 * CSS repaints itself when the theme changes; deck.gl does not, because its
 * layers were handed RGBA arrays read out of the tokens (`layers/colors.ts`)
 * and those are cached. So the cache is dropped here, at the moment the new
 * theme is first seen and before any caller re-renders with it: a layer memo
 * that lists the returned theme as a dependency rebuilds in the new colours.
 */
import { useSyncExternalStore } from 'react';
import { resetTokenColors } from '../layers/colors.js';
import { detectTheme, type MapTheme } from './style.js';

let painted: MapTheme | undefined;

function currentTheme(): MapTheme {
  const theme = detectTheme();
  if (theme !== painted) {
    painted = theme;
    resetTokenColors();
  }
  return theme;
}

/** The OS setting, and the `data-theme` stamp that overrides it. */
function subscribe(onChange: () => void): () => void {
  const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
  // Older Safari has the query without the event; the stamp still works there.
  mq?.addEventListener?.('change', onChange);
  const stamp = new MutationObserver(onChange);
  stamp.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => {
    mq?.removeEventListener?.('change', onChange);
    stamp.disconnect();
  };
}

export function useMapTheme(): MapTheme {
  return useSyncExternalStore(subscribe, currentTheme, () => 'light');
}
