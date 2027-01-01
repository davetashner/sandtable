import { describe, expect, it } from 'vitest';
import { Id, type CausalLink, type TechCard } from '../packs/schema/index.js';
import { seed } from '../packs/seed.js';
import {
  buildTechGraph,
  connectedSubgraph,
  edgePath,
  fallbackLayout,
  hasTechChains,
  routeTechEdges,
  shortTechTitle,
  TECH_TREE_CARD,
  techChainFor,
  type NodeBox,
  type Point,
} from './tech-tree.js';

const techCard = (
  id: string,
  field: TechCard['field'],
  title: string,
  extra: Partial<TechCard> = {},
): TechCard => ({
  id,
  title,
  field,
  introduced: { at: '1914-08-22', label: 'August 1914' },
  summary: `Summary for ${id}.`,
  sources: [{ source: 'source:strachan-2001' }],
  ...extra,
});

const causal = (
  id: string,
  from: string,
  to: string,
  relation: CausalLink['relation'] = 'motivated',
): CausalLink => ({
  id,
  from,
  to,
  relation,
  claim: `${from} led to ${to}.`,
  confidence: 'high',
  evidence: [{ source: 'source:strachan-2001' }],
});

/** True if axis-aligned segment `a -> b` enters the interior of `box`. */
function segmentIntersectsBox(a: Point, b: Point, box: NodeBox, eps = 0.5): boolean {
  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  // Horizontal segment
  if (Math.abs(a.y - b.y) < eps) {
    return (
      a.y > box.y + eps &&
      a.y < box.y + box.height - eps &&
      maxX > box.x + eps &&
      minX < box.x + box.width - eps
    );
  }
  // Vertical segment
  if (Math.abs(a.x - b.x) < eps) {
    return (
      a.x > box.x + eps &&
      a.x < box.x + box.width - eps &&
      maxY > box.y + eps &&
      minY < box.y + box.height - eps
    );
  }
  return false;
}

