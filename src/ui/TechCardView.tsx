/**
 * A technology card in the dossier (sand-w9t.1): field, when it mattered,
 * the summary and body, related entities as chips, sources. Opened from a ⚙
 * glyph on the timeline or a chip on a beat/event; deep-linked as ?card=<id>.
 */
/* eslint-disable react-refresh/only-export-components -- card view + its labelling helpers live together */
import { useState } from 'react';
import { stripFootnotes } from '../engine/beats.js';
import { forwardThreads, RELATION_LABEL } from '../engine/causal.js';
import { sideToken } from '../engine/layers/colors.js';
import { shortTechTitle, type TechEdge } from '../engine/tech-tree.js';
import type { MediaIndexEntry } from '../packs/media-index.js';
import type {
  CausalLink,
  Links,
  Side,
  Source,
  TechCard,
  TechField,
} from '../packs/schema/index.js';
import { Card, type CardChip } from './Card.js';
import { MediaFigure } from './MediaFigure.js';
import { PlateSet, plateItems } from './PlateSet.js';
import { Prose } from './Prose.js';
import { WhereThisLeads } from './WhereThisLeads.js';
import './tech-tree.css';

export const TECH_FIELD_LABEL: Record<TechField, string> = {
  railways: 'Railways',
  artillery: 'Artillery',
  'small-arms': 'Small arms',
  'machine-guns': 'Machine guns',
  aviation: 'Aviation',
  signals: 'Signals',
  naval: 'Naval',
  armour: 'Armour',
  chemistry: 'Chemistry',
  medicine: 'Medicine',
  'motor-transport': 'Motor transport',
  fortification: 'Fortification',
  'industry-logistics': 'Industry & logistics',
  other: 'Technology',
};

export interface EntityLabeller {
  /** Human label for an entity id (formation, event, battle, person, place…) or undefined to skip. */
  label(id: string): string | undefined;
  /** What clicking the chip does (open a card, seek, focus); undefined = inert chip. */
  open?(id: string, kind: keyof Links): (() => void) | undefined;
}

export function linksToChips(links: Links | undefined, labeller: EntityLabeller): CardChip[] {
  if (!links) return [];
  const out: CardChip[] = [];
  for (const kind of Object.keys(links) as (keyof Links)[]) {
    for (const id of links[kind] ?? []) {
      const label = labeller.label(id);
      if (!label) continue;
      const onClick = labeller.open?.(id, kind);
      out.push({
        id,
        label,
        kind: kind.replace(/s$/, '').replace('people', 'person'),
        ...(onClick ? { onClick } : {}),
      });
    }
  }
  return out;
}

export interface TechComparisonCard {
  /** Peer tech card carrying structured `specs`. */
  card: TechCard;
  /** Short column/cell label, e.g. side short name ("Germany"). */
  label: string;
  /** Optional CSS custom-property name for a side colour swatch (e.g. "--army-1"). */
  colorToken?: string | undefined;
}

/**
 * Resolves the pack's side-by-side army kit comparison cards when `current` is
 * either one of the sides' kit cards (`side.kit`) or an overview card that
 * links all of them (`field === 'other'`). Era-agnostic: returns `[]` when a
 * pack declares fewer than two side kit cards with structured `specs`.
 */
export function sideKitComparisons(
  sides: readonly Side[],
  resolveTech: (id: string) => TechCard | undefined,
  current: TechCard,
): TechComparisonCard[] {
  const sideList = [...sides];
  const entries: TechComparisonCard[] = [];
  for (const side of sideList) {
    if (!side.kit) continue;
    const kitCard = resolveTech(side.kit);
    if (!kitCard?.specs?.length) continue;
    entries.push({
      card: kitCard,
      label: side.short ?? side.name,
      colorToken: sideToken(side, sideList),
    });
  }
  if (entries.length < 2) return [];
  const isMember = entries.some((entry) => entry.card.id === current.id);
  const linksAll =
    current.field === 'other' &&
    entries.every((entry) => current.links?.tech?.includes(entry.card.id));
  return isMember || linksAll ? entries : [];
}

function collectSpecLabels(primary: TechCard, entries: readonly TechComparisonCard[]): string[] {
  const seen = new Set<string>();
  const labels: string[] = [];
  const addFrom = (item: TechCard) => {
    for (const spec of item.specs ?? []) {
      if (!seen.has(spec.label)) {
        seen.add(spec.label);
        labels.push(spec.label);
      }
    }
  };
  addFrom(primary);
  for (const entry of entries) addFrom(entry.card);
  return labels;
}

