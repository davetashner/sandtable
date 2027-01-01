import { SHEET_PEEK_PX, type SheetState } from '../../ui/BottomSheet.js';

/** Fraction of the dynamic viewport height covered by the half-raised sheet (`bottom-sheet.css`). */
export const SHEET_HALF_FRACTION = 0.5;

/**
 * Minimum height (px) of the map canvas left uncovered after bottom padding.
 * Must exceed the vertical padding of `fitRegion` (`48 * 2 = 96px`) with room
 * left for the bounds themselves so MapLibre's `fitBounds` never computes a
 * non-positive available height.
 */
export const MIN_VISIBLE_MAP_HEIGHT = 160;

export interface SheetPaddingInput {
  sheet: SheetState | undefined;
  mapRect: { top: number; bottom: number; height: number };
  viewportHeight: number;
}

/**
 * Pixels of the map canvas's bottom edge covered by the phone bottom sheet at
 * its target detent (`sand-vys.19`).
 *
 * Computed from each detent's target CSS height (`bottom-sheet.css`) rather
 * than the sheet's live DOM height, because `.sheet` transitions its height
 * over `--dur-base` (260 ms): when a tour step opens a card and flies the
 * camera together, the live DOM height is still at the previous detent.
 */
export function sheetBottomPadding({ sheet, mapRect, viewportHeight }: SheetPaddingInput): number {
  if (!sheet || sheet.detent === 'full') return 0;
  if (mapRect.height <= 0 || viewportHeight <= 0) return 0;
  const sheetHeight =
    sheet.detent === 'half' ? viewportHeight * SHEET_HALF_FRACTION : SHEET_PEEK_PX[sheet.peek];
  const sheetTop = viewportHeight - sheetHeight;
  const overlap = mapRect.bottom - sheetTop;
  if (overlap <= 0 || overlap >= mapRect.height) return 0;
  const maxPadding = Math.max(0, mapRect.height - MIN_VISIBLE_MAP_HEIGHT);
  return Math.round(Math.min(overlap, maxPadding));
}