describe('tech-tree engine', () => {
  it('uses an unqualified card id that cannot collide with schema entity ids', () => {
    expect(TECH_TREE_CARD).toBe('tech-tree');
    expect(Id.safeParse(TECH_TREE_CARD).success).toBe(false);
    expect(seed.tech.some((t) => t.id === TECH_TREE_CARD)).toBe(false);
  });

  it('strips explanatory subtitles from tech titles while preserving plain titles', () => {
    expect(shortTechTitle('The tank — Flers-Courcelette, Cambrai, Amiens')).toBe('The tank');
    expect(shortTechTitle('Railways and the mobilization timetable')).toBe(
      'Railways and the mobilization timetable',
    );
  });

  it('reuses CausalLink entities connecting TechCards and ignores non-tech links', () => {
    const tech = [
      techCard('1914:tech-recon', 'aviation', 'Aerial reconnaissance — eyes above', {
        introduced: { at: '1914-08-31', label: 'Aug 1914' },
      }),
      techCard('1914:tech-fighters', 'aviation', 'Fighters — armed aircraft', {
        introduced: { at: '1914-09-04', label: 'Sep 1914' },
      }),
      techCard('1914:tech-aa', 'artillery', 'Anti-aircraft — ground defence', {
        introduced: { at: '1917-06-13', label: 'Jun 1917' },
      }),
      techCard('1914:tech-kit', 'other', 'Field kit'),
    ];
    const links = [
      causal('1914:link-non-tech', '1914:event-a', '1914:event-b', 'caused'),
      causal('1914:link-mixed', '1914:tech-recon', '1914:event-b', 'enabled'),
      causal('1914:link-recon-fighters', '1914:tech-recon', '1914:tech-fighters', 'caused'),
      causal('1914:link-fighters-aa', '1914:tech-fighters', '1914:tech-aa', 'motivated'),
    ];

    const graph = buildTechGraph(tech, links);
    expect(graph.edges.map((e) => e.id)).toEqual([
      '1914:link-recon-fighters',
      '1914:link-fighters-aa',
    ]);
    expect(graph.edges.every((e) => e.link !== undefined)).toBe(true);
    expect(graph.tiers.map((tier) => tier.map((n) => n.card.id))).toEqual([
      ['1914:tech-recon'],
      ['1914:tech-fighters'],
      ['1914:tech-aa'],
    ]);
    expect(graph.isolated.map((c) => c.id)).toEqual(['1914:tech-kit']);
    expect(graph.fields).toEqual(['aviation', 'artillery']);
    expect(hasTechChains(tech, links)).toBe(true);
  });

  it('falls back to TechCard.counter only when no CausalLink covers the same pair', () => {
    const tech = [
      techCard('1914:tech-a', 'chemistry', 'Gas', { counter: '1914:tech-b' }),
      techCard('1914:tech-b', 'medicine', 'Respirators', { counter: '1914:tech-c' }),
      techCard('1914:tech-c', 'chemistry', 'Mustard gas'),
    ];
    const links = [causal('1914:link-a-b', '1914:tech-a', '1914:tech-b', 'motivated')];

    const graph = buildTechGraph(tech, links);
    expect(graph.edges).toHaveLength(2);
    expect(graph.edges[0]?.id).toBe('1914:link-a-b');
    expect(graph.edges[0]?.link?.id).toBe('1914:link-a-b');
    expect(graph.edges[1]?.id).toBe('counter:1914:tech-b->1914:tech-c');
    expect(graph.edges[1]?.link).toBeUndefined();
    expect(graph.tiers.map((r) => r.map((n) => n.card.id))).toEqual([
      ['1914:tech-a'],
      ['1914:tech-b'],
      ['1914:tech-c'],
    ]);
  });

  it('terminates deterministically on cyclic tech graphs and routes backward edges cleanly', () => {
    const tech = [
      techCard('1914:tech-x', 'chemistry', 'Agent X', {
        introduced: { at: '1915-04-22', label: 'Apr 1915' },
      }),
      techCard('1914:tech-y', 'chemistry', 'Mask Y', {
        introduced: { at: '1915-05-01', label: 'May 1915' },
      }),
    ];
    const links = [
      causal('1914:link-xy', '1914:tech-x', '1914:tech-y', 'motivated'),
      causal('1914:link-yx', '1914:tech-y', '1914:tech-x', 'motivated'),
    ];

    const graph = buildTechGraph(tech, links);
    expect(graph.nodes).toHaveLength(2);
    expect(graph.edges).toHaveLength(2);
    const sub = connectedSubgraph(graph, '1914:tech-x');
    expect([...sub.nodeIds].sort()).toEqual(['1914:tech-x', '1914:tech-y']);
    expect([...sub.edgeIds].sort()).toEqual(['1914:link-xy', '1914:link-yx']);

    const layout = fallbackLayout(graph, 320);
    const routed = routeTechEdges(graph.edges, layout.boxes, layout.width, layout.height);
    expect(routed).toHaveLength(2);
    for (const r of routed) {
      expect(r.d).toMatch(/^M [\d.-]+ [\d.-]+ /);
    }
  });

  it('computes upstream and downstream chains and direct neighbours for a card', () => {
    const tech = [
      techCard('1914:tech-root', 'artillery', 'Field gun'),
      techCard('1914:tech-mid', 'machine-guns', 'Firepower'),
      techCard('1914:tech-leaf', 'armour', 'Tank'),
      techCard('1914:tech-other-a', 'railways', 'Railways'),
      techCard('1914:tech-other-b', 'motor-transport', 'Lorries'),
    ];
    const links = [
      causal('1914:l1', '1914:tech-root', '1914:tech-mid', 'enabled'),
      causal('1914:l2', '1914:tech-mid', '1914:tech-leaf', 'motivated'),
      causal('1914:l3', '1914:tech-other-a', '1914:tech-other-b', 'motivated'),
    ];

    const graph = buildTechGraph(tech, links);
    const sub = connectedSubgraph(graph, '1914:tech-mid');
    expect([...sub.nodeIds].sort()).toEqual(['1914:tech-leaf', '1914:tech-mid', '1914:tech-root']);
    expect([...sub.edgeIds].sort()).toEqual(['1914:l1', '1914:l2']);

    const chain = techChainFor('1914:tech-mid', tech, links);
    expect(chain.incoming.map((e) => e.from)).toEqual(['1914:tech-root']);
    expect(chain.outgoing.map((e) => e.to)).toEqual(['1914:tech-leaf']);
  });

  it('routes every production WWI edge through unobstructed lanes at desktop and mobile widths', () => {
    const graph = buildTechGraph(seed.tech, seed.links);

    for (const width of [308, 320, 358, 520]) {
      const layout = fallbackLayout(graph, width);
      expect(layout.width).toBe(width);
      expect(layout.height).toBeGreaterThan(200);
      for (const node of graph.nodes) {
        expect(layout.boxes.has(node.card.id)).toBe(true);
      }

      const routed = routeTechEdges(graph.edges, layout.boxes, layout.width, layout.height);
      expect(routed).toHaveLength(graph.edges.length);

      for (const route of routed) {
        expect(route.d).toMatch(/^M [\d.-]+ [\d.-]+ L /);
        expect(route.points.length).toBeGreaterThanOrEqual(2);

        // Every orthogonal segment must stay completely clear of every non-endpoint node box.
        for (let i = 0; i < route.points.length - 1; i++) {
          const a = route.points[i]!;
          const b = route.points[i + 1]!;
          for (const [id, box] of layout.boxes) {
            if (id === route.edge.from || id === route.edge.to) continue;
            expect(
              segmentIntersectsBox(a, b, box),
              `width=${width} edge=${route.edge.id} seg[${i}] (${a.x.toFixed(1)},${a.y.toFixed(1)})->(${b.x.toFixed(1)},${b.y.toFixed(1)}) intersects ${id}`,
            ).toBe(false);
          }
        }
      }
    }
  });

  it('edgePath steers around intervening wrapped-row obstacles when obstacles are supplied', () => {
    const from: NodeBox = { x: 22, y: 12, width: 128, height: 62 };
    const blocker: NodeBox = { x: 22, y: 92, width: 128, height: 62 };
    const to: NodeBox = { x: 22, y: 190, width: 128, height: 62 };

    const d = edgePath(from, to, true, 0, {
      obstacles: [blocker],
      canvasWidth: 320,
      canvasHeight: 264,
    });
    expect(d).toMatch(/^M [\d.-]+ [\d.-]+ L /);
    // Must not cut straight down x=86 through the blocker at y=92..154.
    const routed = routeTechEdges(
      [{ id: 'test', from: 'a', to: 'c', relation: 'caused' }],
      new Map([
        ['a', from],
        ['b', blocker],
        ['c', to],
      ]),
      320,
      264,
    );
    expect(routed).toHaveLength(1);
    for (let i = 0; i < routed[0]!.points.length - 1; i++) {
      expect(segmentIntersectsBox(routed[0]!.points[i]!, routed[0]!.points[i + 1]!, blocker)).toBe(
        false,
      );
    }
  });

  it('includes the core WWI counter-innovation chains against production 1914 data', () => {
    const graph = buildTechGraph(seed.tech, seed.links);
    expect(graph.edges.length).toBeGreaterThanOrEqual(15);
    expect(graph.edges.every((e) => e.link !== undefined)).toBe(true);
    expect(graph.tiers.length).toBeGreaterThanOrEqual(4);

    const pairs = new Set(graph.edges.map((e) => `${e.from}->${e.to}`));

    // 1. Gas → masks (plus medical response)
    expect(pairs.has('1914:tech-poison-gas-chemistry->1914:tech-gas-masks')).toBe(true);
    expect(pairs.has('1914:tech-poison-gas-chemistry->1914:tech-medicine')).toBe(true);

    // 2. Tanks → anti-tank rifles
    expect(pairs.has('1914:tech-tank-armour->1914:tech-anti-tank-rifles')).toBe(true);

    // 3. Aircraft → fighters → anti-aircraft defence
    expect(pairs.has('1914:tech-aerial-reconnaissance->1914:tech-fighter-aircraft')).toBe(true);
    expect(pairs.has('1914:tech-fighter-aircraft->1914:tech-anti-aircraft-defence')).toBe(true);
    expect(pairs.has('1914:tech-aerial-reconnaissance->1914:tech-aircraft-evolution')).toBe(true);
    expect(pairs.has('1914:tech-aircraft-evolution->1914:tech-anti-aircraft-defence')).toBe(true);

    // Additional WWI chains
    expect(pairs.has('1914:tech-firepower-1914->1914:tech-poison-gas-chemistry')).toBe(true);
    expect(pairs.has('1914:tech-firepower-1914->1914:tech-tank-armour')).toBe(true);
    expect(pairs.has('1914:tech-aircraft-evolution->1914:tech-tank-armour')).toBe(true);
    expect(pairs.has('1914:tech-railways-mobilization->1914:tech-motor-transport-taxis')).toBe(
      true,
    );

    // Every counter-innovation card and CausalLink is sourced and navigable
    for (const id of [
      '1914:tech-gas-masks',
      '1914:tech-anti-tank-rifles',
      '1914:tech-fighter-aircraft',
      '1914:tech-anti-aircraft-defence',
    ]) {
      const node = graph.byId.get(id);
      expect(node, `missing production node ${id}`).toBeDefined();
      expect(node!.card.sources.length).toBeGreaterThan(0);
    }

    for (const linkId of [
      '1914:link-tech-gas-to-masks',
      '1914:link-tech-tank-to-anti-tank-rifles',
      '1914:link-tech-recon-to-fighters',
      '1914:link-tech-fighters-to-aa',
      '1914:link-tech-aircraft-to-aa',
    ]) {
      const edge = graph.edges.find((e) => e.id === linkId);
      expect(edge, `missing production CausalLink ${linkId}`).toBeDefined();
      expect(edge!.link?.evidence.length).toBeGreaterThan(0);
    }

    // Connected subgraph from aerial reconnaissance reaches both fighters and anti-aircraft defence
    const airSub = connectedSubgraph(graph, '1914:tech-aerial-reconnaissance');
    expect(airSub.nodeIds.has('1914:tech-fighter-aircraft')).toBe(true);
    expect(airSub.nodeIds.has('1914:tech-anti-aircraft-defence')).toBe(true);
  });
});
