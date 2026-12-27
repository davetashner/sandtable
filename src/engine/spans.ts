/**
 * When things happen, already parsed.
 *
 * The pack writes its times as ISO strings, and the questions the clock asks —
 * which beat is on, which voices have spoken, was a decision just crossed —
 * are asked on every animation frame. `PackIndex` parses each time once at
 * load; the engine's helpers take the result as an optional last argument and
 * parse for themselves without it, so a test can still hand them bare content.
 */

/** Epoch ms. An instant is a span whose two ends are the same. */
export interface Span {
  readonly from: number;
  readonly to: number;
}

/** Entity id → when it happens. */
export type Spans = ReadonlyMap<string, Span>;

/** The span of one entity: the index's, or parsed here when it has none. */
export function spanOf(spans: Spans | undefined, id: string, from: string, to = from): Span {
  return spans?.get(id) ?? { from: Date.parse(from), to: Date.parse(to) };
}
