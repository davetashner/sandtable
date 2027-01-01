/**
 * Tech-tree graph engine (sand-w9t.14): builds innovation → counter-innovation
 * chains across a pack's TechCards, reusing CausalLink entities (with fallback
 * to TechCard.counter when no CausalLink covers that directed edge).
 *
 * Pure and era-agnostic: handles arbitrary DAGs, multi-step chains, branching
 * responses, wrapped multi-row tiers, and cycles safely, routing every edge
 * through unobstructed horizontal and vertical lanes.
 */
import type { CausalLink, TechCard, TechField } from '../packs/schema/index.js';

/**
 * The technology tree's own URL card address: `?card=tech-tree` (ADR 0009).
 * Unqualified like `bibliography`, so it cannot collide with any schema `Id`
 * (which requires a colon) and has the same address in every era.
 */
export const TECH_TREE_CARD = 'tech-tree';

export interface TechEdge {
  /** CausalLink id (when backed by `link`), or synthetic key for a `counter` fallback. */
  id: string;
  from: string;
  to: string;
  relation: CausalLink['relation'];
  claim?: string | undefined;
  confidence?: CausalLink['confidence'] | undefined;
  /** Backing CausalLink entity, navigable to CausalView when present. */
  link?: CausalLink | undefined;
}

export interface TechNode {
  card: TechCard;
  /** Concise label stripped of the explanatory ` — …` subtitle. */
  shortTitle: string;
  /** 0-indexed topological depth (tier) in the innovation chain. */
  tier: number;
  incoming: TechEdge[];
  outgoing: TechEdge[];
}

export interface TechGraph {
  nodes: TechNode[];
  byId: ReadonlyMap<string, TechNode>;
  edges: TechEdge[];
  /** Nodes grouped by topological tier (0 = earliest innovations). */
  tiers: TechNode[][];
  /** TechCards in the pack that have no tech-to-tech causal edges. */
  isolated: TechCard[];
  /** Distinct fields represented in the linked graph, in appearance order. */
  fields: TechField[];
}

export interface NodeBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface RoutedEdge {
  edge: TechEdge;
  /** Orthogonal polyline vertices from source bottom port to target top port. */
  points: Point[];
  /** Rounded SVG path string built from `points`. */
  d: string;
}

export interface EdgePathOptions {
  /** Other node boxes to steer clear of when routing a single edge directly. */
  obstacles?: readonly NodeBox[] | undefined;
  /** Canvas width used to bound outer side lanes (defaults to max box right + 22). */
  canvasWidth?: number | undefined;
  /** Canvas height used to bound top/bottom gutters for cyclic edges. */
  canvasHeight?: number | undefined;
}

/**
 * Strip the explanatory ` — subtitle` suffix that WWI tech titles carry,
 * keeping node cards scannable inside a 340px dossier column while preserving
 * the full title in accessible names.
 */
export function shortTechTitle(title: string): string {
  const sep = title.indexOf(' — ');
  return sep > 0 ? title.slice(0, sep) : title;
}

function introducedKey(card: TechCard): string {
  return card.introduced.at ?? '9999';
}

function compareCards(a: TechCard, b: TechCard): number {
  const byDate = introducedKey(a).localeCompare(introducedKey(b));
  return byDate !== 0 ? byDate : a.id.localeCompare(b.id);
}

/** Extract all tech-to-tech edges from CausalLinks plus any uncovered TechCard.counter. */
function collectTechEdges(tech: readonly TechCard[], links: readonly CausalLink[]): TechEdge[] {
  const techIds = new Set(tech.map((t) => t.id));
  const edges: TechEdge[] = [];
  const pairSet = new Set<string>();

  for (const link of links) {
    if (link.from === link.to) continue;
    if (!techIds.has(link.from) || !techIds.has(link.to)) continue;
    edges.push({
      id: link.id,
      from: link.from,
      to: link.to,
      relation: link.relation,
      claim: link.claim,
      confidence: link.confidence,
      link,
    });
    pairSet.add(`${link.from}->${link.to}`);
  }

  for (const card of tech) {
    if (!card.counter || card.counter === card.id || !techIds.has(card.counter)) continue;
    const key = `${card.id}->${card.counter}`;
    if (pairSet.has(key)) continue;
    edges.push({
      id: `counter:${key}`,
      from: card.id,
      to: card.counter,
      relation: 'caused',
    });
    pairSet.add(key);
  }

  return edges;
}

