/**
 * Dismiss a floating popover on Escape, an outside pointer press or click,
 * focus leaving the popover, or another floating popover opening.
 *
 * Shared by the chapter index, timeline marker clusters, expanded instruments
 * drawer, score readout and map roster so every overlay obeys one closing
 * contract: focus never moves behind an open floating panel, and two floating
 * popovers never overlap.
 */
import { useEffect, useRef, type RefObject } from 'react';

export type DismissBoundary =
  RefObject<HTMLElement | null> | readonly RefObject<HTMLElement | null>[];

/** Close callbacks of currently open popovers, for mutual exclusion. */
const openPopovers = new Set<() => void>();

function containsNode(boundary: DismissBoundary, target: EventTarget | null): boolean {
  if (!(target instanceof Node)) return false;
  const refs = Array.isArray(boundary) ? boundary : [boundary];
  return refs.some((ref) => ref.current?.contains(target) ?? false);
}

export function useDismiss(
  open: boolean,
  close: (returnFocus?: boolean) => void,
  boundary: DismissBoundary,
): void {
  const closeRef = useRef(close);
  closeRef.current = close;
  const boundaryRef = useRef(boundary);
  boundaryRef.current = boundary;
  const wasOpen = useRef(open);

  useEffect(() => {
    const justOpened = open && !wasOpen.current;
    wasOpen.current = open;
    if (!open) return;

    const dismiss = () => closeRef.current(false);

    // Only enforce mutual exclusion when transitioning closed -> open so
    // specimen pages mounting multiple `defaultOpen` popovers stay open.
    if (justOpened) {
      for (const other of [...openPopovers]) {
        if (other !== dismiss) other();
      }
    }
    openPopovers.add(dismiss);

    const onPointerDown = (e: PointerEvent) => {
      if (containsNode(boundaryRef.current, e.target)) return;
      closeRef.current(false);
    };
    const onClick = (e: MouseEvent) => {
      // Capture phase runs before any target handler so activating an outside
      // control (including jsdom clicks without pointerdown) closes this
      // popover before the next control runs.
      if (!(e.target instanceof Node) || !e.target.isConnected) return;
      if (containsNode(boundaryRef.current, e.target)) return;
      closeRef.current(false);
    };
    const onFocusIn = (e: FocusEvent) => {
      if (containsNode(boundaryRef.current, e.target)) return;
      closeRef.current(false);
    };
    const onFocusOut = (e: FocusEvent) => {
      if (!(e.relatedTarget instanceof Node)) return;
      if (containsNode(boundaryRef.current, e.relatedTarget)) return;
      closeRef.current(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      closeRef.current(true);
    };

    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('click', onClick, true);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      openPopovers.delete(dismiss);
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);
}
