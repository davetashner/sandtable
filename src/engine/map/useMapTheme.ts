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
import { detectTheme, subscribeTheme } from '../theme.js';
import type { MapTheme } from './style.js';

let painted: MapTheme | undefined;

function currentTheme(): MapTheme {
  const theme = detectTheme();
  if (theme !== painted) {
    painted = theme;
    resetTokenColors();
  }
  return theme;
}

export function useMapTheme(): MapTheme {
  return useSyncExternalStore(subscribeTheme, currentTheme, () => 'light');
}
