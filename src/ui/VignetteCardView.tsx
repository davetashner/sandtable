/**
 * A first-person vignette opened as a dossier card (e.g. from a guided tour
 * step or `?card=<era>:vignette-<slug>`): voice, witness kind, moment, optional
 * portrait, footnoted text, related chips, and sources.
 */
import { withFootnotes } from '../engine/beats.js';
import type { MediaIndexEntry } from '../packs/media-index.js';
import type { Source, Vignette } from '../packs/schema/index.js';
import { Card } from './Card.js';
import { MediaFigure } from './MediaFigure.js';
import { linksToChips, type EntityLabeller } from './TechCardView.js';
import { momentLabel, VIGNETTE_KIND_LABEL } from './VignetteView.js';

export interface VignetteCardViewProps {
  vignette: Vignette;
  sources: Source[];
  labeller: EntityLabeller;
  portrait?: (personId: string) => MediaIndexEntry | undefined;
  onBack?: () => void;
}

export function VignetteCardView({
  vignette,
  sources,
  labeller,
  portrait,
  onBack,
}: VignetteCardViewProps) {
  const voiceId = vignette.people?.[0];
  const face = portrait && voiceId ? portrait(voiceId) : undefined;
  const faceName = (voiceId ? labeller.label(voiceId) : undefined) ?? vignette.voice;
  const linked = linksToChips(vignette.links, labeller);
  const seen = new Set(linked.map((c) => c.id));
  const peopleChips = (vignette.people ?? [])
    .filter((id) => !seen.has(id))
    .flatMap((id) => {
      const label = labeller.label(id);
      if (!label) return [];
      const onClick = labeller.open?.(id, 'people');
      return [{ id, label, kind: 'person', ...(onClick ? { onClick } : {}) }];
    });
  const body = withFootnotes({ body: vignette.text, sources: vignette.sources }, sources);
  return (
    <Card
      eyebrow={`Voice · ${VIGNETTE_KIND_LABEL[vignette.kind]}`}
      title={vignette.title}
      meta={`${vignette.voice} · ${momentLabel(vignette.at)}`}
      hero={
        face && (
          <MediaFigure
            entry={face}
            width={320}
            fit="portrait"
            name={faceName}
            zoomable
            className="card__hero"
          />
        )
      }
      body={body}
      chips={[...linked, ...peopleChips]}
      citations={vignette.sources}
      sources={sources}
      {...(onBack ? { onBack } : {})}
    />
  );
}
