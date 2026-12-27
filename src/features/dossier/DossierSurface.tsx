import { useClockSelector } from '../../engine/ClockContext.js';
import { sameItems } from '../../engine/equality.js';
import { vignettesFor } from '../../engine/human.js';
import { useActiveBeat } from '../../engine/useActiveBeat.js';
import { usePhone } from '../../engine/useMediaQuery.js';
import { mediaById, portraitFor } from '../../packs/media-index.js';
import { packIndex, seed } from '../../packs/seed.js';
import { BottomSheet } from '../../ui/BottomSheet.js';
import { PreviousCardContext } from '../../ui/card-trail-context.js';
import { Dossier } from '../../ui/Dossier.js';
import { MeanwhileFilter } from '../../ui/MeanwhileFilter.js';
import { useMeanwhileContext } from '../timeline/meanwhile.js';
import { EntityScope } from '../highlight/EntityScope.js';
import { BeatNarration } from '../narration/BeatNarration.js';
import { useTour } from '../tour/tour-context.js';
import { useCard } from '../view/useCard.js';
import { useLabeller } from '../view/useLabeller.js';
import { useBranch, useFocus } from '../view/view.js';
import { CAST_MEMBERS } from './cast-members.js';
import { DossierCard } from './DossierCard.js';
import { DossierCast } from './DossierCast.js';
import { DossierStepper } from './DossierStepper.js';
import { useCardTrail } from './useCardTrail.js';
import { TourStage } from './TourStage.js';
import { useRelatedChips } from './useRelatedChips.js';

export function DossierSurface() {
  const branch = useBranch();
  const focus = useFocus();
  const card = useCard();
  const previousCard = useCardTrail(card);
  const meanwhile = useMeanwhileContext();
  const labeller = useLabeller();
  const beat = useActiveBeat(seed.beats, branch.id, focus?.id, packIndex.spans.beats);
  const related = useRelatedChips(beat);
  const voices = useClockSelector(
    (s) => vignettesFor(seed.vignettes, beat, s.now, branch.id, packIndex.spans),
    sameItems,
  );
  const phone = usePhone();
  const { pos: tour } = useTour();
  const cardView = card && (
    <PreviousCardContext.Provider value={previousCard}>
      <DossierCard card={card} />
    </PreviousCardContext.Provider>
  );
  const dossier = tour ? (
    <TourStage card={cardView} open={card} compact={phone} />
  ) : (
    <>
      <Dossier
        beats={seed.beats}
        spans={packIndex.spans.beats}
        sources={seed.sources}
        branch={branch}
        focus={focus?.id}
        packTitle={focus ? focus.title : seed.pack.title}
        related={related}
        vignettes={voices}
        label={(id) => labeller.label(id)}
        resolvePortrait={portraitFor}
        resolveMedia={mediaById}
        resolveDiagram={(file) => seed.diagrams[file]}
        castLabel={`${CAST_MEMBERS.length} in the cast`}
        cast={<DossierCast card={card} />}
        card={cardView}
        narration={<BeatNarration />}
        stepper={<DossierStepper hidden={card !== undefined} />}
      />
      <MeanwhileFilter
        available={meanwhile.available}
        active={meanwhile.active}
        onToggle={meanwhile.toggle}
      />
    </>
  );
  // A card is far longer than a beat — a portrait alone is taller than the
  // pane the dossier gets at medium widths. Both layouts need telling
  // (sand-neh.9): the sheet raises itself off peek, where the body is clipped
  // to 112px, and the surface is allowed more height while a card is open.
  const cardKey = card ? `${card.kind}:${card.card.id}` : undefined;
  const contentKey = tour?.key ?? cardKey ?? beat?.id;
  const scoped = (
    <EntityScope contentKey={`${tour?.key}/${cardKey}/${beat?.id}`}>{dossier}</EntityScope>
  );
  return phone ? (
    <BottomSheet
      initial="peek"
      peek={tour ? 'tall' : 'title'}
      raiseFor={cardKey}
      contentKey={contentKey}
    >
      {scoped}
    </BottomSheet>
  ) : (
    <div className="surface surface--dossier" data-card={card || tour ? '' : undefined}>
      {scoped}
    </div>
  );
}
