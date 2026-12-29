import { describe, expect, it } from 'vitest';
import type { LineEdge, LineGraph, LineNatureFeature } from '../types';
import { defaultIntent } from '../types';
import {
  computeEdgeNature,
  courtyardFactor,
  edgeCost,
  edgeMultiplier,
  edgeSpeedMetersPerMinute,
  noiseFactor,
  reliefFactor,
} from '../weights';

function edge(over: Partial<LineEdge> = {}): LineEdge {
  return {
    id: 0,
    from: 0,
    to: 1,
    lengthMeters: 100,
    geometry: [[56.3, 44.0], [56.31, 44.0]],
    highway: 'footway',
    tags: {},
    steps: false,
    ...over,
  };
}

function graphOf(edges: LineEdge[]): LineGraph {
  return {
    nodes: [
      { id: 0, point: [56.3, 44.0] },
      { id: 1, point: [56.31, 44.0] },
    ],
    edges,
    adjacency: [[], []],
  };
}

describe('line/weights', () => {
  it('скорость темпа: slow < normal < fast', () => {
    expect(edgeSpeedMetersPerMinute({ pace: 'slow' })).toBeLessThan(edgeSpeedMetersPerMinute({ pace: 'normal' }));
    expect(edgeSpeedMetersPerMinute({ pace: 'fast' })).toBeGreaterThan(edgeSpeedMetersPerMinute({ pace: 'normal' }));
  });

  it('шум: магистраль дороже дворовой', () => {
    expect(noiseFactor(edge({ highway: 'primary' }))).toBeGreaterThan(noiseFactor(edge({ highway: 'footway' })));
    expect(noiseFactor(edge({ highway: 'primary', tags: { lanes: '6' } }))).toBeGreaterThan(
      noiseFactor(edge({ highway: 'primary' })),
    );
    expect(noiseFactor(edge({ highway: 'primary', tags: { maxspeed: '60' } }))).toBeGreaterThan(
      noiseFactor(edge({ highway: 'primary' })),
    );
  });

  it('дворовость: service дешевле primary', () => {
    expect(courtyardFactor(edge({ highway: 'service' }))).toBeLessThan(courtyardFactor(edge({ highway: 'primary' })));
  });

  it('рельеф: flat штрафует лестницы и подъёмы, climb — наоборот', () => {
    const steps = edge({ steps: true });
    const flat = edge({ incline: '8%' });
    expect(reliefFactor(steps, 'flat')).toBeGreaterThan(1);
    expect(reliefFactor(flat, 'flat')).toBeGreaterThan(1);
    expect(reliefFactor(steps, 'climb')).toBeLessThan(1);
    expect(reliefFactor(edge(), 'any')).toBe(1);
  });

  it('quiet: шумные рёбра дорожают, тихие дешевеют', () => {
    const intent = { ...defaultIntent(), quiet: 1 };
    const loud = edgeMultiplier(edge({ highway: 'primary' }), intent);
    const quiet = edgeMultiplier(edge({ highway: 'footway' }), intent);
    expect(loud).toBeGreaterThan(1);
    expect(quiet).toBeLessThan(1);
    expect(loud).toBeGreaterThan(quiet);
  });

  it('nature: ребро у воды дешевле удалённого', () => {
    const intent = { ...defaultIntent(), nature: 1 };
    const near = edgeMultiplier(edge(), intent, { nearWater: true, nearGreen: false });
    const far = edgeMultiplier(edge(), intent, { nearWater: false, nearGreen: false });
    expect(near).toBeLessThan(far);
  });

  it('edgeCost: минуты пропорциональны длине, cost = минуты × множитель', () => {
    const intent = defaultIntent();
    const a = edgeCost(edge({ lengthMeters: 100 }), intent);
    const b = edgeCost(edge({ lengthMeters: 200 }), intent);
    expect(b.minutes).toBeCloseTo(a.minutes * 2, 6);
    expect(a.cost).toBeCloseTo(a.minutes * edgeMultiplier(edge(), intent), 6);
  });

  it('computeEdgeNature: ребро у воды/зелени флагуется, далёкое — нет', () => {
    const g = graphOf([
      edge({ id: 0, geometry: [[56.3, 44.0], [56.301, 44.0]] }),
      edge({ id: 1, geometry: [[56.35, 44.0], [56.351, 44.0]] }),
    ]);
    const nature: LineNatureFeature[] = [
      {
        kind: 'water',
        geometry: [
          [56.3002, 43.999],
          [56.3002, 44.001],
          [56.3005, 44.001],
          [56.3005, 43.999],
        ],
      },
    ];
    const flags = computeEdgeNature(g, nature);
    expect(flags[0].nearWater).toBe(true);
    expect(flags[1].nearWater).toBe(false);
  });
});
