/**
 * Compact "Where this leads" forward-connections strip on discovery and
 * technology cards (sand-9u2.5). Renders CausalLink threads from a wartime
 * discovery to its later consequences — single hops (relativity → GPS),
 * multi-step chains (Rutherford → fission → the bomb), and forks (Haber →
 * fertilizer / gas) — each step opening its backing CausalLink in CausalView.
 */
import { linkLabels, RELATION_LABEL } from '../engine/causal.js';
import type { CausalLink } from '../packs/schema/index.js';
import './card.css';

export interface WhereThisLeadsProps {
  /** Forward CausalLink threads leading out of the current card. */
  threads: readonly (readonly CausalLink[])[];
  /** Human label resolver for entity ids in the current pack. */
  label: (id: string) => string | undefined;
  /** Open a backing CausalLink in the causal-chain explorer. */
  onOpenLink?: ((linkId: string) => void) | undefined;
  /** Accent family: 'science' uses --french, 'tech' uses --brass. */
  tone?: 'science' | 'tech';
}

export function WhereThisLeads({
  threads,
  label,
  onOpenLink,
  tone = 'science',
}: WhereThisLeadsProps) {
  if (threads.length === 0) return null;
  const fallbacks = linkLabels(threads.flat());
  const name = (id: string) => label(id) ?? fallbacks.get(id) ?? id;

  return (
    <section className="card__leads" data-tone={tone} aria-label="Where this leads">
      <h3>Where this leads</h3>
      <ul className="card__leads-list">
        {threads.map((thread) => (
          <li className="card__leads-thread" key={thread.map((l) => l.id).join('→')}>
            <span className="card__leads-arrow" aria-hidden="true">
              ⟶
            </span>
            {thread.map((link, i) => {
              const target = name(link.to);
              return (
                <span className="card__leads-step" key={link.id}>
                  {i > 0 && (
                    <span className="card__leads-arrow" aria-hidden="true">
                      →
                    </span>
                  )}
                  {onOpenLink ? (
                    <button
                      type="button"
                      className="card__leads-node"
                      onClick={() => onOpenLink(link.id)}
                      aria-label={`${target} — ${RELATION_LABEL[link.relation]}, view causal evidence`}
                    >
                      {target}
                    </button>
                  ) : (
                    <span className="card__leads-node card__leads-node--inert">{target}</span>
                  )}
                </span>
              );
            })}
          </li>
        ))}
      </ul>
    </section>
  );
}
