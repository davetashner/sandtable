/**
 * The human scale (sand-1l0.24): which first-person vignettes a beat shows at
 * an instant, and what the casualty records add up to "so far" — a restrained
 * sum per side, carried as a range with the weakest confidence, never a score.
 * Pure and era-agnostic.
 */
import type {
  CasualtyCategory,
  CasualtyFigure,
  CasualtyRecord,
  Confidence,
  NarrativeBeat,
  Vignette,
} from '../packs/schema/index.js';
import { weakest } from './confidence.js';
import { spanOf, type Spans } from './spans.js';

export { weakest };

/**
 * How long after a vignette's moment the score treats it as "now" — in
 * simulated time, so it scales with the clock: about twelve seconds of real
 * time at the default one hour per second, and a blink when scrubbing fast.
 * Long enough to notice the bed arrive, short enough that it does not drone.
 */
export const VIGNETTE_MOMENT_MS = 12 * 60 * 60 * 1000;

/**
 * True when the clock has just passed a vignette on this branch — the signal
 * that brings the score's bed in (sand-1l0.35). Deliberately independent of
 * which beat is open: the bed marks the moment, not the panel.
 */
export function vignetteNear(
  vignettes: Vignette[],
  now: number,
  branchId: string,
  windowMs = VIGNETTE_MOMENT_MS,
  spans?: Spans,
): boolean {
  return vignettes.some((v) => {
    if (v.branch && v.branch !== branchId) return false;
    const at = spanOf(spans, v.id, v.at).from;
    return at <= now && now - at <= windowMs;
  });
}

/** Vignettes that belong to `beat`, are visible on `branchId`, and whose moment the clock has passed. */
export function vignettesFor(
  vignettes: Vignette[],
  beat: Pick<NarrativeBeat, 'id' | 'from' | 'to'> | undefined,
  now: number,
  branchId: string,
  spans?: { readonly beats?: Spans; readonly vignettes?: Spans },
): Vignette[] {
  if (!beat) return [];
  const { from, to } = spanOf(spans?.beats, beat.id, beat.from, beat.to);
  const at = (v: Vignette) => spanOf(spans?.vignettes, v.id, v.at).from;
  return vignettes
    .filter((v) => !v.branch || v.branch === branchId)
    .filter((v) => at(v) >= from && at(v) < to && at(v) <= now)
    .sort((a, b) => at(a) - at(b));
}

export interface Estimate {
  low: number;
  high: number;
  /** Point estimate: the value, or the middle of the range. */
  mid: number;
}

/** A figure as a range: a point value is a zero-width range. */
export function estimate(f: Pick<CasualtyFigure, 'value' | 'low' | 'high'>): Estimate {
  if (f.low !== undefined && f.high !== undefined) {
    const mid = f.value ?? Math.round((f.low + f.high) / 2);
    return { low: f.low, high: f.high, mid };
  }
  const v = f.value ?? 0;
  return { low: v, high: v, mid: v };
}

export interface SideTotal {
  side: string;
  category: CasualtyCategory;
  estimate: Estimate;
  confidence: Confidence;
  /** Records that contributed. */
  records: string[];
}

/** Records whose period has fully elapsed by `now`, in order of their end. */
export function recordsToDate(
  records: CasualtyRecord[],
  now: number,
  spans?: Spans,
): CasualtyRecord[] {
  const end = (r: CasualtyRecord) => spanOf(spans, r.id, r.timeRange.start, r.timeRange.end).to;
  return records.filter((r) => end(r) <= now).sort((a, b) => end(a) - end(b));
}

/**
 * Sum the figures of `records` per side and category. Figures are only added
 * within a category (killed with killed, casualties with casualties), so a
 * record that gives a total and another that gives only the dead never mix.
 */
export function totals(records: CasualtyRecord[]): SideTotal[] {
  const acc = new Map<string, SideTotal>();
  for (const r of records) {
    for (const f of r.figures) {
      const key = `${f.side}|${f.category}`;
      const e = estimate(f);
      const cur = acc.get(key);
      if (cur) {
        cur.estimate = {
          low: cur.estimate.low + e.low,
          high: cur.estimate.high + e.high,
          mid: cur.estimate.mid + e.mid,
        };
        cur.confidence = weakest(cur.confidence, f.confidence);
        if (!cur.records.includes(r.id)) cur.records.push(r.id);
      } else {
        acc.set(key, {
          side: f.side,
          category: f.category,
          estimate: e,
          confidence: f.confidence,
          records: [r.id],
        });
      }
    }
  }
  return [...acc.values()];
}

/** "27,000" / "about 250,000" / "75,000–80,000". */
export function formatEstimate(e: Estimate, locale = 'en-GB'): string {
  const fmt = (n: number) => n.toLocaleString(locale);
  if (e.low === e.high) return fmt(e.mid);
  return `${fmt(e.low)}–${fmt(e.high)}`;
}

export const CATEGORY_LABEL: Record<CasualtyCategory, string> = {
  killed: 'killed',
  wounded: 'wounded',
  missing: 'missing',
  prisoners: 'taken prisoner',
  casualties: 'killed, wounded and missing',
};
