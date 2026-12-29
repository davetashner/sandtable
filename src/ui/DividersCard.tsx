/**
 * What the dividers read (sand-4ft.6): the distance over the ground in the
 * three units a map of these wars is annotated in, and how long it took at the
 * pace of the period.
 */
import type { Ref } from 'react';
import { measure, pacesFor, travelTime, type LngLat } from '../engine/layers/measure.js';
import './map-tools.css';

export interface DividersCardProps {
  points: readonly LngLat[];
  /** The campaign's year, which decides how things moved. */
  year: number;
  onClose: () => void;
  ref?: Ref<HTMLDivElement>;
}

export function DividersCard({ points, year, onClose, ref }: DividersCardProps) {
  const [a, b] = points;
  const distance = a && b && measure(a, b);
  return (
    <div className="map-card" role="group" aria-label="Dividers" ref={ref}>
      <div className="map-card__head">
        <span className="map-card__title">Dividers</span>
        <button
          type="button"
          className="map-card__close"
          aria-label="Put the dividers away"
          title="Put the dividers away (Esc)"
          onClick={onClose}
        >
          ✕
        </button>
      </div>
      <div role="status">
        {distance ? (
          <>
            <p className="map-card__distance">
              <strong>{distance.metric}</strong>{' '}
              <span>
                {distance.statute} · {distance.nautical}
              </span>
            </p>
            <ul className="map-card__paces">
              {pacesFor(year).map((pace) => (
                <li key={pace.by}>
                  <span>
                    {pace.by} <small>at {pace.rate}</small>
                  </span>{' '}
                  <strong>{travelTime(distance.km, pace)}</strong>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p>
            {a
              ? 'Now set the second point.'
              : 'Click two points on the map, or drag from one to the other.'}
          </p>
        )}
      </div>
      <p className="map-card__note" data-keys={!distance || undefined}>
        {distance
          ? 'Shortest line over the globe, at a typical pace. Roads and courses ran longer.'
          : 'With the map focused, Enter sets a point at its centre. Esc puts the dividers away.'}
      </p>
    </div>
  );
}
