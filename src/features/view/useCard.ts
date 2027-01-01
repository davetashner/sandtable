import { BIBLIOGRAPHY_CARD } from '../../engine/bibliography.js';
import { TECH_TREE_CARD } from '../../engine/tech-tree.js';
import { useViewState } from '../../engine/ClockContext.js';
import { packIndex } from '../../packs/seed.js';

/**
 * Which index answers for each kind of card, in the order they are asked. The
 * two source families come first: `bibliography` is the one card id with no
 * entity behind it — the schema's `Id` requires a colon, so no entity can ever
 * claim it — and it is answered before any of these.
 */
const CARD_FAMILIES = {
  source: packIndex.sources,
  supply: packIndex.supply,
  casualties: packIndex.casualties,
  tally: packIndex.tallies,
  clock: packIndex.clocks,
  decision: packIndex.decisions,
  tech: packIndex.tech,
  science: packIndex.science,
  document: packIndex.documents,
  historiography: packIndex.historiography,
  causal: packIndex.links,
  person: packIndex.people,
  formation: packIndex.formations,
} as const;

type Families = typeof CARD_FAMILIES;
type EntityKind = keyof Families;
type CardOf<K extends EntityKind> = Families[K] extends ReadonlyMap<string, infer T> ? T : never;

/** A card the URL has opened, with the family that says how to draw it. */
export type OpenCard =
  | { kind: 'bibliography'; card: { id: string } }
  | { kind: 'tech-tree'; card: { id: string } }
  | { [K in EntityKind]: { kind: K; card: CardOf<K> } }[EntityKind];

const KINDS = Object.keys(CARD_FAMILIES) as EntityKind[];

/** The card an id opens, if any family answers to it. */
export function resolveCard(id: string | undefined): OpenCard | undefined {
  if (!id) return undefined;
  if (id === BIBLIOGRAPHY_CARD) return { kind: 'bibliography', card: { id } };
  if (id === TECH_TREE_CARD) return { kind: 'tech-tree', card: { id } };
  for (const kind of KINDS) {
    const card = CARD_FAMILIES[kind].get(id);
    // `kind` and `card` come from the same row, which is the correlation the
    // union states and the compiler cannot follow through a loop.
    if (card) return { kind, card } as OpenCard;
  }
  return undefined;
}

/** The card the URL's card slot names, if any — tech, science, document, formation… */
export function useCard(): OpenCard | undefined {
  return resolveCard(useViewState().card);
}
