/**
 * Document theme — light or dark — shared by the chrome and the map.
 *
 * Without a saved choice the document carries no `data-theme` attribute, so
 * `@media (prefers-color-scheme: dark)` (and Playwright's `emulateMedia`) drives
 * the page naturally. Pressing the toggle stamps `data-theme` on `<html>` and
 * remembers the choice in `localStorage`; `useMapTheme()` subscribes here so
 * MapLibre and deck.gl repaint in the same turn as CSS.
 */
import { useSyncExternalStore } from 'react';
import type { ThemeName } from '../styles/tokens.js';

export type Theme = ThemeName;

export const THEME_STORAGE_KEY = 'sandtable:theme';

const listeners = new Set<() => void>();

function notify() {
  for (const fn of listeners) fn();
}

/** Resolve the active theme from `data-theme`, falling back to the OS setting. */
export function detectTheme(
  doc: Document | undefined = typeof document !== 'undefined' ? document : undefined,
): Theme {
  const forced = doc?.documentElement.getAttribute('data-theme');
  if (forced === 'dark' || forced === 'light') return forced;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches)
    return 'dark';
  return 'light';
}

/** Read a previously persisted choice, or `undefined` if none is stored. */
export function readStoredTheme(): Theme | undefined {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    return raw === 'dark' || raw === 'light' ? raw : undefined;
  } catch {
    return undefined;
  }
}

/** Apply any stored choice to `<html>` on startup; leaves OS preference alone when unset. */
export function initTheme(
  doc: Document | undefined = typeof document !== 'undefined' ? document : undefined,
): void {
  const stored = readStoredTheme();
  if (stored && doc) doc.documentElement.setAttribute('data-theme', stored);
}

/** Explicitly pick a theme, stamp `data-theme` on `<html>`, and persist it. */
export function chooseTheme(
  theme: Theme,
  doc: Document | undefined = typeof document !== 'undefined' ? document : undefined,
): void {
  doc?.documentElement.setAttribute('data-theme', theme);
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    /* storage unavailable — the choice still holds for this session */
  }
  notify();
}

/** Subscribe to OS scheme changes, `data-theme` mutations, and `chooseTheme()`. */
export function subscribeTheme(onChange: () => void): () => void {
  listeners.add(onChange);
  const mq =
    typeof window !== 'undefined' ? window.matchMedia?.('(prefers-color-scheme: dark)') : undefined;
  mq?.addEventListener?.('change', onChange);
  const stamp =
    typeof MutationObserver !== 'undefined' && typeof document !== 'undefined'
      ? new MutationObserver(onChange)
      : undefined;
  stamp?.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
  const onStorage = (e: StorageEvent) => {
    if (e.key !== THEME_STORAGE_KEY) return;
    if (e.newValue === 'dark' || e.newValue === 'light') {
      document.documentElement.setAttribute('data-theme', e.newValue);
    } else if (e.newValue === null) {
      document.documentElement.removeAttribute('data-theme');
    }
    onChange();
  };
  if (typeof window !== 'undefined') window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(onChange);
    mq?.removeEventListener?.('change', onChange);
    stamp?.disconnect();
    if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
  };
}

/** Live active theme (`'light'` or `'dark'`). */
export function useTheme(): Theme {
  return useSyncExternalStore(
    subscribeTheme,
    () => detectTheme(),
    () => 'light',
  );
}
