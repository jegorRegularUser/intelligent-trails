import { describe, expect, it } from 'vitest';
import { buildStreetGraph, isWalkableWay, nearestNode, nodeKey, otherEnd, pointAlongPolyline } from '../graph';
import type { LineWay } from '../types';

/** Квадрат улиц вокруг центра (4 стороны), с именами. */
function squareWays(): LineWay[] {
  const s = 56.3;
  const w = 44.0;
  const d = 0.002; // ~220 м
  const corner = (lat: number, lng: number): [number, number] => [lat, lng];
  return [
    {
      id: 1,
      tags: { highway: 'footway', name: 'Северная' },
      geometry: [corner(s, w), corner(s + d, w)],
    },
    {
      id: 2,
      tags: { highway: 'footway', name: 'Восточная' },
      geometry: [corner(s + d, w), corner(s + d, w + d)],
    },
    {
      id: 3,
      tags: { highway: 'residential', name: 'Южная' },
      geometry: [corner(s + d, w + d), corner(s, w + d)],
    },
    {
      id: 4,
      tags: { highway: 'footway', name: 'Западная' },
      geometry: [corner(s, w + d), corner(s, w)],
    },
  ];
}

describe('line/graph', () => {
  it('строит замкнутый граф из квадрата', () => {
    const graph = buildStreetGraph(squareWays());
    expect(graph.nodes).toHaveLength(4);
    expect(graph.edges).toHaveLength(4);
    for (const adj of graph.adjacency) expect(adj).toHaveLength(2);
  });

  it('непешие классы и мусор не попадают', () => {
    const ways: LineWay[] = [
      { id: 1, tags: { highway: 'motorway' }, geometry: [[56.3, 44.0], [56.31, 44.0]] },
      { id: 2, tags: { highway: 'proposed' }, geometry: [[56.3, 44.0], [56.31, 44.0]] },
      { id: 3, tags: { amenity: 'cafe' }, geometry: [[56.3, 44.0], [56.31, 44.0]] },
      { id: 4, tags: { highway: 'footway' }, geometry: [[56.3, 44.0]] },
      { id: 5, tags: { highway: 'footway' }, geometry: [[56.3, 44.0], [56.31, 44.0]] },
    ];
    expect(ways.map(isWalkableWay)).toEqual([false, false, false, false, true]);
    const graph = buildStreetGraph(ways);
    expect(graph.edges).toHaveLength(1);
  });

  it('соседние сегменты одного way делят узлы', () => {
    const way: LineWay = {
      id: 1,
      tags: { highway: 'path' },
      geometry: [[56.3, 44.0], [56.31, 44.0], [56.32, 44.0]],
    };
    const graph = buildStreetGraph([way]);
    expect(graph.nodes).toHaveLength(3);
    expect(graph.edges).toHaveLength(2);
    expect(graph.edges[0].to).toBe(graph.edges[1].from);
  });

  it('otherEnd и nodeKey', () => {
    const graph = buildStreetGraph(squareWays());
    const edge = graph.edges[0];
    expect(otherEnd(edge, edge.from)).toBe(edge.to);
    expect(otherEnd(edge, edge.to)).toBe(edge.from);
    expect(nodeKey([56.3, 44.0])).toBe('56.300000,44.000000');
  });

  it('nearestNode находит ближайший узел', () => {
    const graph = buildStreetGraph(squareWays());
    const hit = nearestNode(graph, [56.3001, 44.0001]);
    expect(hit).not.toBeNull();
    expect(hit!.distanceMeters).toBeLessThan(50);
    expect(graph.nodes[hit!.node].point[0]).toBeCloseTo(56.3, 4);
  });

  it('pointAlongPolyline делит линию', () => {
    const line: [number, number][] = [
      [56.3, 44.0],
      [56.31, 44.0],
      [56.32, 44.0],
    ];
    const mid = pointAlongPolyline(line, 0.5);
    expect(mid[0]).toBeCloseTo(56.31, 4);
    expect(pointAlongPolyline(line, 0)[0]).toBeCloseTo(56.3, 4);
    expect(pointAlongPolyline(line, 1)[0]).toBeCloseTo(56.32, 4);
  });

  it('детерминизм: тот же вход — тот же граф', () => {
    const a = buildStreetGraph(squareWays());
    const b = buildStreetGraph(squareWays());
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
