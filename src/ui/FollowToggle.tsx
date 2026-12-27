/**
 * Whether the map moves to each chapter as the reader steps to it (sand-vys.5).
 *
 * On until the reader pans or zooms for themselves, which switches it off;
 * pressing it takes the map back to the chapter that is on. It sits on the map
 * beside the key because it is about the map's camera and nothing else.
 */
import './follow-toggle.css';

export interface FollowToggleProps {
  on: boolean;
  onToggle: () => void;
}

export function FollowToggle({ on, onToggle }: FollowToggleProps) {
  return (
    <button
      type="button"
      className="follow-toggle"
      aria-pressed={on}
      onClick={onToggle}
      title={
        on
          ? 'The map moves to each chapter as you step to it'
          : 'The map stays where you put it. Press to go back to the story'
      }
    >
      <span aria-hidden="true">{on ? '◉' : '○'}</span> Follow the story
    </button>
  );
}
