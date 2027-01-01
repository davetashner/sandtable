import type { ReactElement } from 'react';
import { countCitations, type SourceUse } from '../../engine/bibliography.js';
import { useClockControls, useViewState, useViewStateControls } from '../../engine/ClockContext.js';
import { subordinatesOf } from '../../engine/formations.js';
import { hasTechChains, TECH_TREE_CARD, techChainFor } from '../../engine/tech-tree.js';
import { mediaById } from '../../packs/media-index.js';
import { packIndex, seed } from '../../packs/seed.js';
import { BibliographyView, SourceCardView } from '../../ui/Bibliography.js';
import { CasualtyCardView } from '../../ui/CasualtyCardView.js';
import { CausalView } from '../../ui/CausalView.js';
import { ClockCardView } from '../../ui/ClockCardView.js';
import { DecisionCardView } from '../../ui/DecisionCardView.js';
import { DocumentCardView } from '../../ui/DocumentCardView.js';
import { FormationCardView } from '../../ui/FormationCardView.js';
import { HistoriographyCardView } from '../../ui/HistoriographyCardView.js';
import { PersonCardView } from '../../ui/PersonCardView.js';
import { ScienceCardView } from '../../ui/ScienceCardView.js';
import { SupplyCardView } from '../../ui/SupplyCardView.js';
import { TallyCardView } from '../../ui/TallyCardView.js';
import { sideKitComparisons, TechCardView } from '../../ui/TechCardView.js';
import { TechTreeView } from '../../ui/TechTreeView.js';
import { useTour } from '../tour/tour-context.js';
import type { OpenCard } from '../view/useCard.js';
import { useLabeller } from '../view/useLabeller.js';

const FORMATIONS = [...packIndex.formations.values()];

/**
 * How often the pack cites each work, counted once and lazily (sand-shn.5).
 *
 * It is a walk of the whole pack, and nothing needs it until a reader opens
 * the bibliography or a work's card, so it does not run on boot.
 */
let citationUse: Map<string, SourceUse> | null = null;
const sourceUse = () => (citationUse ??= countCitations(seed));

/**
 * Glyph → card (ADR 0006): every family of thing the pack holds has one view,
 * and this is the whole of the mapping from the one to the other. `useCard`
 * has already decided which family the URL's card id belongs to, so the switch
 * is exhaustive by construction — a new family cannot be added to the union
 * without the compiler asking for its arm here.
 */