function KitComparison({
  current,
  entries,
  labeller,
}: {
  current: TechCard;
  entries: readonly TechComparisonCard[];
  labeller: EntityLabeller;
}) {
  const [selectedSpec, setSelectedSpec] = useState<string | null>(null);
  const compareEntries = entries.filter((entry) => entry.card.specs && entry.card.specs.length > 0);
  const specLabels = collectSpecLabels(current, compareEntries);
  if (compareEntries.length < 2 || specLabels.length === 0) return null;

  const activeSpec = selectedSpec && specLabels.includes(selectedSpec) ? selectedSpec : null;
  const visibleLabels = activeSpec ? [activeSpec] : specLabels;
  const specsByCard = new Map(
    compareEntries.map((entry) => [
      entry.card.id,
      new Map((entry.card.specs ?? []).map((spec) => [spec.label, spec.value])),
    ]),
  );

  return (
    <section className="card__section card__compare" aria-label="Side-by-side comparison">
      <h3>Side-by-side comparison</h3>
      <ul className="card__compare-armies" aria-label="Compared">
        {compareEntries.map((entry) => {
          const isCurrent = entry.card.id === current.id;
          const openPeer = !isCurrent ? labeller.open?.(entry.card.id, 'tech') : undefined;
          const swatch = entry.colorToken ? (
            <span
              className="card__compare-swatch"
              style={{ background: `var(${entry.colorToken})` }}
              aria-hidden="true"
            />
          ) : null;
          return (
            <li key={entry.card.id}>
              {isCurrent ? (
                <span
                  className="card__compare-army card__compare-army--current"
                  aria-current="true"
                >
                  {swatch}
                  {entry.label}
                </span>
              ) : openPeer ? (
                <button
                  type="button"
                  className="card__compare-army card__compare-army--link"
                  aria-label={`${entry.label} — open ${entry.card.title}`}
                  onClick={openPeer}
                >
                  {swatch}
                  {entry.label}
                </button>
              ) : (
                <span className="card__compare-army">
                  {swatch}
                  {entry.label}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {specLabels.length > 1 && (
        <div
          className="card__compare-filters"
          role="group"
          aria-label="Filter comparison by specification"
        >
          <button
            type="button"
            className="card__compare-filter"
            aria-pressed={activeSpec === null}
            onClick={() => setSelectedSpec(null)}
          >
            All
          </button>
          {specLabels.map((label) => (
            <button
              key={label}
              type="button"
              className="card__compare-filter"
              aria-pressed={activeSpec === label}
              onClick={() => setSelectedSpec(activeSpec === label ? null : label)}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <div className="card__compare-rows">
        {visibleLabels.map((label) => (
          <div className="card__compare-row" key={label} role="group" aria-label={label}>
            <h4 className="card__compare-spec">{label}</h4>
            <div className="card__compare-grid">
              {compareEntries.map((entry) => {
                const raw = specsByCard.get(entry.card.id)?.get(label);
                const isCurrent = entry.card.id === current.id;
                return (
                  <div
                    key={entry.card.id}
                    className="card__compare-cell"
                    data-current={isCurrent ? 'true' : undefined}
                  >
                    <div className="card__compare-cell-head">
                      {entry.colorToken && (
                        <span
                          className="card__compare-swatch"
                          style={{ background: `var(${entry.colorToken})` }}
                          aria-hidden="true"
                        />
                      )}
                      <span className="card__compare-cell-name">{entry.label}</span>
                    </div>
                    <div className="card__compare-cell-value">
                      {raw ? (
                        <Prose>{stripFootnotes(raw)}</Prose>
                      ) : (
                        <span className="card__compare-empty">—</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export interface TechCardViewProps {
  card: TechCard;
  sources: Source[];
  labeller: EntityLabeller;
  /** Resolves a manifest id to the index entry a plate renders (ADR 0014). */
  resolveMedia?: ((id: string) => MediaIndexEntry | undefined) | undefined;
  /** Peer tech cards with structured `specs` for a side-by-side comparison (sand-y0u.5). */
  comparisons?: readonly TechComparisonCard[] | undefined;
  /** Immediate innovation → counter-innovation links touching this technology (sand-w9t.14). */
  techChain?: { incoming: readonly TechEdge[]; outgoing: readonly TechEdge[] } | undefined;
  /** Pack CausalLinks, used to render non-tech "Where this leads" consequence threads (sand-9u2.5). */
  links?: readonly CausalLink[] | undefined;
  /** Open a backing CausalLink in the causal-chain explorer. */
  onOpenLink?: ((linkId: string) => void) | undefined;
  /** Open the pack's full technology tree (`?card=tech-tree`). */
  onOpenTechTree?: (() => void) | undefined;
  onBack?: () => void;
}

export function TechCardView({
  card,
  sources,
  labeller,
  resolveMedia,
  comparisons,
  techChain,
  links,
  onOpenLink,
  onOpenTechTree,
  onBack,
}: TechCardViewProps) {
  const plates = card.plates;
  const specs = card.specs;
  const own = resolveMedia
    ? (card.media ?? []).map((id) => resolveMedia(id)).find((e) => e)
    : undefined;
  // A tall full-length artefact (such as a standing uniform figure) loses its
  // head and lower garments under a 3:2 band crop; show the whole figure at a
  // capped width instead, and leave its colours untoned so the garments read.
  const tallHero = own !== undefined && own.width > 0 && own.height / own.width > 1.5;
  const incoming = techChain?.incoming ?? [];
  const outgoing = techChain?.outgoing ?? [];
  const techEdgeIds = new Set([...incoming, ...outgoing].map((e) => e.id));
  const leads = links
    ? forwardThreads(links, card.id, { include: (l) => !techEdgeIds.has(l.id) })
    : [];
  const showChain = incoming.length > 0 || outgoing.length > 0 || Boolean(onOpenTechTree);
  return (
    <Card
      key={card.id}
      eyebrow={`Technology · ${TECH_FIELD_LABEL[card.field]}`}
      title={card.title}
      meta={card.introduced.label}
      summary={stripFootnotes(card.summary)}
      body={card.body ? stripFootnotes(card.body) : undefined}
      hero={
        own && (
          <MediaFigure
            key={own.id}
            entry={own}
            width={tallHero ? 200 : 320}
            fit={tallHero ? 'contain' : 'band'}
            toned={!tallHero}
            zoomable
            className="card__hero"
          />
        )
      }
      chips={linksToChips(card.links, labeller)}
      citations={card.sources}
      sources={sources}
      {...(onBack ? { onBack } : {})}
    >
      {specs && specs.length > 0 && (
        <section className="card__section" aria-label="At a glance">
          <h3>At a glance</h3>
          <dl className="card__specs">
            {specs.map((spec) => (
              <div className="card__spec" key={spec.label}>
                <dt>{spec.label}</dt>
                <dd>
                  <Prose>{stripFootnotes(spec.value)}</Prose>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {plates && resolveMedia && (
        <PlateSet
          axis={plates.axis}
          items={plateItems(plates.items, resolveMedia)}
          {...(plates.fit ? { fit: plates.fit } : {})}
        />
      )}
      {comparisons && comparisons.length >= 2 && (
        <KitComparison key={card.id} current={card} entries={comparisons} labeller={labeller} />
      )}
      <WhereThisLeads
        threads={leads}
        label={(id) => labeller.label(id)}
        onOpenLink={onOpenLink}
        tone="tech"
      />
      {showChain && (
        <div className="card__section tech-chain">
          <h3>Innovation chain</h3>
          {(incoming.length > 0 || outgoing.length > 0) && (
            <ul className="tech-chain__list">
              {incoming.map((edge) => {
                const full = labeller.label(edge.from) ?? edge.from;
                const openPeer = labeller.open?.(edge.from, 'tech');
                return (
                  <li className="tech-chain__item" key={edge.id}>
                    <span className="tech-chain__dir">← {RELATION_LABEL[edge.relation]} by</span>
                    {openPeer ? (
                      <button
                        type="button"
                        className="tech-tree__endpoint"
                        aria-label={full}
                        onClick={openPeer}
                      >
                        {shortTechTitle(full)}
                      </button>
                    ) : (
                      <span>{shortTechTitle(full)}</span>
                    )}
                    {edge.link && onOpenLink && (
                      <button
                        type="button"
                        className="tech-tree__filter"
                        onClick={() => onOpenLink(edge.link!.id)}
                        aria-label={`Evidence: ${shortTechTitle(full)} to ${shortTechTitle(card.title)}`}
                      >
                        Why
                      </button>
                    )}
                  </li>
                );
              })}
              {outgoing.map((edge) => {
                const full = labeller.label(edge.to) ?? edge.to;
                const openPeer = labeller.open?.(edge.to, 'tech');
                return (
                  <li className="tech-chain__item" key={edge.id}>
                    <span className="tech-chain__dir">⟶ {RELATION_LABEL[edge.relation]}</span>
                    {openPeer ? (
                      <button
                        type="button"
                        className="tech-tree__endpoint"
                        aria-label={full}
                        onClick={openPeer}
                      >
                        {shortTechTitle(full)}
                      </button>
                    ) : (
                      <span>{shortTechTitle(full)}</span>
                    )}
                    {edge.link && onOpenLink && (
                      <button
                        type="button"
                        className="tech-tree__filter"
                        onClick={() => onOpenLink(edge.link!.id)}
                        aria-label={`Evidence: ${shortTechTitle(card.title)} to ${shortTechTitle(full)}`}
                      >
                        Why
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {onOpenTechTree && (
            <button type="button" className="tech-chain__door" onClick={onOpenTechTree}>
              View technology tree →
            </button>
          )}
        </div>
      )}
    </Card>
  );
}
