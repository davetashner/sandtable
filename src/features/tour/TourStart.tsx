import { seed } from '../../packs/seed.js';
import { TourLauncher } from '../../ui/TourPanel.js';
import { useTour } from './tour-context.js';

/** The way into the tour; hidden while one is running (the panel has the exit). */
export function TourStart() {
  const { pos, minutes, start } = useTour();
  const tour = seed.tours[0];
  if (!tour || pos) return null;
  return <TourLauncher tour={tour} minutes={minutes} onStart={start} />;
}
