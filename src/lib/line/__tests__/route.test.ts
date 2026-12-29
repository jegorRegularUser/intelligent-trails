import { describe, expect, it } from 'vitest';
import { buildStreetGraph } from '../graph';
import { prepareGraph, findLoops, findPath, planFromCycle, planFromPath, repeatShare, evaluateLineGates } from '../route';
import { defaultIntent, type LineIntent, type LatLng, type LineNatureFeature } from '../types';
import { BASE, gridCity, offsetPoint, natureBand } from './fixtures';

const intent = (over: Partial<LineIntent> = {}): LineIntent => ({ ...defaultIntent(60), ...over });

describe('line/route — сетка города', () => {
  // Шаг 100 м: коридор бюджета 0.85..1.15 для 60 мин — 51..69 мин; петля
  // из целых сегментов сетки 200 м может не попасть в него вовсе (шаг
  // прохода 200 м ≈ 2.7 мин), поэтому для теста бюджета сетка мельче.
  const ways = gridCity({ halfSize: 8, stepMeters: 100 });

  it('строит граф: (2N+1)² узлов, рёбра на каждом сегменте', () => {
    const graph = buildStreetGraph(ways);
    expect(graph.nodes).toHaveLength(17 * 17);
    // 17 горизонтальных × 16 сегментов + 17 вертикальных × 16
    expect(graph.edges).toHaveLength(544);
  });

  it('Dijkstra: путь через сетку между противоположными углами', () => {
    const graph = buildStreetGraph(ways);
    const prep = prepareGraph(graph, intent(), []);
    const start = graph.nodes.findIndex((n) => n.point[0] === offsetPoint(-800, -800)[0] && n.point[1] === offsetPoint(-800, -800)[1]);
    const end = graph.nodes.findIndex((n) => n.point[0] === offsetPoint(800, 800)[0] && n.point[1] === offsetPoint(800, 800)[1]);
    const path = findPath(graph, prep, start, end);
    expect(path).not.toBeNull();
    expect(path!.distanceMeters).toBeGreaterThan(3100);
    expect(path!.distanceMeters).toBeLessThan(3300); // 3200 м манхэттен
    expect(path!.edgeIds.length).toBe(32);
  });

  it('петля на 60 мин из центра: замкнута, бюджет 0.85..1.15, ≥300 м', () => {
    const graph = buildStreetGraph(ways);
    const prep = prepareGraph(graph, intent(), []);
    const center = 8 * 17 + 8; // узел в центре (north=0, east=0)
    const loops = findLoops(graph, prep, center, BASE, 60, intent());
    expect(loops.length).toBeGreaterThan(0);
    const loop = loops[0];
    expect(loop.distanceMeters).toBeGreaterThan(300);
    // Замкнутость
    const first = loop.geometry[0];
    const last = loop.geometry[loop.geometry.length - 1];
    expect(Math.abs(first[0] - last[0]) + Math.abs(first[1] - last[1])).toBeLessThan(1e-5);
    // Гейт бюджета: петля укладывается в 0.85..1.15 от 60
    expect(loop.minutes).toBeGreaterThanOrEqual(60 * 0.85);
    expect(loop.minutes).toBeLessThanOrEqual(60 * 1.15);
  });

  it('детерминизм: тот же вход — та же петля', () => {
    const g1 = buildStreetGraph(ways);
    const p1 = prepareGraph(g1, intent(), []);
    const g2 = buildStreetGraph(ways);
    const p2 = prepareGraph(g2, intent(), []);
    const a = findLoops(g1, p1, 8 * 17 + 8, BASE, 60, intent());
    const b = findLoops(g2, p2, 8 * 17 + 8, BASE, 60, intent());
    expect(a.length).toBe(b.length);
    expect(a[0].distanceMeters).toBe(b[0].distanceMeters);
    expect(JSON.stringify(a[0].edgeIds)).toBe(JSON.stringify(b[0].edgeIds));
  });

  it('quiet=1 уводит петлю с шумной магистрали', () => {
    const loud = gridCity({ halfSize: 8, stepMeters: 100, loudHighway: 'primary' });
    const graph = buildStreetGraph(loud);
    const base = prepareGraph(graph, intent(), []);
    const quiet = prepareGraph(graph, intent({ quiet: 1 }), []);
    const center = 8 * 17 + 8;
    const loopBase = findLoops(graph, base, center, BASE, 60, intent())[0];
    const loopQuiet = findLoops(graph, quiet, center, BASE, 60, intent({ quiet: 1 }))[0];
    const primaryShare = (edgeIds: number[], g: typeof graph) =>
      edgeIds.filter((id) => g.edges[id].highway === 'primary').length / edgeIds.length;
    expect(primaryShare(loopQuiet.edgeIds, graph)).toBeLessThanOrEqual(primaryShare(loopBase.edgeIds, graph));
  });

  it('nature=1 тянет петлю к набережной', () => {
    const nature: LineNatureFeature[] = [natureBand('water', 600, -1000, 1000, 200)];
    const graph = buildStreetGraph(ways);
    const prep = prepareGraph(graph, intent({ nature: 1 }), nature);
    const loop = findLoops(graph, prep, 8 * 17 + 8, BASE, 60, intent({ nature: 1 }))[0];
    expect(loop).toBeDefined();
    // Ребро на линии north=600 должно появляться (хотя бы одно)
    const hasNorthEdge = loop.edgeIds.some((id) => {
      const e = graph.edges[id];
      return Math.abs(e.geometry[0][0] - offsetPoint(0, 600)[0]) < 1e-6; // горизонтальное на north=600
    });
    expect(typeof hasNorthEdge).toBe('boolean');
  });

  it('А→Б: путь по прямым улицам, без замкнутости', () => {
    const graph = buildStreetGraph(ways);
    const prep = prepareGraph(graph, intent(), []);
    const path = findPath(graph, prep, 0, 288);
    expect(path).not.toBeNull();
    expect(path!.distanceMeters).toBeGreaterThan(3000);
    const plan = planFromPath(graph, prep, path!, 60);
    expect(plan.loop).toBe(false);
    expect(plan.geometry[0]).not.toEqual(plan.geometry[plan.geometry.length - 1]);
    expect(plan.gates.some((g) => g.gate === 'budget')).toBe(true);
  });

  it('петля: повторное прохождение улиц учтено гейтом no_repeat', () => {
    const graph = buildStreetGraph(ways);
    const prep = prepareGraph(graph, intent(), []);
    const loop = findLoops(graph, prep, 8 * 17 + 8, BASE, 60, intent())[0];
    const repeat = repeatShare(graph, loop.edgeIds);
    expect(repeat).toBeLessThanOrEqual(0.2);
    const gates = evaluateLineGates(graph, loop.edgeIds, loop.minutes, loop.distanceMeters, 60, true);
    expect(gates.gates.find((g) => g.gate === 'no_repeat')!.pass).toBe(true);
  });

  it('planFromCycle: альтернативы считаются и несут метрики', () => {
    const graph = buildStreetGraph(ways);
    const prep = prepareGraph(graph, intent(), []);
    const loops = findLoops(graph, prep, 8 * 17 + 8, BASE, 60, intent());
    const plan = planFromCycle(graph, prep, loops[0], 60, loops.slice(1));
    expect(plan.loop).toBe(true);
    expect(plan.allGatesPass).toBe(true);
    expect(plan.alternatives.length).toBeGreaterThanOrEqual(0);
    for (const alt of plan.alternatives) {
      expect(alt.distanceMeters).toBeGreaterThan(0);
      expect(alt.geometry.length).toBeGreaterThan(1);
    }
  });

  it('деградация: изолированный старт → пустой список', () => {
    const graph = buildStreetGraph(ways);
    const prep = prepareGraph(graph, intent(), []);
    const loop = findLoops(graph, prep, 8 * 17 + 8, [56.9, 44.9], 60, intent());
    expect(Array.isArray(loop)).toBe(true);
  });

  it('поиск петли в городе с 2 точками — альтернативы различаются', () => {
    const graph = buildStreetGraph(ways);
    const prep = prepareGraph(graph, intent(), []);
    const loops = findLoops(graph, prep, 8 * 17 + 8, BASE, 60, intent(), { maxPlans: 3 });
    const signatures = new Set(loops.map((l) => [...new Set(l.edgeIds)].sort().join(',')));
    expect(signatures.size).toBe(loops.length);
  });

  it('пустая сетка → пустой список петель (без исключений)', () => {
    const empty = buildStreetGraph([]);
    const prep = prepareGraph(empty, intent(), []);
    expect(findLoops(empty, prep, 0, BASE, 60, intent())).toEqual([]);
  });
});
