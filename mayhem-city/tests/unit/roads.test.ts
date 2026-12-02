import { describe, expect, it } from 'vitest';
import { validateRoads, type RoadGraph } from '../../src/core/roads';
import { Rng } from '../../src/core/rng';
import { deriveTown, junctionStats } from '../../src/world/roads/derive';
import { LIMITS, generateTown } from '../../src/world/roads/voronoi';

const generate = (seed: number) => generateTown(new Rng(seed), { layout: 'voronoi', lots: 100 }, seed);

/** Two square blocks side by side. */
const two = (): RoadGraph => ({
  lotArea: 600,
  nodes: [[0, 0], [80, 0], [160, 0], [160, 80], [80, 80], [0, 80]].map(([x, z], i) => ({ id: `n${i}`, x, z })),
  edges: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 0], [1, 4]].map(([a, b]) => ({ a: `n${a}`, b: `n${b}`, type: 'normal' })),
});

describe('road graph', () => {
  it('accepts a good one and gives a block per face', () => {
    expect(validateRoads(two())).toEqual([]);
    const town = deriveTown(two(), 1);
    expect(town.blocks).toHaveLength(2);
    expect(town.rim.outline).toHaveLength(6);
    expect(town.lots.length).toBeGreaterThan(4);
  });

  it('lists what is wrong with a bad one', () => {
    const bad = two() as unknown as { edges: { a: string; b: string; type: string }[] };
    bad.edges.push({ a: 'n0', b: 'nope', type: 'normal' }, { a: 'n0', b: 'n1', type: 'dirt' });
    expect(validateRoads(bad)).toEqual([
      'roads.edges[7]: unknown node "nope"',
      'roads.edges[8].type: expected one of normal',
      'roads.edges[8]: duplicate',
    ]);
  });

  it('refuses streets that cross without a node', () => {
    const g = two();
    g.edges.push({ a: 'n0', b: 'n4', type: 'normal' }, { a: 'n1', b: 'n5', type: 'normal' });
    expect(validateRoads(g)).toContain('roads: n0-n4 crosses n1-n5 without a node');
  });

  it('moving a street corner leaves the lots of blocks that do not touch it alone', () => {
    const graph = generate(7);
    const before = deriveTown(graph, 7);
    const node = graph.nodes[0];
    const moved = { ...graph, nodes: graph.nodes.map((n) => (n === node ? { ...n, x: n.x + 2 } : n)) };
    const after = deriveTown(moved, 7);
    const lots = (t: typeof before, id: string) => JSON.stringify(t.lots.filter((l) => l.block === id).map((l) => l.points));
    const changed = before.blocks.filter((b) => lots(before, b.id) !== lots(after, b.id));
    expect(changed.length).toBeLessThanOrEqual(3);
    expect(after.blocks.map((b) => b.id)).toEqual(before.blocks.map((b) => b.id));
  });
});

describe('old town generator', () => {
  it('gives the same town for the same seed', () => {
    expect(generate(3)).toEqual(generate(3));
    expect(generate(3)).not.toEqual(generate(4));
  });

  it('keeps within the junction limits with about 100 lots, all on a street (seeds 1-30)', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const graph = generate(seed);
      const stats = junctionStats(graph);
      const town = deriveTown(graph, seed);
      expect(validateRoads(graph), `seed ${seed}`).toEqual([]);
      // The sidewalk's edges never fold over: each runs the same way as its street.
      for (const block of town.blocks)
        for (const line of [block.kerb, block.inner])
          block.outline.forEach((a, i) => {
            const j = (i + 1) % block.outline.length;
            const b = block.outline[j];
            const dot = (b[0] - a[0]) * (line[j][0] - line[i][0]) + (b[1] - a[1]) * (line[j][1] - line[i][1]);
            expect(dot, `seed ${seed} ${block.id} edge ${i}`).toBeGreaterThan(0);
          });
      expect(stats.maxArms, `seed ${seed}`).toBeLessThanOrEqual(LIMITS.maxArms);
      expect(stats.sharpest, `seed ${seed}`).toBeGreaterThanOrEqual(LIMITS.sharpest);
      expect(stats.shortest, `seed ${seed}`).toBeGreaterThanOrEqual(LIMITS.shortest);
      expect(town.lots.length, `seed ${seed}`).toBeGreaterThanOrEqual(90);
      expect(town.lots.length, `seed ${seed}`).toBeLessThanOrEqual(110);
      expect(Math.min(...town.lots.map((l) => l.frontage)), `seed ${seed}`).toBeGreaterThan(0);
      expect(town.blocks.filter((b) => b.use === 'park'), `seed ${seed}`).toHaveLength(3);
      expect(town.blocks.filter((b) => b.use === 'square'), `seed ${seed}`).toHaveLength(1);
    }
  });
});
