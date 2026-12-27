/**
 * Persisted Light / Dark theme switch in the header utility cluster.
 *
 * Writes `data-theme` on `<html>` via `chooseTheme()`, which repaints CSS
 * tokens immediately and wakes `useMapTheme()` so MapLibre and deck.gl redraw
 * in the new palette without a reload.
 */
import { chooseTheme, useTheme, type Theme } from '../engine/theme.js';
import './theme-toggle.css';

export interface ThemeToggleProps {
  /** Override the active theme (gallery specimens, tests). */
  theme?: Theme;
  /** Override the click handler (gallery specimens, tests). */
  onToggle?: () => void;
}

export function ThemeToggle({ theme, onToggle }: ThemeToggleProps) {
  const live = useTheme();
  const active = theme ?? live;
  const dark = active === 'dark';
  const toggle = () => {
    if (onToggle) onToggle();
    else chooseTheme(dark ? 'light' : 'dark');
  };
  return (
    <button
      type="button"
      className="theme-toggle"
      aria-label="Dark theme"
      aria-pressed={dark}
      onClick={toggle}
      title={dark ? 'Switch to light theme' : 'Switch to dark theme'}
    >
      <span aria-hidden="true" className="theme-toggle__glyph">
        {dark ? '☾' : '☀'}
      </span>
      <span aria-hidden="true" className="theme-toggle__label">
        {dark ? 'Dark' : 'Light'}
      </span>
    </button>
  );
}
