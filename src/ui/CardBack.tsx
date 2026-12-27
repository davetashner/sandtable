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
      <button type="button" className="card__back" onClick={onBack}>
        ← Back to the narrative
      </button>
    );
  return (
    <div className="card__trail">
      <button type="button" className="card__back" onClick={previous.onBack}>
        ← Back to {previous.label}
      </button>
      <button type="button" className="card__back card__back--story" onClick={onBack}>
        Return to story
      </button>
    </div>
  );
}
