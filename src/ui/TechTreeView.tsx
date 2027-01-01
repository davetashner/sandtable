/**
 * Tech-tree visualization (sand-w9t.14): a layered directed graph of
 * innovation → counter-innovation chains across the era, reusing CausalLink
 * entities (and TechCard.counter as fallback). Mounted as a dossier card mode
 * (`?card=tech-tree`, ADR 0006/0009) so it keeps the three-surface layout.
 *
 * Every technology node is a real button that opens its TechCard details; every
 * causal link opens CausalView for the full claim, debate and citations.
 */
import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { RELATION_LABEL } from '../engine/causal.js';
import {
  buildTechGraph,
  connectedSubgraph,
  fallbackLayout,
  routeTechEdges,
  shortTechTitle,
  type NodeBox,
  type TechEdge,
} from '../engine/tech-tree.js';
import type { CausalLink, Source, TechCard, TechField } from '../packs/schema/index.js';
import { Card } from './Card.js';
import { TECH_FIELD_LABEL } from './TechCardView.js';
import './tech-tree.css';

export interface TechTreeViewProps {
  tech: readonly TechCard[];
  links: readonly CausalLink[];
  sources: Source[];
  /** Open a technology card's full dossier view. */
  onOpenTech: (techId: string) => void;
  /** Open a backing CausalLink in the causal-chain explorer. */
  onOpenLink?: ((linkId: string) => void) | undefined;
  onBack?: (() => void) | undefined;
}

interface MeasuredGeometry {
  width: number;
  height: number;
  boxes: Map<string, NodeBox>;
}

function measureCanvas(
  canvas: HTMLElement,
  nodeButtons: ReadonlyMap<string, HTMLButtonElement>,
): MeasuredGeometry | null {
  const cr = canvas.getBoundingClientRect();
  if (cr.width <= 0 || cr.height <= 0) return null;
  const boxes = new Map<string, NodeBox>();
  for (const [id, btn] of nodeButtons) {
    const r = btn.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    boxes.set(id, {
      x: r.left - cr.left,
      y: r.top - cr.top,
      width: r.width,
      height: r.height,
    });
  }
  return boxes.size > 0 ? { width: cr.width, height: cr.height, boxes } : null;
}

