/**
 * What the atlas says about how much there is in a campaign (`sand-vys.7`).
 *
 * The counts come from the files the build bundled (`packScope` in
 * `scripts/lib/pack-bundle.ts`), and the label is worked out from the counts.
 * So a campaign is promoted by being written: no author sets a flag, and none
 * can call two beats a campaign.
 */
export interface PackScope {
  beatCount: number;
  battleCount: number;
  branchCount: number;
  hasTour: boolean;
  tourMinutes?: number;
}

export type Stage = 'flagship' | 'progress' | 'draft';

/** Fewer beats than this is an opening, not yet a campaign to follow. */
const DRAFT_BELOW = 5;

export const STAGE_LABEL: Record<Stage, string> = {
  flagship: 'Flagship campaign',
  progress: 'In progress',
  draft: 'Early draft',
};

/**
 * How finished a campaign is, or `undefined` when there is nothing to warn a
 * reader about: published, without a tour. A guided tour is the mark of a
 * flagship because a tour can only be written over a campaign that runs from
 * end to end.
 */
export function stageOf(status: string, scope: PackScope | undefined): Stage | undefined {
  if (scope?.hasTour) return 'flagship';
  if (status === 'published') return undefined;
  return scope && scope.beatCount < DRAFT_BELOW ? 'draft' : 'progress';
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "83 beats", "15 min guided tour", "3 branches" — only what is there. */
export function scopeFacts(scope: PackScope): string[] {
  const facts = [count(scope.beatCount, 'beat', 'beats')];
  if (scope.hasTour)
    facts.push(scope.tourMinutes ? `${scope.tourMinutes} min guided tour` : 'guided tour');
  // One branch is what happened; it takes a second for there to be a choice.
  if (scope.branchCount > 1) facts.push(`${scope.branchCount} branches`);
  // Not "battles": the same list holds the July Crisis and the epilogues.
  if (scope.battleCount > 0) facts.push(count(scope.battleCount, 'close-up map', 'close-up maps'));
  return facts;
}
