// src/lib/line/index.ts
// Публичный API движка «линия»: intent + город → LinePlan | LineError.
// Сеть только в overpass.ts (fetchLineOsmData); всё остальное — чистые модули.

import type { LatLng, LineGraph, LineIntent, LineNatureFeature, LinePlan, LineWay } from './types';
import { LineError } from './types';
import { buildStreetGraph, nearestNode } from './graph';
import { prepareGraph, findLoops, findPath, planFromCycle, planFromPath } from './route';
import { LINE_OVERPASS_MIRRORS, fetchLineOsmData, lineSearchRadiusMeters, type OverpassOptions } from './overpass';
import { haversineMeters } from './internal/geo';

export * from './types';
export { buildStreetGraph, nearestNode, isWalkableWay, nodeKey, pointAlongPolyline } from './graph';
export {
  prepareGraph,
  dijkstra,
  findLoops,
  findPath,
  planFromCycle,
  planFromPath,
  evaluateLineGates,
  repeatShare,
  sharesOf,
  geometryOfPath,
  joinPaths,
  loopCorners,
  waypointAt,
} from './route';
export {
  edgeCost,
  edgeMultiplier,
  edgeSpeedMetersPerMinute,
  noiseFactor,
  courtyardFactor,
  reliefFactor,
  computeEdgeNature,
  HIGHWAY_NOISE,
  HIGHWAY_COURTYARD,
  BASE_SPEED_KMH,
  PACE_MULTIPLIER,
} from './weights';
export {
  lineSearchRadiusMeters,
  streetsQuery,
  natureQuery,
  parseWays,
  parseNature,
  fetchLineOsmData,
  LINE_OVERPASS_MIRRORS,
} from './overpass';
export type { PreparedGraph, RouteSearch, ClosedCycle, PathResult } from './route';
export type { EdgeNature } from './weights';
export type { LineOsmData, OverpassOptions } from './overpass';

export interface BuildLineOptions {
  /** Данные OSM уже загружены (живые тесты/кэш) — сеть не трогаем. */
  ways?: LineWay[];
  nature?: LineNatureFeature[];
  /** Сеть-опции (зеркала, таймаут, fetch). */
  overpass?: OverpassOptions;
  /** Стартовый узел графа (если известен; иначе ближайший к start). */
  maxAlternatives?: number;
}

/**
 * Полный конвейер: намерение + координата старта → линия.
 * 1. Данные: переданные ways/nature или Overpass по радиусу бюджета.
 * 2. Граф + стоимости по осям.
 * 3. Петля (роза вейпоинтов, Dijkstra) или А→Б.
 * 4. Гейты, метрики, альтернативы.
 */
export async function buildLine(
  start: LatLng,
  intent: LineIntent,
  options: BuildLineOptions = {},
): Promise<LinePlan> {
  if (!Number.isFinite(intent.budgetMinutes) || intent.budgetMinutes < 10 || intent.budgetMinutes > 300) {
    throw new LineError('INVALID_INPUT', `budgetMinutes: 10..300, получено ${intent.budgetMinutes}`);
  }
  if (intent.form === 'a2b' && !intent.end) {
    throw new LineError('INVALID_INPUT', 'форма А→Б требует end');
  }

  const radius = lineSearchRadiusMeters(intent.budgetMinutes);
  let ways = options.ways;
  let nature = options.nature;
  if (!ways || !nature) {
    const fetched = await fetchLineOsmData(start, radius, options.overpass);
    ways = ways ?? fetched.ways;
    nature = nature ?? fetched.nature;
  }

  const graph = buildStreetGraph(ways);
  if (graph.edges.length === 0) {
    throw new LineError('EMPTY_GRAPH', 'Вокруг нет пешеходных улиц');
  }
  const prepared = prepareGraph(graph, intent, nature ?? []);

  if (intent.form === 'a2b' && intent.end) {
    // Граф ищем вокруг обоих концов: старт и финиш могут быть в километрах
    // друг от друга (в отличие от петли, где всё в радиусе бюджета).
    const spanRadius = Math.max(radius, Math.ceil(haversineMeters(start, intent.end) * 0.62) + 400);
    if (spanRadius > radius) {
      const span = await fetchLineOsmData(start, Math.min(spanRadius, 6000), options.overpass);
      ways = span.ways;
      nature = span.nature;
    }
    const a2bGraph = buildStreetGraph(ways);
    if (a2bGraph.edges.length === 0) throw new LineError('EMPTY_GRAPH', 'Вокруг нет пешеходных улиц');
    const a2bPrepared = prepareGraph(a2bGraph, intent, nature ?? []);
    const startHit = nearestNode(a2bGraph, start);
    const endHit = nearestNode(a2bGraph, intent.end);
    if (!startHit || !endHit) throw new LineError('NO_ROUTE', 'Нет узлов графа у концов');
    const path = findPath(a2bGraph, a2bPrepared, startHit.node, endHit.node);
    if (!path) throw new LineError('NO_ROUTE', 'Нет связного пути между концами');
    return planFromPath(a2bGraph, a2bPrepared, path, intent.budgetMinutes);
  }

  // Петля: старт → ближайший узел.
  const startHit = nearestNode(graph, start);
  if (!startHit) throw new LineError('NO_ROUTE', 'Нет узла графа у старта');
  const maxRadius = Math.max(350, radius * 0.95);
  const loops = findLoops(graph, prepared, startHit.node, start, intent.budgetMinutes, intent, {
    maxRadiusMeters: maxRadius,
    maxPlans: (options.maxAlternatives ?? 2) + 1,
  });
  if (loops.length === 0) throw new LineError('NO_ROUTE', 'Не удалось замкнуть петлю');

  return planFromCycle(graph, prepared, loops[0], intent.budgetMinutes, loops.slice(1));
}

export { LINE_OVERPASS_MIRRORS as OVERPASS_MIRRORS, fetchLineOsmData as fetchOsm };