export function TechTreeView({
  tech,
  links,
  sources,
  onOpenTech,
  onOpenLink,
  onBack,
}: TechTreeViewProps) {
  const markerId = useId().replace(/:/g, '');
  const graph = useMemo(() => buildTechGraph(tech, links), [tech, links]);
  const [selectedField, setSelectedField] = useState<TechField | null>(null);
  const [hoveredNode, setHoveredNode] = useState<string | null>(null);
  const [hoveredEdge, setHoveredEdge] = useState<string | null>(null);

  const canvasRef = useRef<HTMLDivElement>(null);
  const nodeRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [measured, setMeasured] = useState<MeasuredGeometry | null>(null);

  const activeField = selectedField && graph.fields.includes(selectedField) ? selectedField : null;

  const setNodeRef = useCallback(
    (id: string) => (el: HTMLButtonElement | null) => {
      if (el) nodeRefs.current.set(id, el);
      else nodeRefs.current.delete(id);
    },
    [],
  );

  // Measure actual rendered button boxes for crisp SVG arrow anchoring; falls
  // back cleanly to deterministic layout in jsdom / before first layout pass.
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || graph.nodes.length === 0) return;
    let cancelled = false;
    const sync = () => {
      if (cancelled) return;
      const next = measureCanvas(canvas, nodeRefs.current);
      if (next) setMeasured(next);
    };
    sync();
    // Re-measure once webfont metrics settle so wrapped node heights match.
    void document.fonts?.ready.then(sync);
    if (typeof ResizeObserver === 'undefined') {
      return () => {
        cancelled = true;
      };
    }
    const ro = new ResizeObserver(sync);
    ro.observe(canvas);
    return () => {
      cancelled = true;
      ro.disconnect();
    };
  }, [graph]);

  const fallback = useMemo(() => fallbackLayout(graph), [graph]);
  const geom = measured ?? fallback;

  // Route every edge through unobstructed horizontal gutters and vertical lanes
  // computed from the actual measured (or fallback) node boxes.
  const routedById = useMemo(() => {
    const routes = routeTechEdges(graph.edges, geom.boxes, geom.width, geom.height);
    return new Map(routes.map((r) => [r.edge.id, r]));
  }, [graph.edges, geom]);

  // Highlight set: hovered edge > hovered node > selected field's connected chains.
  const highlight = useMemo<{
    nodes: Set<string>;
    edges: Set<string>;
    active: boolean;
  }>(() => {
    if (hoveredEdge) {
      const edge = graph.edges.find((e) => e.id === hoveredEdge);
      if (edge) {
        return {
          nodes: new Set([edge.from, edge.to]),
          edges: new Set([edge.id]),
          active: true,
        };
      }
    }
    if (hoveredNode && graph.byId.has(hoveredNode)) {
      const sub = connectedSubgraph(graph, hoveredNode);
      return { nodes: sub.nodeIds, edges: sub.edgeIds, active: true };
    }
    if (activeField) {
      const nodes = new Set<string>();
      const edges = new Set<string>();
      for (const node of graph.nodes) {
        if (node.card.field !== activeField) continue;
        const sub = connectedSubgraph(graph, node.card.id);
        for (const id of sub.nodeIds) nodes.add(id);
        for (const id of sub.edgeIds) edges.add(id);
      }
      return { nodes, edges, active: true };
    }
    return { nodes: new Set(), edges: new Set(), active: false };
  }, [graph, hoveredEdge, hoveredNode, activeField]);

  // Links list shows edges matching the active field filter (or all edges).
  const visibleEdges = useMemo<TechEdge[]>(() => {
    if (!activeField) return graph.edges;
    const inChain = new Set<string>();
    for (const node of graph.nodes) {
      if (node.card.field !== activeField) continue;
      for (const id of connectedSubgraph(graph, node.card.id).edgeIds) inChain.add(id);
    }
    return graph.edges.filter((e) => inChain.has(e.id));
  }, [graph, activeField]);

  const meta =
    graph.edges.length > 0
      ? `${graph.nodes.length} technologies · ${graph.edges.length} innovation links`
      : tech.length > 0
        ? `${tech.length} technology card${tech.length === 1 ? '' : 's'}`
        : undefined;

  const summary =
    graph.edges.length > 0
      ? 'Each arrow traces how one wartime technology provoked, enabled or accelerated the response below it. Select any technology to open its card, or open a causal link for the evidence behind it.'
      : undefined;

  // Sort SVG edges so highlighted arrows always paint on top of dimmed ones.
  const orderedEdges = useMemo(() => {
    if (!highlight.active) return graph.edges;
    return [
      ...graph.edges.filter((e) => !highlight.edges.has(e.id)),
      ...graph.edges.filter((e) => highlight.edges.has(e.id)),
    ];
  }, [graph.edges, highlight]);

  return (
    <Card
      eyebrow="Technology · Innovation chains"
      title="Technology tree"
      meta={meta}
      summary={summary}
      sources={sources}
      {...(onBack ? { onBack } : {})}
    >
      {graph.edges.length === 0 ? (
        <div className="tech-tree__empty">
          <p>
            {tech.length === 0
              ? 'No technology cards are authored for this era yet.'
              : 'No innovation-to-response links are recorded for this era yet.'}
          </p>
          {tech.length > 0 && (
            <ul className="tech-tree__isolated-list" aria-label="Technology cards">
              {tech.map((card) => (
                <li key={card.id}>
                  <button
                    type="button"
                    className="tech-tree__isolated-btn"
                    onClick={() => onOpenTech(card.id)}
                  >
                    <span className="tech-tree__field">{TECH_FIELD_LABEL[card.field]}</span>
                    <span className="tech-tree__isolated-name">{shortTechTitle(card.title)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <>
          {graph.fields.length >= 2 && (
            <div
              className="tech-tree__filters"
              role="group"
              aria-label="Highlight chains by technology field"
            >
              <button
                type="button"
                className="tech-tree__filter"
                aria-pressed={activeField === null}
                onClick={() => setSelectedField(null)}
              >
                All
              </button>
              {graph.fields.map((field) => (
                <button
                  key={field}
                  type="button"
                  className="tech-tree__filter"
                  aria-pressed={activeField === field}
                  onClick={() => setSelectedField(activeField === field ? null : field)}
                >
                  {TECH_FIELD_LABEL[field]}
                </button>
              ))}
            </div>
          )}

          <figure className="tech-tree__figure">
            <figcaption className="visually-hidden">
              Innovation and counter-innovation graph with {graph.nodes.length} technologies across{' '}
              {graph.tiers.length} stages and {graph.edges.length} causal links.
            </figcaption>
            <div className="tech-tree__canvas" ref={canvasRef}>
              <svg
                className="tech-tree__edges"
                viewBox={`0 0 ${geom.width} ${geom.height}`}
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <defs>
                  <marker
                    id={`${markerId}-base`}
                    viewBox="0 0 8 8"
                    refX="7"
                    refY="4"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1 L 7 4 L 0 7 z" fill="var(--brass-dim)" />
                  </marker>
                  <marker
                    id={`${markerId}-active`}
                    viewBox="0 0 8 8"
                    refX="7"
                    refY="4"
                    markerWidth="6.5"
                    markerHeight="6.5"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1 L 7 4 L 0 7 z" fill="var(--brass)" />
                  </marker>
                </defs>
                {orderedEdges.map((edge) => {
                  const route = routedById.get(edge.id);
                  if (!route) return null;
                  const isHighlighted = highlight.active && highlight.edges.has(edge.id);
                  const isDimmed = highlight.active && !isHighlighted;
                  return (
                    <path
                      key={edge.id}
                      d={route.d}
                      className="tech-tree__edge-path"
                      data-edge-id={edge.id}
                      data-highlighted={isHighlighted || undefined}
                      data-dimmed={isDimmed || undefined}
                      markerEnd={`url(#${markerId}-${isHighlighted ? 'active' : 'base'})`}
                    />
                  );
                })}
              </svg>

              <ol className="tech-tree__tiers" aria-label="Innovation stages">
                {graph.tiers.map((row, tierIdx) => (
                  <li className="tech-tree__tier" key={tierIdx}>
                    <ul className="tech-tree__row">
                      {row.map((node) => {
                        const id = node.card.id;
                        const isFocal = hoveredNode === id;
                        const isFieldMatch =
                          activeField !== null && node.card.field === activeField;
                        const isRelated = highlight.active && highlight.nodes.has(id);
                        const isDimmed = highlight.active && !isRelated;
                        const responseCount = node.outgoing.length;
                        const causeCount = node.incoming.length;
                        const roleHint =
                          responseCount > 0 && causeCount > 0
                            ? `${causeCount} in · ${responseCount} out`
                            : responseCount > 0
                              ? `${responseCount} response${responseCount === 1 ? '' : 's'}`
                              : `from ${causeCount}`;
                        return (
                          <li key={id} className="tech-tree__cell">
                            <button
                              ref={setNodeRef(id)}
                              type="button"
                              className="tech-tree__node"
                              data-node-id={id}
                              data-active={isFocal || isFieldMatch || undefined}
                              data-related={isRelated && !isFocal && !isFieldMatch ? '' : undefined}
                              data-dimmed={isDimmed || undefined}
                              aria-label={`${node.card.title} — ${TECH_FIELD_LABEL[node.card.field]}`}
                              onClick={() => onOpenTech(id)}
                              onMouseEnter={() => setHoveredNode(id)}
                              onMouseLeave={() =>
                                setHoveredNode((prev) => (prev === id ? null : prev))
                              }
                              onFocus={() => setHoveredNode(id)}
                              onBlur={() => setHoveredNode((prev) => (prev === id ? null : prev))}
                            >
                              <span className="tech-tree__field">
                                {TECH_FIELD_LABEL[node.card.field]}
                              </span>
                              <span className="tech-tree__name">{node.shortTitle}</span>
                              <span className="tech-tree__hint">{roleHint}</span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </li>
                ))}
              </ol>
            </div>
          </figure>

          <div className="card__section tech-tree__links-section">
            <h3>
              {activeField
                ? `${TECH_FIELD_LABEL[activeField]} chains (${visibleEdges.length})`
                : `Innovation links (${visibleEdges.length})`}
            </h3>
            <ol className="tech-tree__links">
              {visibleEdges.map((edge) => {
                const fromNode = graph.byId.get(edge.from);
                const toNode = graph.byId.get(edge.to);
                if (!fromNode || !toNode) return null;
                const isActive = hoveredEdge === edge.id;
                const preview =
                  edge.claim && edge.claim.length > 150
                    ? `${edge.claim.slice(0, 147)}…`
                    : edge.claim;
                return (
                  <li
                    key={edge.id}
                    className="tech-tree__link-item"
                    data-active={isActive || undefined}
                    onMouseEnter={() => setHoveredEdge(edge.id)}
                    onMouseLeave={() => setHoveredEdge((prev) => (prev === edge.id ? null : prev))}
                  >
                    <div className="tech-tree__link-heads">
                      <button
                        type="button"
                        className="tech-tree__endpoint"
                        onClick={() => onOpenTech(edge.from)}
                        onFocus={() => setHoveredEdge(edge.id)}
                        onBlur={() => setHoveredEdge((prev) => (prev === edge.id ? null : prev))}
                      >
                        {fromNode.shortTitle}
                      </button>
                      <span className="tech-tree__rel">
                        <span aria-hidden="true">⟶ </span>
                        {RELATION_LABEL[edge.relation]}
                      </span>
                      <button
                        type="button"
                        className="tech-tree__endpoint"
                        onClick={() => onOpenTech(edge.to)}
                        onFocus={() => setHoveredEdge(edge.id)}
                        onBlur={() => setHoveredEdge((prev) => (prev === edge.id ? null : prev))}
                      >
                        {toNode.shortTitle}
                      </button>
                    </div>
                    {preview &&
                      (edge.link && onOpenLink ? (
                        <button
                          type="button"
                          className="tech-tree__claim-btn"
                          onClick={() => onOpenLink(edge.link!.id)}
                          onFocus={() => setHoveredEdge(edge.id)}
                          onBlur={() => setHoveredEdge((prev) => (prev === edge.id ? null : prev))}
                        >
                          {preview}
                        </button>
                      ) : (
                        <p className="tech-tree__claim">{preview}</p>
                      ))}
                  </li>
                );
              })}
            </ol>
          </div>

          {graph.isolated.length > 0 && (
            <details className="tech-tree__isolated">
              <summary className="tech-tree__isolated-summary">
                Other technology cards ({graph.isolated.length})
              </summary>
              <ul className="tech-tree__isolated-list">
                {graph.isolated.map((card) => (
                  <li key={card.id}>
                    <button
                      type="button"
                      className="tech-tree__isolated-btn"
                      onClick={() => onOpenTech(card.id)}
                    >
                      <span className="tech-tree__field">{TECH_FIELD_LABEL[card.field]}</span>
                      <span className="tech-tree__isolated-name">{shortTechTitle(card.title)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </Card>
  );
}