/**
 * Direct innovation → counter-innovation edges touching a single TechCard.
 * Used by TechCardView to show immediate upstream/downstream technology links
 * without running full graph layering.
 */
export function techChainFor(
  cardId: string,
  tech: readonly TechCard[],
  links: readonly CausalLink[],
): { incoming: TechEdge[]; outgoing: TechEdge[] } {
  const edges = collectTechEdges(tech, links);
  return {
    incoming: edges.filter((e) => e.to === cardId),
    outgoing: edges.filter((e) => e.from === cardId),
  };
}

/** Whether a pack has any tech-to-tech innovation chains to plot. */
export function hasTechChains(tech: readonly TechCard[], links: readonly CausalLink[]): boolean {
  return collectTechEdges(tech, links).length > 0;
}

/**
 * Build the layered directed graph of technology innovations and responses.
 * Uses longest-path topological tiering with deterministic cycle breaking and
 * single-pass barycenter ordering to minimize crossing edges.
 */
export function buildTechGraph(tech: readonly TechCard[], links: readonly CausalLink[]): TechGraph {
  const edges = collectTechEdges(tech, links);
  const incomingById = new Map<string, TechEdge[]>();
  const outgoingById = new Map<string, TechEdge[]>();
  const linkedIds = new Set<string>();

  for (const edge of edges) {
    linkedIds.add(edge.from);
    linkedIds.add(edge.to);
    const out = outgoingById.get(edge.from) ?? [];
    out.push(edge);
    outgoingById.set(edge.from, out);
    const inc = incomingById.get(edge.to) ?? [];
    inc.push(edge);
    incomingById.set(edge.to, inc);
  }

  const linkedCards = tech.filter((c) => linkedIds.has(c.id)).sort(compareCards);
  const isolated = tech.filter((c) => !linkedIds.has(c.id));

  // Topological tier assignment (longest-path depth; deterministic cycle fallback).
  const inDegree = new Map<string, number>();
  const tierOf = new Map<string, number>();
  for (const card of linkedCards) {
    inDegree.set(card.id, (incomingById.get(card.id) ?? []).length);
    tierOf.set(card.id, 0);
  }

  const visited = new Set<string>();
  const ready = linkedCards.filter((c) => (inDegree.get(c.id) ?? 0) === 0).map((c) => c.id);

  while (visited.size < linkedCards.length) {
    let id = ready.shift();
    if (id === undefined) {
      // Cycle fallback: pick the earliest unvisited node with minimum remaining in-degree.
      let best: TechCard | undefined;
      let bestDeg = Number.POSITIVE_INFINITY;
      for (const card of linkedCards) {
        if (visited.has(card.id)) continue;
        const deg = inDegree.get(card.id) ?? 0;
        if (deg < bestDeg) {
          bestDeg = deg;
          best = card;
        }
      }
      if (!best) break;
      id = best.id;
    }
    if (visited.has(id)) continue;
    visited.add(id);

    const currentTier = tierOf.get(id) ?? 0;
    for (const edge of outgoingById.get(id) ?? []) {
      if (visited.has(edge.to)) continue;
      const nextTier = Math.max(tierOf.get(edge.to) ?? 0, currentTier + 1);
      tierOf.set(edge.to, nextTier);
      const nextDeg = (inDegree.get(edge.to) ?? 1) - 1;
      inDegree.set(edge.to, nextDeg);
      if (nextDeg === 0) ready.push(edge.to);
    }
  }

  const nodes: TechNode[] = linkedCards.map((card) => ({
    card,
    shortTitle: shortTechTitle(card.title),
    tier: tierOf.get(card.id) ?? 0,
    incoming: incomingById.get(card.id) ?? [],
    outgoing: outgoingById.get(card.id) ?? [],
  }));
  const byId = new Map<string, TechNode>(nodes.map((n) => [n.card.id, n]));

  const maxTier = nodes.reduce((m, n) => Math.max(m, n.tier), -1);
  const tiers: TechNode[][] = Array.from({ length: maxTier + 1 }, () => []);
  for (const node of nodes) tiers[node.tier]!.push(node);

  // Order each tier after tier 0 by the mean index of its upstream parents
  // in earlier tiers so connected chains stay vertically aligned.
  const position = new Map<string, number>();
  for (let t = 0; t < tiers.length; t++) {
    const row = tiers[t]!;
    if (t > 0) {
      const barycenter = (n: TechNode): number => {
        const parents = n.incoming
          .map((e) => position.get(e.from))
          .filter((p): p is number => p !== undefined);
        if (parents.length === 0) return Number.POSITIVE_INFINITY;
        return parents.reduce((a, b) => a + b, 0) / parents.length;
      };
      row.sort((a, b) => {
        const diff = barycenter(a) - barycenter(b);
        return diff !== 0 ? diff : compareCards(a.card, b.card);
      });
    }
    const denom = Math.max(1, row.length - 1);
    row.forEach((n, idx) => position.set(n.card.id, row.length === 1 ? 0.5 : idx / denom));
  }

  const seenFields = new Set<TechField>();
  const fields: TechField[] = [];
  for (const node of nodes) {
    if (!seenFields.has(node.card.field)) {
      seenFields.add(node.card.field);
      fields.push(node.card.field);
    }
  }

  return { nodes, byId, edges, tiers, isolated, fields };
}

