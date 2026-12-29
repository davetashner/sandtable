import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useImperativeHandle, type ReactNode, type Ref } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClockProvider } from '../engine/ClockContext.js';
import type { PackLayer } from '../engine/layers/pack-layers.js';
import type { Branch } from '../packs/schema/index.js';

let drawn: readonly PackLayer[] = [];

/** As much of a map as the dividers hold on to. */
function fakeMap() {
  const listeners = new Map<string, Set<(e: unknown) => void>>();
  const container = document.createElement('div');
  const canvas = document.createElement('canvas');
  canvas.tabIndex = 0;
  container.append(canvas);
  return {
    container,
    canvas,
    listening: () => [...listeners.values()].reduce((n, s) => n + s.size, 0),
    fire(type: string, x: number, y: number, extra: object = {}) {
      const e = {
        point: { x, y },
        lngLat: { lng: x / 10, lat: y / 10 },
        originalEvent: { button: 0, buttons: 1, cancelable: true, preventDefault: vi.fn() },
        preventDefault: vi.fn(),
        ...extra,
      };
      act(() => listeners.get(type)?.forEach((fn) => fn(e)));
      return e;
    },
    map: {
      on: (t: string, fn: (e: unknown) => void) =>
        listeners.set(t, (listeners.get(t) ?? new Set()).add(fn)),
      off: (t: string, fn: (e: unknown) => void) => listeners.get(t)?.delete(fn),
      getContainer: () => container,
      getCanvas: () => canvas,
      getCenter: () => ({ lng: 5, lat: 50 }),
    },
  };
}
let fake = fakeMap();

vi.mock('../engine/map/MapView.js', () => ({
  MapView: ({
    layers,
    ref,
    children,
  }: {
    layers: readonly PackLayer[];
    ref?: Ref<unknown>;
    children?: ReactNode;
  }) => {
    drawn = layers;
    useImperativeHandle(ref, () => ({
      flyTo: vi.fn(),
      fitRegion: vi.fn(),
      getMap: () => fake.map,
    }));
    return <>{children}</>;
  },
}));

const { MapSurface } = await import('./MapSurface.js');
type Props = Partial<Parameters<typeof MapSurface>[0]>;

const historical: Branch = { id: 'h', title: 'H', kind: 'historical', summary: '' };
const whatIf: Branch = {
  id: 'w',
  title: 'W',
  kind: 'counterfactual',
  divergesAt: '1914-08-05T00:00:00Z',
  summary: '',
};
const sides = [{ id: 'de', name: 'Germany' }];
const MOVEMENT = {
  sides,
  formations: [{ id: 'a', name: '1. Armee', kind: 'army', side: 'de' }],
  routes: [
    {
      id: 'r',
      formation: 'a',
      confidence: 'high',
      waypoints: [
        [6, 50, '1914-08-01T00:00:00Z'],
        [4, 50, '1914-08-11T00:00:00Z'],
      ],
    },
    {
      id: 'rw',
      formation: 'a',
      branch: 'w',
      confidence: 'low',
      waypoints: [
        [6, 51, '1914-08-06T00:00:00Z'],
        [6, 52, '1914-08-11T00:00:00Z'],
      ],
    },
  ],
} as never;
const surface = (props: Props = {}, url = false) => (
  <ClockProvider
    range={{ start: Date.UTC(1914, 7, 1), end: Date.UTC(1914, 7, 11) }}
    initialNow={Date.UTC(1914, 7, 11)}
    syncUrl={url}
  >
    <MapSurface
      camera={{ center: [5, 50], zoom: 5 }}
      borderYear={1914}
      branch={whatIf}
      movement={MOVEMENT}
      region={[0, 45, 10, 55]}
      {...props}
    />
  </ClockProvider>
);
const ids = (prefix: string) => drawn.filter((l) => l.id.startsWith(prefix)).map((l) => l.id);
const features = (id: string) => drawn.find((l) => l.id === id)?.features ?? [];
const button = (name: string) => screen.getByRole('button', { name });

beforeEach(() => {
  fake = fakeMap();
  document.body.append(fake.container);
});
afterEach(() => {
  fake.container.remove();
  window.history.replaceState(null, '', '/');
});

