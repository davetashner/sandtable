import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import {
  chooseTheme,
  detectTheme,
  initTheme,
  readStoredTheme,
  THEME_STORAGE_KEY,
  useTheme,
} from './theme.js';

function stubStorage() {
  const map = new Map<string, string>();
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, String(v)),
      removeItem: (k: string) => void map.delete(k),
      clear: () => map.clear(),
      key: () => null,
      length: 0,
    },
  });
  return map;
}

describe('theme engine', () => {
  beforeEach(() => {
    document.documentElement.removeAttribute('data-theme');
    stubStorage();
  });

  afterEach(() => {
    document.documentElement.removeAttribute('data-theme');
    vi.restoreAllMocks();
  });

  it('detects the theme from data-theme, else falls back to the OS setting', () => {
    document.documentElement.setAttribute('data-theme', 'dark');
    expect(detectTheme()).toBe('dark');
    document.documentElement.setAttribute('data-theme', 'light');
    expect(detectTheme()).toBe('light');
    document.documentElement.removeAttribute('data-theme');
    expect(['light', 'dark']).toContain(detectTheme());
  });

  it('persists chooseTheme to data-theme and localStorage and updates useTheme live', () => {
    const { result } = renderHook(() => useTheme());
    expect(result.current).toBe('light');

    act(() => chooseTheme('dark'));
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(readStoredTheme()).toBe('dark');
    expect(result.current).toBe('dark');

    act(() => chooseTheme('light'));
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(readStoredTheme()).toBe('light');
    expect(result.current).toBe('light');
  });

  it('initTheme stamps data-theme only when a choice was stored', () => {
    initTheme();
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);

    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    initTheme();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });
});
