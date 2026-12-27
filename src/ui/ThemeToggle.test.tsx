import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { useMapTheme } from '../engine/map/useMapTheme.js';
import { THEME_STORAGE_KEY } from '../engine/theme.js';
import { ThemeToggle } from './ThemeToggle.js';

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
}

function MapThemeEcho() {
  const theme = useMapTheme();
  return <span data-testid="map-theme">{theme}</span>;
}

describe('<ThemeToggle>', () => {
  beforeEach(() => {
    document.documentElement.removeAttribute('data-theme');
    stubStorage();
  });

  afterEach(() => {
    document.documentElement.removeAttribute('data-theme');
  });

  it('toggles data-theme on html, persists the choice, and notifies useMapTheme immediately', () => {
    render(
      <>
        <ThemeToggle />
        <MapThemeEcho />
      </>,
    );
    const btn = screen.getByRole('button', { name: 'Dark theme' });
    expect(btn).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('map-theme')).toHaveTextContent('light');

    fireEvent.click(btn);
    expect(btn).toHaveAttribute('aria-pressed', 'true');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(screen.getByTestId('map-theme')).toHaveTextContent('dark');

    fireEvent.click(btn);
    expect(btn).toHaveAttribute('aria-pressed', 'false');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(screen.getByTestId('map-theme')).toHaveTextContent('light');
  });
});
