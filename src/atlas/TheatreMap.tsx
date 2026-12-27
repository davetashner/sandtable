/**
 * The small map beside each campaign (`sand-vys.7`): the coastline around its
 * theatre, the theatre framed in brass, and the frame's coordinates beneath.
 *
 * The outline arrives as one SVG path on the index the atlas already fetches,
 * drawn at build time by `scripts/lib/theatre.ts`. There is no image and no
 * further request. The drawing is hidden from assistive technology; the
 * coordinates under it say the same thing in text.
 */
import { THEATRE_VIEW_BOX, brackets, extentLabel, type Region, type Theatre } from './theatre.js';

export function TheatreMap({ theatre, region }: { theatre: Theatre | undefined; region: Region }) {
  return (
    <div className="theatre">
      {theatre && (
        <svg className="theatre__map" viewBox={THEATRE_VIEW_BOX} aria-hidden="true">
          <path className="theatre__land" d={theatre.land} fillRule="evenodd" />
          <rect
            className="theatre__extent"
            x={theatre.box[0]}
            y={theatre.box[1]}
            width={theatre.box[2]}
            height={theatre.box[3]}
          />
          <path className="theatre__brackets" d={brackets(theatre.box)} />
        </svg>
      )}
      <p className="theatre__label">{extentLabel(region)}</p>
    </div>
  );
}
