import { describe, expect, it } from 'vitest';
import { buildLine } from '../index';
import { defaultIntent } from '../types';

const NN_CENTER: [number, number] = [56.3269, 44.0059];

describe('line live smoke (НН)', () => {
  it('buildLine в центре НН: петля 60 мин за разумное время', async () => {
    const t0 = Date.now();
    const plan = await buildLine(NN_CENTER, { ...defaultIntent(60), quiet: 0.5, nature: 0.5 });
    const ms = Date.now() - t0;
    console.log('LIVE: ms', ms, 'dist', Math.round(plan.distanceMeters), 'min', plan.durationMinutes.toFixed(1), 'gates', plan.gates.map(g => `${g.gate}:${g.pass}`).join(','), 'alts', plan.alternatives.length, 'geo', plan.geometry.length);
    expect(plan.geometry.length).toBeGreaterThan(2);
    expect(plan.distanceMeters).toBeGreaterThan(1000);
    expect(plan.durationMinutes).toBeGreaterThan(30);
    expect(ms).toBeLessThan(25000);
  }, 60000);
});
