import { MONTHS_LONG } from '../engine/ticks.js';

/** "21 August 1914" / "August 1914" / "1914" from a When value. */
export function whenLabel(when: string): string {
  const [date] = when.split('T');
  const parts = (date ?? '').split('-').map(Number);
  if (parts.length === 3) return `${parts[2]} ${MONTHS_LONG[parts[1]! - 1]} ${parts[0]}`;
  if (parts.length === 2) return `${MONTHS_LONG[parts[1]! - 1]} ${parts[0]}`;
  return String(parts[0]);
}
