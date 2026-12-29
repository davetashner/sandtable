/**
 * The dividers in the reader's hand (sand-4ft.6): the pointer and the keyboard
 * that set the two points `measure.ts` measures between.
 *
 * A press sets a point; a press held and moved draws from one to the other. The
 * map would pan on the same gesture, so while the dividers are out a one-finger
 * drag is theirs, and the wheel, the pinch, the buttons and the arrow keys still
 * move the map. Enter, with the map focused, sets a point at its centre.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { MapMouseEvent, MapTouchEvent } from 'maplibre-gl';
import type { LngLat } from '../engine/layers/measure.js';
import type { MapHandle } from '../engine/map/MapView.js';
import { takesText } from '../engine/shortcuts.js';

/** Takes the dividers out and puts them away. */
export const DIVIDERS_KEY = 'm';
/** On the map's container while they are out: the cursor, in `map-tools.css`. */
const MEASURING = 'mapview__canvas--measuring';
/** How far a press moves, in pixels, before it is a drag and not a click. */
const DRAG_PX = 8;

export interface Dividers {
  on: boolean;
  /** None, one or both ends. */
  points: readonly LngLat[];
  toggle: () => void;
  /** The switch, which takes the keyboard back if the card had it. */
  switchRef: RefObject<HTMLButtonElement | null>;
  cardRef: RefObject<HTMLDivElement | null>;
}

const NONE: readonly LngLat[] = [];

export function useDividers(handle: RefObject<MapHandle | null>): Dividers {
  const [on, setOn] = useState(false);
  const [points, setPoints] = useState(NONE);
  const switchRef = useRef<HTMLButtonElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);

  const toggle = useCallback(() => {
    // The card is about to go, and the keyboard with it.
    if (cardRef.current?.contains(document.activeElement)) switchRef.current?.focus();
    setPoints(NONE);
    setOn((was) => !was);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== DIVIDERS_KEY || e.repeat || e.defaultPrevented) return;
      if (e.altKey || e.ctrlKey || e.metaKey || takesText(e.target)) return;
      // Behind the premise or a full-size picture there is no map to measure.
      if (modalOpen()) return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggle]);

  useEffect(() => {
    if (!on) return;
    const map = handle.current?.getMap();
    const set = ({ lng, lat }: { lng: number; lat: number }) =>
      setPoints((was) => (was.length === 1 ? [was[0]!, [lng, lat]] : [[lng, lat]]));

    // Captured, so that one Escape puts one thing away: a tour listens for it
    // on the window too, and would end.
    const onKey = (e: KeyboardEvent) => {
      if (modalOpen()) return;
      if (e.key === 'Escape') toggle();
      else if (e.key === 'Enter' && map && e.target === map.getCanvas()) set(map.getCenter());
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    const stopKeys = () => window.removeEventListener('keydown', onKey, true);
    if (!map) return stopKeys;

    let press: MapMouseEvent | MapTouchEvent | undefined;
    let dragging = false;
    const down = (e: MapMouseEvent | MapTouchEvent) => {
      press = undefined;
      // Two fingers are a pinch, and any other button is not ours.
      if ('points' in e ? e.points.length > 1 : e.originalEvent.button !== 0) return;
      e.preventDefault();
      press = e;
      dragging = false;
    };
    const move = (e: MapMouseEvent | MapTouchEvent) => {
      if (!press) return;
      // Let go somewhere off the map, which never heard about it.
      if (!('points' in e) && !(e.originalEvent.buttons & 1)) {
        press = undefined;
        return;
      }
      const moved = Math.hypot(e.point.x - press.point.x, e.point.y - press.point.y);
      dragging ||= moved >= DRAG_PX;
      if (dragging)
        setPoints([
          [press.lngLat.lng, press.lngLat.lat],
          [e.lngLat.lng, e.lngLat.lat],
        ]);
    };
    const up = (e: MapMouseEvent | MapTouchEvent) => {
      if (!press) return;
      // A tap is followed by a mouse press the browser makes up.
      if ('points' in e && e.originalEvent.cancelable) e.originalEvent.preventDefault();
      if (!dragging) set(press.lngLat);
      press = undefined;
    };
    const cancel = () => {
      press = undefined;
    };
    const keepZoom = (e: MapMouseEvent) => e.preventDefault();

    const container = map.getContainer();
    container.classList.add(MEASURING);
    map.on('mousedown', down);
    map.on('touchstart', down);
    map.on('mousemove', move);
    map.on('touchmove', move);
    map.on('mouseup', up);
    map.on('touchend', up);
    map.on('touchcancel', cancel);
    map.on('dblclick', keepZoom);
    return () => {
      stopKeys();
      container.classList.remove(MEASURING);
      map.off('mousedown', down);
      map.off('touchstart', down);
      map.off('mousemove', move);
      map.off('touchmove', move);
      map.off('mouseup', up);
      map.off('touchend', up);
      map.off('touchcancel', cancel);
      map.off('dblclick', keepZoom);
    };
  }, [on, handle, toggle]);

  return { on, points, toggle, switchRef, cardRef };
}

const modalOpen = () => document.querySelector('dialog[open], [aria-modal="true"]') !== null;
