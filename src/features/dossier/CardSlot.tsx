import { useViewStateControls } from '../../engine/ClockContext.js';
import { CardBack } from '../../ui/CardBack.js';
import type { OpenCard } from '../view/useCard.js';
import { loadCardViews, type CardViews } from './dossier-card-loader.js';

/** The open card, or what stands in its place until its view has arrived. */
export function CardSlot({ card, views }: { card: OpenCard; views: CardViews }) {
  const controls = useViewStateControls();
  // Key by kind + id so switching between cards of the same family (e.g. one
  // army's kit card to another) mounts a fresh card at scrollTop 0 with clean
  // image/lightbox state instead of reusing the previous card's DOM node.
  if (views.status === 'ready') {
    return <views.Card key={`${card.kind}:${card.card.id}`} card={card} />;
  }
  return (
    <article className="card" aria-label="Card" aria-busy={views.status === 'loading'}>
      <CardBack onBack={() => controls?.setCard(undefined)} />
      {views.status === 'loading' ? (
        <p className="card__meta" role="status">
          Loading the card…
        </p>
      ) : (
        <>
          <p className="card__meta" role="alert">
            The card could not be loaded.
          </p>
          <button type="button" className="card__chip" onClick={() => void loadCardViews()}>
            Try again
          </button>
        </>
      )}
    </article>
  );
}