/**
 * Full upstream (causes) and downstream (counter-innovations) subgraph reachable
 * from `rootId`. Cycle-safe.
 */
export function connectedSubgraph(
  graph: TechGraph,
  rootId: string,
): { nodeIds: Set<string>; edgeIds: Set<string> } {
  const nodeIds = new Set<string>();
  const edgeIds = new Set<string>();
  if (!graph.byId.has(rootId)) return { nodeIds, edgeIds };

  const walk = (direction: 'incoming' | 'outgoing') => {
    const seen = new Set<string>([rootId]);
    const queue = [rootId];
    nodeIds.add(rootId);
    while (queue.length > 0) {
      const id = queue.shift()!;
      const node = graph.byId.get(id);
      if (!node) continue;
      for (const edge of node[direction]) {
        edgeIds.add(edge.id);
        const next = direction === 'incoming' ? edge.from : edge.to;
        nodeIds.add(next);
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
  };

  walk('incoming');
  walk('outgoing');
  return { nodeIds, edgeIds };
}

/**
 * Deterministic fallback geometry for the SVG edge layer before DOM layout
 * measurement runs (and in headless jsdom tests). Matches the padded 2-column
 * tier grid of TechTreeView, reserving outer left/right gutters and an open
 * centre column gutter so routed lanes never cross node boxes.
 */
export function fallbackLayout(
  graph: TechGraph,
  width = 320,
): { boxes: Map<string, NodeBox>; width: number; height: number } {
  const boxes = new Map<string, NodeBox>();
  const padX = 22;
  const padY = 12;
  const colGap = 18;
  const rowGap = 18;
  const tierGap = 36;
  const nodeHeight = 62;
  const cols = 2;
  const innerWidth = Math.max(120, width - padX * 2);
  const colWidth = Math.max(50, (innerWidth - colGap * (cols - 1)) / cols);

  let y = padY;
  for (let t = 0; t < graph.tiers.length; t++) {
    const row = graph.tiers[t]!;
    const subRows = Math.ceil(row.length / cols);
    row.forEach((node, idx) => {
      const subRow = Math.floor(idx / cols);
      const col = idx % cols;
      boxes.set(node.card.id, {
        x: padX + col * (colWidth + colGap),
        y: y + subRow * (nodeHeight + rowGap),
        width: colWidth,
        height: nodeHeight,
      });
    });
    y += subRows * nodeHeight + Math.max(0, subRows - 1) * rowGap;
    if (t < graph.tiers.length - 1) y += tierGap;
  }

  return { boxes, width, height: Math.max(1, y + padY) };
}

// ------------------------------------------------------------ lane routing

const LANE_PAD = 3;
const CANVAS_MARGIN = 3.5;
const CORNER_RADIUS = 4;

interface VisualRow {
  index: number;
  top: number;
  bottom: number;
  ids: string[];
}

interface Interval {
  min: number;
  max: number;
}

/** Group laid-out boxes into visual rows by overlapping vertical spans. */
function detectVisualRows(boxes: ReadonlyMap<string, NodeBox>): {
  rows: VisualRow[];
  rowOf: Map<string, number>;
} {
  const entries = [...boxes.entries()].sort((a, b) => a[1].y - b[1].y || a[1].x - b[1].x);
  const rows: VisualRow[] = [];
  const rowOf = new Map<string, number>();

  for (const [id, box] of entries) {
    const current = rows[rows.length - 1];
    if (current && box.y < current.bottom - 2) {
      current.top = Math.min(current.top, box.y);
      current.bottom = Math.max(current.bottom, box.y + box.height);
      current.ids.push(id);
      rowOf.set(id, current.index);
    } else {
      const index = rows.length;
      rows.push({ index, top: box.y, bottom: box.y + box.height, ids: [id] });
      rowOf.set(id, index);
    }
  }

  return { rows, rowOf };
}

/**
 * Find unobstructed vertical x-intervals across `[yMin, yMax]` by taking the
 * complement of every obstacle box overlapping that vertical span.
 */
function findVerticalCorridors(
  obstacles: readonly NodeBox[],
  yMin: number,
  yMax: number,
  canvasWidth: number,
): Interval[] {
  const lo = Math.min(yMin, yMax);
  const hi = Math.max(yMin, yMax);
  const blocked: Interval[] = [];

  for (const box of obstacles) {
    if (box.y + box.height + LANE_PAD <= lo || box.y - LANE_PAD >= hi) continue;
    blocked.push({ min: box.x - LANE_PAD, max: box.x + box.width + LANE_PAD });
  }

  blocked.sort((a, b) => a.min - b.min);
  const merged: Interval[] = [];
  for (const iv of blocked) {
    const last = merged[merged.length - 1];
    if (last && iv.min <= last.max) last.max = Math.max(last.max, iv.max);
    else merged.push({ ...iv });
  }

  const open: Interval[] = [];
  let cursor = CANVAS_MARGIN;
  const rightBound = Math.max(CANVAS_MARGIN + 2, canvasWidth - CANVAS_MARGIN);

  for (const iv of merged) {
    if (iv.min > cursor + 0.5) {
      open.push({ min: cursor, max: Math.min(iv.min, rightBound) });
    }
    cursor = Math.max(cursor, iv.max);
  }
  if (rightBound > cursor + 0.5) {
    open.push({ min: cursor, max: rightBound });
  }

  return open.filter((iv) => iv.max - iv.min >= 0.5);
}

/** Evenly space item `index` of `count` inside `[min, max]`. */
function distributeInInterval(min: number, max: number, index: number, count: number): number {
  if (max <= min) return (min + max) / 2;
  if (count <= 1) return (min + max) / 2;
  return min + ((index + 1) / (count + 1)) * (max - min);
}

/** Compute staggered horizontal port x-coordinates along a node's top or bottom edge. */
function assignPorts(
  edges: readonly TechEdge[],
  boxes: ReadonlyMap<string, NodeBox>,
  side: 'from' | 'to',
): Map<string, number> {
  const byNode = new Map<string, TechEdge[]>();
  for (const edge of edges) {
    const id = edge[side];
    if (!boxes.has(edge.from) || !boxes.has(edge.to)) continue;
    const list = byNode.get(id) ?? [];
    list.push(edge);
    byNode.set(id, list);
  }

  const result = new Map<string, number>();
  const otherSide = side === 'from' ? 'to' : 'from';

  for (const [nodeId, list] of byNode) {
    const box = boxes.get(nodeId)!;
    list.sort((a, b) => {
      const ba = boxes.get(a[otherSide])!;
      const bb = boxes.get(b[otherSide])!;
      const cxDiff = ba.x + ba.width / 2 - (bb.x + bb.width / 2);
      if (Math.abs(cxDiff) > 0.5) return cxDiff;
      const yDiff = ba.y - bb.y;
      return yDiff !== 0 ? yDiff : a.id.localeCompare(b.id);
    });
    const inset = Math.min(18, box.width * 0.22);
    const usable = Math.max(0, box.width - inset * 2);
    list.forEach((edge, idx) => {
      const x =
        list.length === 1
          ? box.x + box.width / 2
          : box.x + inset + (idx / (list.length - 1)) * usable;
      result.set(edge.id, x);
    });
  }

  return result;
}

/** Remove duplicate or collinear redundant vertices from an orthogonal polyline. */
function simplifyPolyline(raw: readonly Point[]): Point[] {
  const deduped: Point[] = [];
  for (const p of raw) {
    const prev = deduped[deduped.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 0.5) {
      deduped.push(p);
    }
  }
  if (deduped.length <= 2) return deduped;

  const out: Point[] = [deduped[0]!];
  for (let i = 1; i < deduped.length - 1; i++) {
    const a = out[out.length - 1]!;
    const b = deduped[i]!;
    const c = deduped[i + 1]!;
    const sameX = Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - c.x) < 0.5;
    const sameY = Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - c.y) < 0.5;
    if (!sameX && !sameY) out.push(b);
  }
  out.push(deduped[deduped.length - 1]!);
  return out;
}

