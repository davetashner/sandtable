/**
 * A "Meanwhile in the lab" science card (sand-9u2.1): field, date, summary,
 * body, the forward "connections" to later consequences, related chips,
 * sources. Opened from a ✦ glyph on the timeline or a chip; deep-linked as
 * ?card=<id>.
 */
/* eslint-disable react-refresh/only-export-components -- card view + its field table live together */
import { forwardThreads } from '../engine/causal.js';
import type { CausalLink, ScienceCard, ScienceField, Source } from '../packs/schema/index.js';
import { Card } from './Card.js';
import { linksToChips, type EntityLabeller } from './TechCardView.js';
import { WhereThisLeads } from './WhereThisLeads.js';
import { whenLabel } from './when-label.js';

export const SCIENCE_FIELD_LABEL: Record<ScienceField, string> = {
  physics: 'Physics',
  chemistry: 'Chemistry',
  'biology-medicine': 'Biology & medicine',
  'earth-science': 'Earth science',
  mathematics: 'Mathematics',
  'ideas-culture': 'Ideas & culture',
};

export const SCIENCE_FIELDS = Object.keys(SCIENCE_FIELD_LABEL) as ScienceField[];

export { whenLabel };

export interface ScienceCardViewProps {
  card: ScienceCard;
  sources: Source[];
  labeller: EntityLabeller;
  /** Pack CausalLinks, used to render the "Where this leads" forward strip (sand-9u2.5). */
  links?: readonly CausalLink[] | undefined;
  /** Open a backing CausalLink in the causal-chain explorer. */
  onOpenLink?: ((linkId: string) => void) | undefined;
  onBack?: () => void;
}

export function ScienceCardView({
  card,
  sources,
  labeller,
  links,
  onOpenLink,
  onBack,
}: ScienceCardViewProps) {
  const threads = links ? forwardThreads(links, card.id) : [];
  const chips = [
    ...linksToChips(card.links, labeller),
    ...(card.people ?? [])
      .map((id) => ({ id, label: labeller.label(id), kind: 'person' }))
      .filter((c): c is { id: string; label: string; kind: string } => Boolean(c.label)),
  ];
  return (
    <Card
      eyebrow={`Meanwhile · ${SCIENCE_FIELD_LABEL[card.field]}`}
      title={card.title}
      meta={whenLabel(card.at)}
      summary={card.summary}
      body={card.body}
      chips={chips}
      citations={card.sources}
      sources={sources}
      {...(onBack ? { onBack } : {})}
    >
      <WhereThisLeads
        threads={threads}
        label={(id) => labeller.label(id)}
        onOpenLink={onOpenLink}
        tone="science"
      />
      {card.connections && card.connections.length > 0 && (
        <section className="card__connections" aria-label="Connections">
          <h3>Connections</h3>
          <ul>
            {card.connections.map((c) => (
              <li key={c.to}>
                {/* free text or an entity id; only an id has a label */}
                <strong>{labeller.label(c.to) ?? c.to}</strong>
                {c.note ? <> — {c.note}</> : null}
              </li>
            ))}
          </ul>
        </section>
      )}
    </Card>
  );
}
