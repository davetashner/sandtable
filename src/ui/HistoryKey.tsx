/**
 * The key to the ghosts (sand-4ft.6): what a dashed ring means, and how far the
 * branch has carried an army from it. The distances of all of them are listed
 * for a reader who cannot see the lines that show them.
 */
import type { Ghost } from '../engine/layers/history.js';
import './map-tools.css';

const km = (n: number) => `${Math.round(n).toLocaleString('en-GB')} km`;

export function HistoryKey({ ghosts }: { ghosts: readonly Ghost[] }) {
  const apart = ghosts
    .flatMap((g) => (g.apart ? [{ id: g.id, label: g.label, km: g.apart.km }] : []))
    .sort((a, b) => b.km - a.km);
  const furthest = apart[0];
  return (
    <div className="map-card" role="group" aria-label="Compared with history">
      <p className="map-card__legend">
        <span className="map-card__ghost" aria-hidden="true" />
        Where history had them
      </p>
      {ghosts.length === 0 && (
        <p className="map-card__note">At this moment the armies stand where they really did.</p>
      )}
      {furthest && (
        <p className="map-card__note">
          Furthest apart: {furthest.label}, {km(furthest.km)}
        </p>
      )}
      {apart.length > 1 && (
        <ul className="visually-hidden" aria-label="Distance from history">
          {apart.map((a) => (
            <li key={a.id}>
              {a.label}: {km(a.km)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
