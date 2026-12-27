/**
 * Equality for the slices `useClockSelector` hands out. A selector that builds
 * a fresh array or object on every tick needs one of these beside it, or every
 * tick reads as a change and the subscription saves nothing.
 */

/** The same items in the same order, compared by identity. */
export function sameItems<T>(a: readonly T[], b: readonly T[]): boolean {
  return a === b || (a.length === b.length && a.every((x, i) => Object.is(x, b[i])));
}

/** Two flat objects of one shape, field by field. */
export function sameFields<T extends object>(a: T, b: T): boolean {
  if (a === b) return true;
  const keys = Object.keys(a) as (keyof T)[];
  return keys.length === Object.keys(b).length && keys.every((k) => Object.is(a[k], b[k]));
}
