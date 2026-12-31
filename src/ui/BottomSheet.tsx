/**
 * Bottom sheet for the dossier on phones (ADR 0006): three detents — peek
 * (title only), half, full. A grab handle toggles through them; swiping the
 * handle up/down moves one detent. The sheet owns its vertical drags; the map
 * behind keeps pinch-zoom and pan.
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import './bottom-sheet.css';

export type Detent = 'peek' | 'half' | 'full';
const ORDER: Detent[] = ['peek', 'half', 'full'];

export interface BottomSheetProps {
  children: ReactNode;
  initial?: Detent;
  /**
   * How much the peek shows: a beat's title, or, `tall`, a tour's step title
   * and the button that lets it on (sand-vys.5).
   */
  peek?: 'title' | 'tall';
  /**
   * Raise the sheet to at least this detent whenever the value changes to a
   * new non-empty key — a card opening, say. At peek the body is clipped to
   * 112px, so content asked for while the sheet is down would otherwise be
   * invisible and unscrollable (sand-neh.9).
   */
  raiseFor?: string | undefined;
  raiseTo?: Detent;
  /**
   * Lower the sheet to at most this detent whenever the value changes to a new
   * non-empty key — locating a place or event on the map, say. At full or half
   * height the sheet covers the centred point on a phone, so lowering to peek
   * reveals the ringed location on the map (`sand-vys.18`).
   */
  lowerFor?: string | undefined;
  lowerTo?: Detent;
  /**
   * What the sheet is showing. When it changes the sheet scrolls back to the
   * top, so the next beat is not opened at the foot of the last (sand-vys.4).
   */
  contentKey?: string | undefined;
  label?: string;
  /** Tests/embedding can observe detent changes. */
  onDetent?: (d: Detent) => void;
}

// eslint-disable-next-line react-refresh/only-export-components -- detent helper belongs with the sheet
export function nextDetent(d: Detent, dir: 1 | -1): Detent {
  const i = Math.min(ORDER.length - 1, Math.max(0, ORDER.indexOf(d) + dir));
  return ORDER[i]!;
}

export function BottomSheet({
  children,
  initial = 'peek',
  peek = 'title',
  raiseFor,
  raiseTo = 'half',
  lowerFor,
  lowerTo = 'peek',
  contentKey,
  label = 'Dossier sheet',
  onDetent,
}: BottomSheetProps) {
  const [detent, setDetentState] = useState<Detent>(initial);
  const startY = useRef<number | null>(null);
  const setDetent = useCallback(
    (d: Detent) => {
      setDetentState(d);
      onDetent?.(d);
    },
    [onDetent],
  );

  // Only ever raises, and only when the key changes: a reader who pulls the
  // sheet back down while a card is open is left alone.
  const lastRaise = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!raiseFor || raiseFor === lastRaise.current) {
      lastRaise.current = raiseFor;
      return;
    }
    lastRaise.current = raiseFor;
    setDetentState((d) => (ORDER.indexOf(d) < ORDER.indexOf(raiseTo) ? raiseTo : d));
  }, [raiseFor, raiseTo]);

  // Symmetric: only ever lowers, and only when the key changes, so tapping a
  // place or event link from full or half reveals the centred point on the map.
  const lastLower = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!lowerFor || lowerFor === lastLower.current) {
      lastLower.current = lowerFor;
      return;
    }
    lastLower.current = lowerFor;
    setDetentState((d) => (ORDER.indexOf(d) > ORDER.indexOf(lowerTo) ? lowerTo : d));
  }, [lowerFor, lowerTo]);

  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [contentKey]);

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    startY.current = e.clientY;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerUp = (e: PointerEvent<HTMLButtonElement>) => {
    if (startY.current === null) return;
    const dy = e.clientY - startY.current;
    startY.current = null;
    if (dy < -40) setDetent(nextDetent(detent, 1));
    else if (dy > 40) setDetent(nextDetent(detent, -1));
    else setDetent(detent === 'full' ? 'peek' : nextDetent(detent, 1)); // tap cycles
  };

  return (
    <section className="sheet" data-detent={detent} data-peek={peek} aria-label={label}>
      <button
        type="button"
        className="sheet__handle"
        aria-label={`Dossier: ${detent} — tap or swipe to resize`}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp') setDetent(nextDetent(detent, 1));
          else if (e.key === 'ArrowDown') setDetent(nextDetent(detent, -1));
          else return;
          e.preventDefault();
        }}
      >
        <span className="sheet__grip" aria-hidden="true" />
      </button>
      <div className="sheet__body" ref={body}>
        {children}
      </div>
    </section>
  );
}
