import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useMediaQuery, useReducedMotion } from '../engine/useMediaQuery.js';
import { REDUCED_MOTION_QUERY } from '../styles/motion.js';
import { BottomSheet, nextDetent } from './BottomSheet.js';

describe('nextDetent', () => {
  it('moves through peek → half → full and clamps', () => {
    expect(nextDetent('peek', 1)).toBe('half');
    expect(nextDetent('half', 1)).toBe('full');
    expect(nextDetent('full', 1)).toBe('full');
    expect(nextDetent('peek', -1)).toBe('peek');
  });
});

describe('<BottomSheet>', () => {
  it('cycles detents on tap, moves one detent on swipe, and with arrow keys', () => {
    const onDetent = vi.fn();
    render(
      <BottomSheet onDetent={onDetent}>
        <p>Body</p>
      </BottomSheet>,
    );
    const sheet = screen.getByRole('region', { name: 'Dossier sheet' });
    const handle = screen.getByRole('button', { name: /Dossier: peek/ });
    expect(sheet).toHaveAttribute('data-detent', 'peek');
    // jsdom lacks setPointerCapture
    (handle as HTMLElement & { setPointerCapture: () => void }).setPointerCapture = () => {};
    // tap → half
    fireEvent.pointerDown(handle, { clientY: 500, pointerId: 1 });
    fireEvent.pointerUp(handle, { clientY: 505, pointerId: 1 });
    expect(sheet).toHaveAttribute('data-detent', 'half');
    // swipe down → peek
    fireEvent.pointerDown(handle, { clientY: 300, pointerId: 1 });
    fireEvent.pointerUp(handle, { clientY: 380, pointerId: 1 });
    expect(sheet).toHaveAttribute('data-detent', 'peek');
    // swipe up twice → full
    fireEvent.pointerDown(handle, { clientY: 600, pointerId: 1 });
    fireEvent.pointerUp(handle, { clientY: 500, pointerId: 1 });
    fireEvent.pointerDown(handle, { clientY: 600, pointerId: 1 });
    fireEvent.pointerUp(handle, { clientY: 500, pointerId: 1 });
    expect(sheet).toHaveAttribute('data-detent', 'full');
    // tap at full → peek
    fireEvent.pointerDown(handle, { clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(handle, { clientY: 100, pointerId: 1 });
    expect(sheet).toHaveAttribute('data-detent', 'peek');
    fireEvent.keyDown(handle, { key: 'ArrowUp' });
    expect(sheet).toHaveAttribute('data-detent', 'half');
    expect(onDetent).toHaveBeenLastCalledWith('half');
  });
});

describe('<BottomSheet> raiseFor', () => {
  const sheet = () => document.querySelector('.sheet')!;

  it('lifts off peek when a card opens, where the body is clipped', () => {
    const onDetent = vi.fn();
    const { rerender } = render(<BottomSheet onDetent={onDetent}>body</BottomSheet>);
    expect(sheet().getAttribute('data-detent')).toBe('peek');
    expect(onDetent).not.toHaveBeenCalled();
    rerender(
      <BottomSheet raiseFor="person:french-john" onDetent={onDetent}>
        body
      </BottomSheet>,
    );
    expect(sheet().getAttribute('data-detent')).toBe('half');
    expect(onDetent).toHaveBeenCalledWith('half');
  });

  it('does not pull a sheet back down that is already higher', () => {
    const onDetent = vi.fn();
    const { rerender } = render(
      <BottomSheet initial="full" raiseFor="person:a" onDetent={onDetent}>
        body
      </BottomSheet>,
    );
    rerender(
      <BottomSheet initial="full" raiseFor="person:b" onDetent={onDetent}>
        body
      </BottomSheet>,
    );
    expect(sheet().getAttribute('data-detent')).toBe('full');
    expect(onDetent).not.toHaveBeenCalled();
  });

  it('leaves a reader alone who pulls the sheet down with the same card open', () => {
    const { rerender } = render(<BottomSheet raiseFor="person:a">body</BottomSheet>);
    expect(sheet().getAttribute('data-detent')).toBe('half');
    // The reader drags it back to peek; the same card is still open.
    fireEvent.keyDown(screen.getByRole('button', { name: /dossier/i }), { key: 'ArrowDown' });
    expect(sheet().getAttribute('data-detent')).toBe('peek');
    rerender(<BottomSheet raiseFor="person:a">body</BottomSheet>);
    expect(sheet().getAttribute('data-detent')).toBe('peek');
  });

  it('stays put when no card is open', () => {
    render(<BottomSheet>body</BottomSheet>);
    expect(sheet().getAttribute('data-detent')).toBe('peek');
  });
});

describe('<BottomSheet> peek', () => {
  it('stands taller at rest when it is asked to', () => {
    const { rerender } = render(<BottomSheet>body</BottomSheet>);
    const sheet = document.querySelector('.sheet')!;
    expect(sheet).toHaveAttribute('data-peek', 'title');
    rerender(<BottomSheet peek="tall">body</BottomSheet>);
    expect(sheet).toHaveAttribute('data-peek', 'tall');
    expect(sheet).toHaveAttribute('data-detent', 'peek');
  });
});

describe('useMediaQuery', () => {
  it('reads matchMedia and follows changes', () => {
    const listeners = new Set<() => void>();
    let matches = false;
    vi.stubGlobal('matchMedia', (q: string) => ({
      media: q,
      get matches() {
        return matches;
      },
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
    }));
    function Probe() {
      const phone = useMediaQuery('(max-width: 699.98px)');
      return <output>{phone ? 'phone' : 'desktop'}</output>;
    }
    render(<Probe />);
    expect(screen.getByRole('status')).toHaveTextContent('desktop');
    matches = true;
    act(() => {
      for (const fn of listeners) fn();
    });
    expect(screen.getByRole('status')).toHaveTextContent('phone');
    vi.unstubAllGlobals();
  });

  it('useReducedMotion subscribes to prefers-reduced-motion changes (sand-neh.4)', () => {
    const listeners = new Set<() => void>();
    let reduced = false;
    vi.stubGlobal('matchMedia', (q: string) => ({
      media: q,
      get matches() {
        return q === REDUCED_MOTION_QUERY && reduced;
      },
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
    }));
    function Probe() {
      const value = useReducedMotion();
      return <output>{value ? 'reduce' : 'normal'}</output>;
    }
    render(<Probe />);
    expect(screen.getByRole('status')).toHaveTextContent('normal');
    reduced = true;
    act(() => {
      for (const fn of listeners) fn();
    });
    expect(screen.getByRole('status')).toHaveTextContent('reduce');
    vi.unstubAllGlobals();
  });
});
