import { describe, expect, it } from 'vitest';
import { sampleForMaps, yandexRouteUrl } from '../export';

describe('line/export', () => {
  const line: [number, number][] = Array.from({ length: 50 }, (_, i) => [56.3 + i * 0.0001, 44.0 + i * 0.0001]);

  it('sampleForMaps: ≤10 точек, первая и последняя на месте', () => {
    const s = sampleForMaps(line);
    expect(s.length).toBeLessThanOrEqual(10);
    expect(s[0]).toEqual(line[0]);
    expect(s[s.length - 1]).toEqual(line[line.length - 1]);
  });

  it('yandexRouteUrl: пеший маршрут, точки через ~, координаты 5 знаков', () => {
    const url = yandexRouteUrl(line);
    expect(url.startsWith('https://yandex.ru/maps/?mode=routes&rtext=')).toBe(true);
    expect(url).toContain('&rtt=pd');
    const pts = url.split('rtext=')[1].split('&')[0].split('~');
    expect(pts.length).toBeLessThanOrEqual(10);
    expect(pts[0]).toBe('56.30000,44.00000');
  });

  it('короткая линия не децимируется', () => {
    const short: [number, number][] = [[56.3, 44.0], [56.301, 44.001]];
    expect(sampleForMaps(short)).toHaveLength(2);
  });
});
