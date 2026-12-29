import { describe, expect, it } from 'vitest';
import { decodeLineShare, encodeLineShare, lineShareUrl } from '../shareCodec';
import type { LinePlan } from '../types';

function plan(): LinePlan {
  return {
    geometry: [
      [56.3269, 44.0059],
      [56.328, 44.008],
      [56.329, 44.01],
      [56.3269, 44.0059],
    ],
    distanceMeters: 4475.4,
    durationMinutes: 59.7,
    loop: true,
    gates: [{ gate: 'budget', pass: true, detail: '60 из 60' }],
    allGatesPass: true,
    natureShare: 0.42,
    quietShare: 0.88,
    alternatives: [
      {
        geometry: [
          [56.3269, 44.0059],
          [56.3275, 44.0065],
          [56.3285, 44.0075],
          [56.3269, 44.0059],
        ],
        distanceMeters: 4100,
        durationMinutes: 55,
        loop: true,
        gates: [],
        allGatesPass: true,
        natureShare: 0.3,
        quietShare: 0.8,
        alternatives: [],
      },
    ],
  };
}

describe('line/shareCodec', () => {
  it('круг encode → decode: геометрия, метрики, флаги, альтернативы', () => {
    const p = plan();
    const decoded = decodeLineShare(encodeLineShare(p));
    expect(decoded).not.toBeNull();
    expect(decoded!.geometry).toHaveLength(4);
    expect(decoded!.geometry[0][0]).toBeCloseTo(56.3269, 4);
    expect(decoded!.distanceMeters).toBe(4475);
    expect(decoded!.durationMinutes).toBe(59.7);
    expect(decoded!.loop).toBe(true);
    expect(decoded!.allGatesPass).toBe(true);
    expect(decoded!.natureShare).toBeCloseTo(0.42, 2);
    expect(decoded!.quietShare).toBeCloseTo(0.88, 2);
    expect(decoded!.alternatives).toHaveLength(1);
    expect(decoded!.alternatives[0].distanceMeters).toBe(4100);
  });

  it('битая строка и чужая версия → null', () => {
    expect(decodeLineShare('')).toBeNull();
    expect(decodeLineShare('not-a-lz-string')).toBeNull();
    expect(decodeLineShare(encodeLineShare({ ...plan(), loop: false }))!.loop).toBe(false);
  });

  it('длинная геометрия децимируется до 400 точек', () => {
    const long: LinePlan = {
      ...plan(),
      geometry: Array.from({ length: 1200 }, (_, i) => [56.3 + i * 0.0001, 44.0 + i * 0.0001] as [number, number]),
      alternatives: [],
    };
    const decoded = decodeLineShare(encodeLineShare(long));
    expect(decoded!.geometry.length).toBeLessThanOrEqual(400);
    expect(decoded!.geometry.length).toBeGreaterThan(2);
    // длина ссылки не взрывается
    expect(encodeLineShare(long).length).toBeLessThan(6000);
  });

  it('lineShareUrl несёт ?l= на origin', () => {
    const url = lineShareUrl(plan(), 'https://example.com');
    expect(url.startsWith('https://example.com/?l=')).toBe(true);
    expect(decodeLineShare(url.split('?l=')[1])).not.toBeNull();
  });
});
