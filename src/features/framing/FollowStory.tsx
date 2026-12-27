import { useActiveBeat } from '../../engine/useActiveBeat.js';
import { packIndex, seed } from '../../packs/seed.js';
import { FollowToggle } from '../../ui/FollowToggle.js';
import { useBranch, useFocus } from '../view/view.js';
import { useFraming, useFramingActions } from './framing-context.js';

/** The switch for the map's following, beside the key. */
export function FollowStory() {
  const { following } = useFraming();
  const { follow, release } = useFramingActions();
  const branch = useBranch();
  const focus = useFocus();
  const beat = useActiveBeat(seed.beats, branch.id, focus?.id, packIndex.spans.beats);
  return <FollowToggle on={following} onToggle={() => (following ? release() : follow(beat))} />;
}
