import { useClockSelector, useViewState } from '../../engine/ClockContext.js';
import { VIGNETTE_MOMENT_MS, vignetteNear } from '../../engine/human.js';
import { packIndex, seed } from '../../packs/seed.js';
import { ScorePlayer } from '../../ui/ScorePlayer.js';
import { useOpening } from '../opening/opening-context.js';

/**
 * The background score, told what the pack knows. Its bed follows the
 * vignettes, not the dossier: it marks the moment a first-person voice
 * arrives, wherever the reader is looking.
 */
export function ScoreHost() {
  const { showing } = useOpening();
  const { branch = seed.pack.defaultBranch } = useViewState();
  const vignette = useClockSelector((s) =>
    vignetteNear(seed.vignettes, s.now, branch, VIGNETTE_MOMENT_MS, packIndex.spans.vignettes),
  );
  return <ScorePlayer score={seed.score} opening={showing} vignette={vignette} />;
}
