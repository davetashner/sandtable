/**
 * The way out of a card, at the top of every one. A card opened from the story
 * has one door, back to it. A card opened from another card has two: back to
 * that card, and a quieter one straight to the story (sand-vys.4).
 */
import { useContext } from 'react';
import './card.css';
import { PreviousCardContext } from './card-trail-context.js';

export function CardBack({ onBack }: { onBack: () => void }) {
  const previous = useContext(PreviousCardContext);
  if (!previous)
    return (
      <div className="card__nav">
        <button type="button" className="card__back" onClick={onBack}>
          ← Back to the narrative
        </button>
        <button
          type="button"
          className="card__close"
          onClick={onBack}
          aria-label="Close"
          title="Close card"
        >
          <span aria-hidden="true">✕</span>
        </button>
      </div>
    );
  return (
    <div className="card__nav card__trail">
      <button type="button" className="card__back" onClick={previous.onBack}>
        ← Back to {previous.label}
      </button>
      <button type="button" className="card__back card__back--story" onClick={onBack}>
        <span aria-hidden="true">✕ </span>
        Return to story
      </button>
    </div>
  );
}