describe('Compare with history', () => {
  it('is offered in a counterfactual branch and in no other', () => {
    const { rerender } = render(surface());
    fireEvent.click(button('Compare with history'));
    expect(ids('history-')).not.toEqual([]);
    rerender(surface({ branch: historical }));
    expect(screen.queryByRole('button', { name: 'Compare with history' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Compared with history' })).toBeNull();
    expect(ids('history-')).toEqual([]);
  });

  it('puts the ghost under the army, says how far apart they are, and goes again', () => {
    render(surface());
    const toggle = button('Compare with history');
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(features('history-tokens')[0]!.geometry.coordinates).toEqual([4, 50]);
    expect(features('movement-tokens')[0]!.geometry.coordinates).toEqual([6, 52]);
    const order = drawn.map((l) => l.id);
    expect(order.indexOf('history-tokens')).toBeLessThan(order.indexOf('movement-ghost'));
    expect(screen.getByRole('group', { name: 'Compared with history' })).toHaveTextContent(
      /Furthest apart: .*1\. Armee, 263 km/,
    );
    fireEvent.click(toggle);
    expect(ids('history-')).toEqual([]);
  });

  it('is part of the link', () => {
    window.history.replaceState(null, '', '/?layers=history');
    render(surface({}, true));
    expect(button('Compare with history')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button('Compare with history'));
    expect(window.location.search).not.toContain('layers=');
  });
});

describe('the dividers', () => {
  const card = () => screen.queryByRole('group', { name: 'Dividers' });
  const press = (x: number, y: number) => {
    fake.fire('mousedown', x, y);
    fake.fire('mouseup', x, y);
  };

  it('measures between two presses, and a third starts again', () => {
    render(surface());
    fireEvent.click(button('Dividers'));
    press(20, 500);
    expect(card()).toHaveTextContent('second point');
    press(20, 510);
    expect(card()).toHaveTextContent('111 km');
    expect(card()).toHaveTextContent('69 mi · 60 nmi');
    expect(card()).toHaveTextContent(/Infantry march at 25 km a day 4½ days/);
    expect(features('measure-arc')).toHaveLength(1);
    press(0, 0);
    expect(features('measure-pins')).toHaveLength(1);
    expect(features('measure-arc')).toHaveLength(0);
  });

  it('measures along a drag, which does not pan the map', () => {
    render(surface({ borderYear: 1941 }));
    fireEvent.click(button('Dividers'));
    expect(fake.fire('mousedown', 0, 0).preventDefault).toHaveBeenCalled();
    fake.fire('mousemove', 0, 20);
    fake.fire('mouseup', 0, 20);
    expect(card()).toHaveTextContent('222 km');
    expect(card()).toHaveTextContent(/Carrier task force at 24 knots 5 h/);
    // Released off the map: the next move is not part of a drag.
    fake.fire('mousedown', 0, 0);
    fake.fire('mousemove', 0, 50, { originalEvent: { buttons: 0 } });
    expect(card()).toHaveTextContent('222 km');
  });

  it('leaves a pinch and the other mouse buttons to the map', () => {
    render(surface());
    fireEvent.click(button('Dividers'));
    const pinch = fake.fire('touchstart', 0, 0, { points: [{}, {}] });
    const right = fake.fire('mousedown', 0, 0, { originalEvent: { button: 2 } });
    fake.fire('mouseup', 0, 0);
    expect(pinch.preventDefault).not.toHaveBeenCalled();
    expect(right.preventDefault).not.toHaveBeenCalled();
    expect(features('measure-pins')).toHaveLength(0);
    // One tap is one point: the mouse press a browser makes up after it is stopped.
    fake.fire('touchstart', 0, 0, { points: [{}] });
    const tap = fake.fire('touchend', 0, 0, { points: [{}] });
    expect(tap.originalEvent.preventDefault).toHaveBeenCalled();
    expect(features('measure-pins')).toHaveLength(1);
  });

  it('opens no card while it is out, and gives the map back whole', () => {
    const open = vi.fn();
    const { unmount } = render(surface({ onSelectFormation: open }));
    const token = () => drawn.find((l) => l.id === 'movement-tokens')!;
    expect(token().onSelect).toBeDefined();
    fireEvent.click(button('Dividers'));
    expect(token().onSelect).toBeUndefined();
    expect(fake.container.className).toContain('measuring');
    press(0, 0);
    fireEvent.click(button('Dividers'));
    expect(token().onSelect).toBeDefined();
    expect(fake.listening()).toBe(0);
    expect(fake.container.className).toBe('');
    expect(ids('measure-')).toEqual([]);
    fireEvent.click(button('Dividers'));
    expect(fake.listening()).toBeGreaterThan(0);
    unmount();
    expect(fake.listening()).toBe(0);
  });

  it('runs from the keyboard: M, Enter at the centre, Escape', () => {
    render(surface());
    const beyond = vi.fn();
    window.addEventListener('keydown', beyond);
    fireEvent.keyDown(document.body, { key: 'm' });
    expect(button('Dividers')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.keyDown(fake.canvas, { key: 'Enter' });
    expect(features('measure-pins')[0]!.geometry.coordinates).toEqual([5, 50]);
    beyond.mockClear();
    fireEvent.keyDown(fake.canvas, { key: 'Escape' });
    expect(card()).toBeNull();
    // A tour would have ended on the same press.
    expect(beyond).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(beyond).toHaveBeenCalled();
    window.removeEventListener('keydown', beyond);
  });

  it('does not take M from a text field, a shortcut or a dialog', () => {
    render(
      <>
        <input aria-label="field" />
        {surface()}
      </>,
    );
    fireEvent.keyDown(screen.getByLabelText('field'), { key: 'm' });
    fireEvent.keyDown(document.body, { key: 'm', metaKey: true });
    const modal = document.createElement('div');
    modal.setAttribute('aria-modal', 'true');
    document.body.append(modal);
    fireEvent.keyDown(document.body, { key: 'm' });
    modal.remove();
    expect(card()).toBeNull();
  });

  it('hands the keyboard back to its switch when the card closes under it', () => {
    render(surface());
    fireEvent.click(button('Dividers'));
    const close = within(card()!).getByRole('button', { name: 'Put the dividers away' });
    close.focus();
    fireEvent.click(close);
    expect(card()).toBeNull();
    expect(button('Dividers')).toHaveFocus();
  });
});
