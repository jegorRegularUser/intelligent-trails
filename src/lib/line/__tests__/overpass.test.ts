import { describe, expect, it } from 'vitest';
import { parseNature, parseWays, streetsQuery, natureQuery, lineSearchRadiusMeters } from '../overpass';
import type { OverpassPayload } from '../overpass';

describe('line/overpass', () => {
  it('радиус поиска от бюджета: растёт и ограничен [500, 4500]', () => {
    expect(lineSearchRadiusMeters(30)).toBeGreaterThanOrEqual(500);
    expect(lineSearchRadiusMeters(240)).toBeLessThanOrEqual(4500);
    expect(lineSearchRadiusMeters(90)).toBeGreaterThan(lineSearchRadiusMeters(30));
  });

  it('запрос улиц: bbox и out geom', () => {
    const q = streetsQuery([56.32, 44.0], 800);
    expect(q).toContain('way["highway"]');
    expect(q).toContain('out tags geom');
    expect(q).toContain('56.32');
  });

  it('запрос природы: вода и зелень', () => {
    const q = natureQuery([56.32, 44.0], 800);
    expect(q).toContain('natural"="water"');
    expect(q).toContain('leisure"~"^(park|garden|greenfield)$"');
    expect(q).toContain('landuse"~"^(forest|grass|meadow|recreation_ground)$"');
  });

  it('parseWays: отбраковывает непешие и без геометрии', () => {
    const payload: OverpassPayload = {
      elements: [
        {
          type: 'way',
          id: 1,
          tags: { highway: 'footway', name: 'Тропа' },
          geometry: [
            { lat: 56.32, lon: 44.0 },
            { lat: 56.321, lon: 44.0 },
          ],
        },
        {
          type: 'way',
          id: 2,
          tags: { highway: 'motorway' },
          geometry: [
            { lat: 56.32, lon: 44.0 },
            { lat: 56.321, lon: 44.0 },
          ],
        },
        { type: 'way', id: 3, tags: { highway: 'path' }, geometry: [{ lat: 56.32, lon: 44.0 }] },
        { type: 'node', id: 4, tags: {} },
        {
          type: 'way',
          id: 5,
          tags: { highway: 'residential', lanes: '2' },
          geometry: [
            { lat: 56.32, lon: 44.0 },
            { lat: 56.322, lon: 44.0 },
          ],
        },
      ],
    };
    const ways = parseWays(payload);
    expect(ways.map((w) => w.id)).toEqual([1, 5]);
    expect(ways[0].geometry).toHaveLength(2);
    expect(ways[1].tags.lanes).toBe('2');
  });

  it('parseNature: вода и зелень по тегам', () => {
    const payload: OverpassPayload = {
      elements: [
        {
          type: 'way',
          id: 10,
          tags: { natural: 'water' },
          geometry: [
            { lat: 56.32, lon: 44.0 },
            { lat: 56.321, lon: 44.0 },
            { lat: 56.321, lon: 44.001 },
          ],
        },
        {
          type: 'way',
          id: 11,
          tags: { leisure: 'park' },
          geometry: [
            { lat: 56.32, lon: 44.0 },
            { lat: 56.321, lon: 44.0 },
            { lat: 56.321, lon: 44.001 },
          ],
        },
        {
          type: 'way',
          id: 12,
          tags: { landuse: 'grass' },
          geometry: [
            { lat: 56.32, lon: 44.0 },
            { lat: 56.321, lon: 44.0 },
          ],
        },
        {
          type: 'way',
          id: 13,
          tags: { building: 'yes' },
          geometry: [
            { lat: 56.32, lon: 44.0 },
            { lat: 56.321, lon: 44.0 },
          ],
        },
      ],
    };
    const nature = parseNature(payload);
    expect(nature).toHaveLength(3);
    expect(nature[0].kind).toBe('water');
    expect(nature[1].kind).toBe('green');
    expect(nature[2].kind).toBe('green');
  });
});