export function DossierCard({ card }: { card: OpenCard }): ReactElement {
  const { pick } = useViewState();
  const controls = useViewStateControls();
  const clock = useClockControls();
  const tour = useTour();
  const labeller = useLabeller();
  // Every card carries the same door back to the beat it was opened from.
  const onBack = () => controls?.setCard(undefined);
  // "Play this on the map" is a promise about the map, so the card gets out of
  // its way and the clock runs. A guided tour holds the clock for as long as it
  // is open, and choosing another road is leaving it.
  const playBranch = (branch: string | undefined) => {
    if (tour.pos) tour.exit();
    controls?.setBranch(branch);
    controls?.setCard(undefined);
    clock.play();
  };
  switch (card.kind) {
    case 'bibliography':
      return (
        <BibliographyView
          sources={seed.sources}
          use={sourceUse()}
          packTitle={seed.pack.title}
          onBack={onBack}
        />
      );
    case 'tech-tree':
      return (
        <TechTreeView
          tech={seed.tech}
          links={seed.links}
          sources={seed.sources}
          onOpenTech={(id) => controls?.setCard(id)}
          onOpenLink={(id) => controls?.setCard(id)}
          onBack={onBack}
        />
      );
    case 'source':
      return (
        <SourceCardView source={card.card} use={sourceUse().get(card.card.id)} onBack={onBack} />
      );
    case 'tech':
      return (
        <TechCardView
          key={card.card.id}
          card={card.card}
          sources={seed.sources}
          labeller={labeller}
          resolveMedia={mediaById}
          comparisons={sideKitComparisons(
            seed.pack.sides,
            (id) => packIndex.tech.get(id),
            card.card,
          )}
          techChain={techChainFor(card.card.id, seed.tech, seed.links)}
          links={seed.links}
          onOpenLink={(id) => controls?.setCard(id)}
          onOpenTechTree={
            hasTechChains(seed.tech, seed.links)
              ? () => controls?.setCard(TECH_TREE_CARD)
              : undefined
          }
          onBack={onBack}
        />
      );
    case 'science':
      return (
        <ScienceCardView
          card={card.card}
          sources={seed.sources}
          labeller={labeller}
          links={seed.links}
          onOpenLink={(id) => controls?.setCard(id)}
          onBack={onBack}
        />
      );
    case 'document':
      return (
        <DocumentCardView
          doc={card.card}
          sources={seed.sources}
          labeller={labeller}
          onBack={onBack}
        />
      );
    case 'historiography':
      return (
        <HistoriographyCardView
          point={card.card}
          sources={seed.sources}
          labeller={labeller}
          onBack={onBack}
        />
      );
    case 'person':
      return (
        <PersonCardView
          person={card.card}
          sources={seed.sources}
          labeller={labeller}
          commands={seed.formations
            .filter((f) => f.commander === card.card.id)
            .map((f) => ({ id: f.id, label: f.name }))}
          tracks={seed.tracks.filter((t) => t.person === card.card.id)}
          cast={packIndex.castByPerson.get(card.card.id)}
          onBack={onBack}
        />
      );
    case 'formation':
      return (
        <FormationCardView
          formation={card.card}
          sources={seed.sources}
          labeller={labeller}
          sides={seed.pack.sides}
          subordinates={subordinatesOf(FORMATIONS, card.card.id).map((f) => ({
            id: f.id,
            label: f.short ?? f.name,
          }))}
          routes={seed.routes.filter((r) => r.formation === card.card.id)}
          resolveMedia={mediaById}
          onBack={onBack}
        />
      );
    case 'supply':
      return (
        <SupplyCardView
          line={card.card}
          routes={seed.routes}
          sources={seed.sources}
          labeller={labeller}
          onBack={onBack}
        />
      );
    case 'casualties':
      return (
        <CasualtyCardView
          record={card.card}
          records={seed.casualties}
          spans={packIndex.spans.casualties}
          sides={seed.pack.sides}
          sources={seed.sources}
          labeller={labeller}
          onBack={onBack}
        />
      );
    case 'tally':
      return (
        <TallyCardView
          tally={card.card}
          sources={seed.sources}
          labeller={labeller}
          onBack={onBack}
        />
      );
    case 'clock':
      return <ClockCardView clock={card.card} sources={seed.sources} onBack={onBack} />;
    case 'decision':
      return (
        <DecisionCardView
          decision={card.card}
          sources={seed.sources}
          labeller={labeller}
          pick={pick}
          onPick={(id) => controls?.setPick(id)}
          onPlayBranch={playBranch}
          onBack={onBack}
        />
      );
    case 'causal':
      return (
        <CausalView
          links={seed.links}
          focal={card.card}
          sources={seed.sources}
          label={(id) => labeller.label(id)}
          onOpenLink={(id) => controls?.setCard(id)}
          onOpenEntity={(id) => {
            if (packIndex.events.has(id)) return labeller.open?.(id, 'events');
            if (packIndex.battles.has(id)) return labeller.open?.(id, 'battles');
            if (packIndex.tech.has(id)) return labeller.open?.(id, 'tech');
            if (packIndex.science.has(id)) return labeller.open?.(id, 'science');
            if (packIndex.documents.has(id)) return labeller.open?.(id, 'documents');
            if (packIndex.people.has(id)) return labeller.open?.(id, 'people');
            return undefined;
          }}
          onOpenTechTree={
            packIndex.tech.has(card.card.from) && packIndex.tech.has(card.card.to)
              ? () => controls?.setCard(TECH_TREE_CARD)
              : undefined
          }
          onBack={onBack}
        />
      );
  }
}