/** Convert an orthogonal polyline into an SVG path with tight rounded corners. */
export function roundedPolylinePath(points: readonly Point[], radius = CORNER_RADIUS): string {
  const pts = simplifyPolyline(points);
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0]!.x.toFixed(1)} ${pts[0]!.y.toFixed(1)}`;
  if (pts.length === 2) {
    return `M ${pts[0]!.x.toFixed(1)} ${pts[0]!.y.toFixed(1)} L ${pts[1]!.x.toFixed(1)} ${pts[1]!.y.toFixed(1)}`;
  }

  const parts: string[] = [`M ${pts[0]!.x.toFixed(1)} ${pts[0]!.y.toFixed(1)}`];
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1]!;
    const curr = pts[i]!;
    const next = pts[i + 1]!;
    const dx1 = curr.x - prev.x;
    const dy1 = curr.y - prev.y;
    const len1 = Math.hypot(dx1, dy1);
    const dx2 = next.x - curr.x;
    const dy2 = next.y - curr.y;
    const len2 = Math.hypot(dx2, dy2);
    const r = Math.min(radius, len1 / 2, len2 / 2);

    if (r < 0.5 || len1 < 0.5 || len2 < 0.5) {
      parts.push(`L ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`);
      continue;
    }

    const sx = curr.x - (dx1 / len1) * r;
    const sy = curr.y - (dy1 / len1) * r;
    const ex = curr.x + (dx2 / len2) * r;
    const ey = curr.y + (dy2 / len2) * r;
    parts.push(
      `L ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${curr.x.toFixed(1)} ${curr.y.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`,
    );
  }
  const last = pts[pts.length - 1]!;
  parts.push(`L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`);
  return parts.join(' ');
}

/**
 * Route all edges in a tech graph through unobstructed horizontal gutters and
 * vertical lanes so no path cuts across or disappears behind intervening nodes,
 * even when topological tiers wrap into multiple CSS grid rows.
 */
export function routeTechEdges(
  edges: readonly TechEdge[],
  boxes: ReadonlyMap<string, NodeBox>,
  canvasWidth: number,
  canvasHeight: number,
): RoutedEdge[] {
  const { rows, rowOf } = detectVisualRows(boxes);
  if (rows.length === 0) return [];

  const allBoxes = [...boxes.values()];
  const outPorts = assignPorts(edges, boxes, 'from');
  const inPorts = assignPorts(edges, boxes, 'to');

  /**
   * Horizontal gutter `g` lies immediately below visual row `g`:
   * - `g === -1`: above row 0 (for cyclic edges entering row 0)
   * - `0 <= g < rows.length - 1`: between row `g` and row `g + 1`
   * - `g === rows.length - 1`: below the final row
   */
  const gutterInterval = (g: number): Interval => {
    if (g < 0) {
      const top = rows[0]!.top;
      return { min: CANVAS_MARGIN, max: Math.max(CANVAS_MARGIN, top - LANE_PAD) };
    }
    if (g >= rows.length - 1) {
      const bot = rows[rows.length - 1]!.bottom;
      const hi = Math.max(bot + LANE_PAD, canvasHeight - CANVAS_MARGIN);
      return { min: Math.min(bot + LANE_PAD, hi), max: hi };
    }
    const lo = rows[g]!.bottom + LANE_PAD;
    const hi = rows[g + 1]!.top - LANE_PAD;
    return lo <= hi ? { min: lo, max: hi } : { min: (lo + hi) / 2, max: (lo + hi) / 2 };
  };

  interface PendingEdge {
    edge: TechEdge;
    fromBox: NodeBox;
    toBox: NodeBox;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    rFrom: number;
    rTo: number;
    adjacent: boolean;
    exitGutter: number;
    enterGutter: number;
    yExit: number;
    yEnter: number;
    corridorKey?: string | undefined;
    corridor?: Interval | undefined;
    xLane?: number | undefined;
  }

  const pending: PendingEdge[] = [];
  const gutterUses = new Map<
    number,
    { edgeId: string; kind: 'mid' | 'exit' | 'enter'; x: number }[]
  >();

  const recordGutter = (g: number, edgeId: string, kind: 'mid' | 'exit' | 'enter', x: number) => {
    const list = gutterUses.get(g) ?? [];
    list.push({ edgeId, kind, x });
    gutterUses.set(g, list);
  };

  for (const edge of edges) {
    const fromBox = boxes.get(edge.from);
    const toBox = boxes.get(edge.to);
    const rFrom = rowOf.get(edge.from);
    const rTo = rowOf.get(edge.to);
    if (!fromBox || !toBox || rFrom === undefined || rTo === undefined) continue;

    const x1 = outPorts.get(edge.id) ?? fromBox.x + fromBox.width / 2;
    const y1 = fromBox.y + fromBox.height;
    const x2 = inPorts.get(edge.id) ?? toBox.x + toBox.width / 2;
    const y2 = toBox.y;
    const adjacent = rTo === rFrom + 1;
    const exitGutter = rFrom;
    const enterGutter = rTo - 1;

    if (adjacent) {
      if (Math.abs(x2 - x1) > 1) recordGutter(exitGutter, edge.id, 'mid', (x1 + x2) / 2);
    } else {
      recordGutter(exitGutter, edge.id, 'exit', x1);
      recordGutter(enterGutter, edge.id, 'enter', x2);
    }

    pending.push({
      edge,
      fromBox,
      toBox,
      x1,
      y1,
      x2,
      y2,
      rFrom,
      rTo,
      adjacent,
      exitGutter,
      enterGutter,
      yExit: 0,
      yEnter: 0,
    });
  }

  // Assign distinct horizontal tracks within each gutter so parallel edges do not overlap.
  const trackY = new Map<string, number>();
  for (const [g, uses] of gutterUses) {
    const iv = gutterInterval(g);
    uses.sort((a, b) => a.x - b.x || a.edgeId.localeCompare(b.edgeId));
    uses.forEach((use, idx) => {
      trackY.set(
        `${g}:${use.kind}:${use.edgeId}`,
        distributeInInterval(iv.min, iv.max, idx, uses.length),
      );
    });
  }

  for (const p of pending) {
    if (p.adjacent) {
      const iv = gutterInterval(p.exitGutter);
      p.yExit = trackY.get(`${p.exitGutter}:mid:${p.edge.id}`) ?? (iv.min + iv.max) / 2;
      p.yEnter = p.yExit;
    } else {
      const exIv = gutterInterval(p.exitGutter);
      const enIv = gutterInterval(p.enterGutter);
      p.yExit = trackY.get(`${p.exitGutter}:exit:${p.edge.id}`) ?? (exIv.min + exIv.max) / 2;
      p.yEnter = trackY.get(`${p.enterGutter}:enter:${p.edge.id}`) ?? (enIv.min + enIv.max) / 2;
    }
  }

  // Pick unobstructed vertical corridors for every multi-row or backward edge,
  // balancing traffic across open outer and inter-column lanes.
  const corridorLoad = new Map<string, PendingEdge[]>();
  const corridorKeyOf = (iv: Interval) => `${Math.round(iv.min)}:${Math.round(iv.max)}`;

  for (const p of pending) {
    if (p.adjacent) continue;
    const corridors = findVerticalCorridors(allBoxes, p.yExit, p.yEnter, canvasWidth);
    const desiredX = (p.x1 + p.x2) / 2;

    if (corridors.length === 0) {
      const fallbackX = desiredX <= canvasWidth / 2 ? CANVAS_MARGIN : canvasWidth - CANVAS_MARGIN;
      p.xLane = fallbackX;
      continue;
    }

    let best = corridors[0]!;
    let bestScore = Number.POSITIVE_INFINITY;
    for (const iv of corridors) {
      const center = (iv.min + iv.max) / 2;
      const key = corridorKeyOf(iv);
      const load = corridorLoad.get(key)?.length ?? 0;
      const score = Math.abs(center - desiredX) + load * 24;
      if (score < bestScore) {
        bestScore = score;
        best = iv;
      }
    }

    const key = corridorKeyOf(best);
    p.corridorKey = key;
    p.corridor = best;
    const bucket = corridorLoad.get(key) ?? [];
    bucket.push(p);
    corridorLoad.set(key, bucket);
  }

  // Spread edges sharing a vertical corridor evenly across its open width.
  for (const bucket of corridorLoad.values()) {
    bucket.sort(
      (a, b) =>
        Math.min(a.yExit, a.yEnter) - Math.min(b.yExit, b.yEnter) ||
        Math.max(a.yExit, a.yEnter) - Math.max(b.yExit, b.yEnter) ||
        a.edge.id.localeCompare(b.edge.id),
    );
    bucket.forEach((p, idx) => {
      const iv = p.corridor!;
      p.xLane = distributeInInterval(iv.min, iv.max, idx, bucket.length);
    });
  }

  return pending.map((p) => {
    let rawPoints: Point[];
    if (p.adjacent) {
      rawPoints =
        Math.abs(p.x2 - p.x1) <= 1
          ? [
              { x: p.x1, y: p.y1 },
              { x: p.x2, y: p.y2 },
            ]
          : [
              { x: p.x1, y: p.y1 },
              { x: p.x1, y: p.yExit },
              { x: p.x2, y: p.yExit },
              { x: p.x2, y: p.y2 },
            ];
    } else {
      const lane = p.xLane ?? CANVAS_MARGIN;
      rawPoints = [
        { x: p.x1, y: p.y1 },
        { x: p.x1, y: p.yExit },
        { x: lane, y: p.yExit },
        { x: lane, y: p.yEnter },
        { x: p.x2, y: p.yEnter },
        { x: p.x2, y: p.y2 },
      ];
    }
    const points = simplifyPolyline(rawPoints);
    return {
      edge: p.edge,
      points,
      d: roundedPolylinePath(points),
    };
  });
}

/**
 * Single-edge rounded orthogonal SVG path from `from`'s bottom centre to `to`'s
 * top centre. When `options.obstacles` is provided, steers through unobstructed
 * horizontal gutters and vertical corridors; otherwise uses a clean elbow or
 * side-lane route when `skipTiers` is set or `to` is not below `from`.
 */
export function edgePath(
  from: NodeBox,
  to: NodeBox,
  skipTiers = false,
  laneIndex = 0,
  options?: EdgePathOptions,
): string {
  const obstacles = options?.obstacles;
  if (obstacles && obstacles.length > 0) {
    const boxes = new Map<string, NodeBox>([
      ['__from', from],
      ['__to', to],
    ]);
    obstacles.forEach((box, idx) => boxes.set(`__obs_${idx}`, box));
    const maxRight = Math.max(
      from.x + from.width,
      to.x + to.width,
      ...obstacles.map((b) => b.x + b.width),
    );
    const maxBottom = Math.max(
      from.y + from.height,
      to.y + to.height,
      ...obstacles.map((b) => b.y + b.height),
    );
    const canvasWidth = options.canvasWidth ?? maxRight + 22;
    const canvasHeight = options.canvasHeight ?? maxBottom + 12;
    const routed = routeTechEdges(
      [{ id: '__edge', from: '__from', to: '__to', relation: 'caused' }],
      boxes,
      canvasWidth,
      canvasHeight,
    );
    if (routed[0]) return routed[0].d;
  }

  const x1 = from.x + from.width / 2;
  const y1 = from.y + from.height;
  const x2 = to.x + to.width / 2;
  const y2 = to.y;
  const dy = y2 - y1;

  if (dy > 4 && !skipTiers) {
    if (Math.abs(x2 - x1) <= 1) {
      return roundedPolylinePath([
        { x: x1, y: y1 },
        { x: x2, y: y2 },
      ]);
    }
    const yMid = y1 + dy / 2;
    return roundedPolylinePath([
      { x: x1, y: y1 },
      { x: x1, y: yMid },
      { x: x2, y: yMid },
      { x: x2, y: y2 },
    ]);
  }

  // Multi-row, same-row, or backward edge: exit into gutter, route down an outer lane, re-enter above `to`.
  const laneOffset = 14 + (laneIndex % 3) * 5;
  const useLeft = laneIndex % 2 === 0;
  const leftEdge = Math.min(from.x, to.x);
  const rightEdge = Math.max(from.x + from.width, to.x + to.width);
  const xLane = useLeft ? Math.max(CANVAS_MARGIN, leftEdge - laneOffset) : rightEdge + laneOffset;
  const yExit = y1 + 9;
  const yEnter = Math.max(CANVAS_MARGIN, y2 - 9);
  return roundedPolylinePath([
    { x: x1, y: y1 },
    { x: x1, y: yExit },
    { x: xLane, y: yExit },
    { x: xLane, y: yEnter },
    { x: x2, y: yEnter },
    { x: x2, y: y2 },
  ]);
}
