// src/lib/line/graph.ts
// Сборка графа улиц из OSM-сырья: way → сегменты (рёбра), узлы по координатам
// с округлением до ~0.1 м (~1e-6°). Граф неориентированный: каждое ребро
// хранится один раз, adjacency содержит id ребра с обоих концов.
// Чистый модуль: никакой сети.

import {
  EXCLUDED_HIGHWAY,
  WALKABLE_HIGHWAY,
  type LatLng,
  type LineEdge,
  type LineGraph,
  type LineNode,
  type LineWay,
} from './types';
import { polylineLength } from './internal/geo';

const WALKABLE_SET = new Set<string>(WALKABLE_HIGHWAY);

/** Ключ узла: координата, округлённая до 6 знаков (~0.11 м). */
export function nodeKey(point: LatLng): string {
  return `${point[0].toFixed(6)},${point[1].toFixed(6)}`;
}

/** Годится ли way для пешеходного графа. Allowlist (WALKABLE_HIGHWAY), а не
 *  только denylist: bridleway/corridor/elevator/unknown не пешие улицы —
 *  раньше они проскакивали в граф (найдено ревизором). */
export function isWalkableWay(way: LineWay): boolean {
  const highway = way.tags?.highway;
  if (!highway) return false;
  if (EXCLUDED_HIGHWAY.has(highway)) return false;
  if (!WALKABLE_SET.has(highway)) return false;
  // way без геометрии или из одной точки — не ребро
  return Array.isArray(way.geometry) && way.geometry.length >= 2;
}

/** Базовые поля ребра из тегов way. */
function edgePropsFromTags(tags: Record<string, string>): Pick<
  LineEdge,
  'highway' | 'tags' | 'name' | 'steps' | 'surface' | 'lit' | 'incline'
> {
  const highway = tags.highway ?? 'unknown';
  return {
    highway,
    tags,
    name: tags.name,
    steps: highway === 'steps',
    surface: tags.surface,
    // lit: 'yes' | 'no' | 'sunset-sunrise' | '24/7' — освещён если не 'no'
    lit: tags.lit === 'no' ? 'no' : tags.lit ? 'yes' : undefined,
    incline: tags.incline,
  };
}

/**
 * Строит граф из ways: каждый соседний сегмент way становится ребром.
 * Возвращает граф и индекс узлов. Пересечения путей без общей точки в OSM
 * (мостики, level) не склеиваются — это честно.
 */
export function buildStreetGraph(ways: LineWay[]): LineGraph {
  const nodes: LineNode[] = [];
  const edges: LineEdge[] = [];
  const adjacency: number[][] = [];
  const nodeByKey = new Map<string, number>();

  const nodeId = (point: LatLng): number => {
    const key = nodeKey(point);
    const existing = nodeByKey.get(key);
    if (existing !== undefined) return existing;
    const id = nodes.length;
    nodes.push({ id, point });
    adjacency.push([]);
    nodeByKey.set(key, id);
    return id;
  };

  for (const way of ways) {
    if (!isWalkableWay(way)) continue;
    const props = edgePropsFromTags(way.tags ?? {});
    for (let i = 0; i + 1 < way.geometry.length; i++) {
      const a = way.geometry[i];
      const b = way.geometry[i + 1];
      if (a[0] === b[0] && a[1] === b[1]) continue; // вырожденный сегмент
      const lengthMeters = polylineLength([a, b]);
      if (lengthMeters <= 0) continue;
      const from = nodeId(a);
      const to = nodeId(b);
      const id = edges.length;
      edges.push({
        id,
        from,
        to,
        lengthMeters,
        geometry: [a, b],
        ...props,
      });
      adjacency[from].push(id);
      adjacency[to].push(id);
    }
  }

  return { nodes, edges, adjacency };
}

/** Другой конец ребра. */
export function otherEnd(edge: LineEdge, node: number): number {
  return edge.from === node ? edge.to : edge.from;
}

/** Найти ближайший узел графа к точке. */
export function nearestNode(graph: LineGraph, point: LatLng): { node: number; distanceMeters: number } | null {
  if (graph.nodes.length === 0) return null;
  let bestId = 0;
  let bestDist = Infinity;
  // Простой линейный проход: граф ≤ ~20k узлов, вызов 1–2 раза на сборку.
  for (let i = 0; i < graph.nodes.length; i++) {
    const p = graph.nodes[i].point;
    const dLat = (p[0] - point[0]) * 111320;
    const dLng = (p[1] - point[1]) * 111320 * Math.cos((point[0] * Math.PI) / 180);
    const d = Math.sqrt(dLat * dLat + dLng * dLng);
    if (d < bestDist) {
      bestDist = d;
      bestId = i;
    }
  }
  return { node: bestId, distanceMeters: bestDist };
}

/** Точка, лежащая на определённой доле полилинии (для синтетических вейпоинтов). */
export function pointAlongPolyline(line: LatLng[], fraction: number): LatLng {
  if (line.length === 0) return [0, 0];
  if (line.length === 1) return line[0];
  const total = polylineLength(line);
  const target = Math.max(0, Math.min(1, fraction)) * total;
  let acc = 0;
  for (let i = 1; i < line.length; i++) {
    const seg = polylineLength([line[i - 1], line[i]]);
    if (acc + seg >= target) {
      const t = seg === 0 ? 0 : (target - acc) / seg;
      return [line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t];
    }
    acc += seg;
  }
  return line[line.length - 1];
}
