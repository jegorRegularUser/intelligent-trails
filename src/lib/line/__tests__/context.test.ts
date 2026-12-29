import { describe, expect, it } from 'vitest';
import type { LineEdge } from '../types';
import { defaultIntent } from '../types';
import { edgeMultiplier } from '../weights';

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

describe('line/weights — контекст (погода/время суток)', () => {
  it('тёмно: неосвещённая улица дороже освещённой', () => {
    const intent = defaultIntent();
    const dark = edgeMultiplier(edge({ lit: 'no' }), intent, undefined, { dark: true });
    const lit = edgeMultiplier(edge({ lit: 'yes' }), intent, undefined, { dark: true });
    expect(dark).toBeGreaterThan(lit);
    expect(dark).toBeGreaterThan(1);
    expect(lit).toBeLessThan(1);
  });

  it('дождь: крытое дешевле открытого', () => {
    const intent = defaultIntent();
    const covered = edgeMultiplier(edge({ tags: { covered: 'yes' } }), intent, undefined, { raining: true });
    const open = edgeMultiplier(edge(), intent, undefined, { raining: true });
    expect(covered).toBeLessThan(open);
  });

  it('жара: у зелени дешевле, без природы дороже', () => {
    const intent = defaultIntent();
    const green = edgeMultiplier(edge(), intent, { nearGreen: true, nearWater: false }, { hot: true });
    const dry = edgeMultiplier(edge(), intent, { nearGreen: false, nearWater: false }, { hot: true });
    expect(green).toBeLessThan(dry);
  });

  it('нет контекста — веса нейтральны (как без поправок)', () => {
    const intent = defaultIntent();
    expect(edgeMultiplier(edge({ lit: 'no' }), intent, undefined, undefined)).toBe(
      edgeMultiplier(edge({ lit: 'no' }), intent),
    );
    expect(edgeMultiplier(edge(), intent, undefined, {})).toBe(edgeMultiplier(edge(), intent));
  });
});
