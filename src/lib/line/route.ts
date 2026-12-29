// src/lib/line/route.ts
// Маршрутизация по графу улиц: Dijkstra по стоимости, петля через розу
// вейпоинтов, А→Б. Детерминирован (порядок соседей = порядок входа рёбер).
// Чистый модуль, без сети и таймеров.

import type {
  LatLng,
  LineContext,
  LineEdge,
  LineGate,
  LineGraph,
  LineIntent,
  LineNatureFeature,
  LinePlan,
} from './types';
import { LineError } from './types';
import {
  angleDistance,
  azimuthRad,
  haversineMeters,
  localProjection,
  normalizeAngle,
  polylineLength,
} from './internal/geo';
import {
  computeEdgeNature,
  edgeCost,
  edgeSpeedMetersPerMinute,
  noiseFactor,
  type EdgeNature,
} from './weights';

export interface RouteSearch {
  /** Id рёбер в порядке прохода. */
  edgeIds: number[];
  /** Id узлов от start до end (включительно). */
  nodeIds: number[];
  /** Суммарная стоимость (минуты эквивалента). */
  cost: number;
  /** Суммарное реальное время, минуты. */
  minutes: number;
  distanceMeters: number;
}

// --- Бинарная куча для Dijkstra --------------------------------------------------

class MinHeap {
  private keys: number[] = [];
  private values: number[] = [];

  get size(): number {
    return this.keys.length;
  }

  push(key: number, value: number): void {
    this.keys.push(key);
    this.values.push(value);
    let i = this.keys.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p] <= this.keys[i]) break;
      [this.keys[p], this.keys[i]] = [this.keys[i], this.keys[p]];
      [this.values[p], this.values[i]] = [this.values[i], this.values[p]];
      i = p;
    }
  }

  pop(): { key: number; value: number } | null {
    if (this.keys.length === 0) return null;
    const top = { key: this.keys[0], value: this.values[0] };
    const lastKey = this.keys.pop()!;
    const lastValue = this.values.pop()!;
    if (this.keys.length > 0) {
      this.keys[0] = lastKey;
      this.values[0] = lastValue;
      let i = 0;
      const n = this.keys.length;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < n && this.keys[l] < this.keys[m]) m = l;
        if (r < n && this.keys[r] < this.keys[m]) m = r;
        if (m === i) break;
        [this.keys[m], this.keys[i]] = [this.keys[i], this.keys[m]];
        [this.values[m], this.values[i]] = [this.values[i], this.values[m]];
        i = m;
      }
    }
    return top;
  }
}

/** Угол между направлением входа в узел (inEdge → node) и выхода (node → outEdge), градусы 0..180. */
function turnAngleDeg(graph: LineGraph, inEdge: number, outEdge: number, node: number): number {
  const eIn = graph.edges[inEdge];
  const eOut = graph.edges[outEdge];
  const inPts = eIn.from === node ? [...eIn.geometry].reverse() : eIn.geometry;
  const outPts = eOut.from === node ? eOut.geometry : [...eOut.geometry].reverse();
  const a = inPts[inPts.length - 2] ?? inPts[0];
  const b = inPts[inPts.length - 1];
  const c = outPts[0];
  const d = outPts[1] ?? outPts[0];
  if (!a || !b || !c || !d) return 0;
  const proj = localProjection(b);
  const p0 = proj.toMeters(a);
  const p1 = proj.toMeters(b);
  const p2 = proj.toMeters(d);
  const v1x = p1.x - p0.x;
  const v1y = p1.y - p0.y;
  const v2x = p2.x - p1.x;
  const v2y = p2.y - p1.y;
  const n1 = Math.hypot(v1x, v1y);
  const n2 = Math.hypot(v2x, v2y);
  if (n1 === 0 || n2 === 0) return 0;
  const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (n1 * n2)));
  return (Math.acos(cos) * 180) / Math.PI;
}

/** Dijkstra по графу с заданными стоимостями рёбер. */
export function dijkstra(
  graph: LineGraph,
  startNode: number,
  targetNode: number,
  edgeCosts: number[],
  edgeMinutes: number[],
  /** Опциональная допустимая эвристика (A*): нижняя оценка стоимости от узла
   *  до цели. near-ноль = обычный Dijkstra. */
  heuristic?: (node: number) => number,
  /** Штраф за резкий поворот в узле, минут эквивалента (добавляется к стоимости
   *  ребра при угле > 50°). Убирает «зубцы» пилы по переулкам. */
  turnPenaltyMinutes = 0,
): RouteSearch | null {
  const n = graph.nodes.length;
  const dist = new Float64Array(n).fill(Infinity);
  const prevNode = new Int32Array(n).fill(-1);
  const prevEdge = new Int32Array(n).fill(-1);
  const heap = new MinHeap();
  dist[startNode] = 0;
  heap.push(heuristic ? heuristic(startNode) : 0, startNode);

  while (heap.size > 0) {
    const top = heap.pop()!;
    const node = top.value;
    const d = dist[node];
    if (top.key > d + (heuristic ? heuristic(node) : 0) + 1e-12) continue;
    if (node === targetNode) break;
    const inEdge = prevEdge[node];
    for (const edgeId of graph.adjacency[node]) {
      const edge = graph.edges[edgeId];
      const next = edge.from === node ? edge.to : edge.from;
      let turn = 0;
      if (turnPenaltyMinutes > 0 && inEdge >= 0) {
        const angle = turnAngleDeg(graph, inEdge, edgeId, node);
        if (angle > 50) turn = turnPenaltyMinutes * Math.min(2, angle / 90);
      }
      const nd = d + edgeCosts[edgeId] + turn;
      if (nd < dist[next]) {
        dist[next] = nd;
        prevNode[next] = node;
        prevEdge[next] = edgeId;
        heap.push(nd + (heuristic ? heuristic(next) : 0), next);
      }
    }
  }

  if (!Number.isFinite(dist[targetNode])) return null;

  const edgeIds: number[] = [];
  const nodeIds: number[] = [];
  let cur = targetNode;
  while (cur !== -1) {
    nodeIds.push(cur);
    if (cur === startNode) break;
    const e = prevEdge[cur];
    if (e < 0) return null;
    edgeIds.push(e);
    cur = prevNode[cur];
  }
  edgeIds.reverse();
  nodeIds.reverse();

  let cost = 0;
  let minutes = 0;
  let distance = 0;
  for (const id of edgeIds) {
    cost += edgeCosts[id];
    minutes += edgeMinutes[id];
    distance += graph.edges[id].lengthMeters;
  }
  return { edgeIds, nodeIds, cost, minutes, distanceMeters: distance };
}

/** Геометрия по списку рёбер и узлов (с корректным направлением каждого ребра). */
export function geometryOfPath(graph: LineGraph, search: RouteSearch): LatLng[] {
  const points: LatLng[] = [];
  for (let i = 0; i < search.edgeIds.length; i++) {
    const edge = graph.edges[search.edgeIds[i]];
    const fromNode = search.nodeIds[i];
    const seg = edge.from === fromNode ? edge.geometry : [...edge.geometry].reverse();
    if (points.length === 0) points.push(...seg);
    else points.push(...seg.slice(1));
  }
  return points;
}

/** Слияние двух путей (start→via и via→start), соединение без дубля точки стыка. */
export function joinPaths(a: LatLng[], b: LatLng[]): LatLng[] {
  if (a.length === 0) return b.slice();
  if (b.length === 0) return a.slice();
  return [...a, ...b.slice(1)];
}

/** Штраф за резкий поворот (>50°) в узле, минут эквивалента. */
export const TURN_PENALTY_MIN = 0.35;

// --- Подготовка стоимостей -----------------------------------------------------

export interface PreparedGraph {
  costs: number[];
  minutes: number[];
  nature: EdgeNature[];
  /** Мин. стоимость на метр по всем рёбрам — нижняя оценка для A*-эвристики
   *  (стоимость пути ≥ minCostPerMeter × длина пути ≥ minCostPerMeter × прямая). */
  minCostPerMeter?: number;
}

export function prepareGraph(
  graph: LineGraph,
  intent: Pick<LineIntent, 'pace' | 'quiet' | 'courtyard' | 'nature' | 'relief'>,
  natureFeatures: LineNatureFeature[],
  context?: LineContext,
): PreparedGraph {
  const nature = computeEdgeNature(graph, natureFeatures);
  const costs: number[] = new Array(graph.edges.length);
  const minutes: number[] = new Array(graph.edges.length);
  let minCostPerMeter = Infinity;
  for (const edge of graph.edges) {
    const { cost, minutes: m } = edgeCost(edge, intent, nature[edge.id], context);
    costs[edge.id] = cost;
    minutes[edge.id] = m;
    if (edge.lengthMeters > 0) {
      const perMeter = cost / edge.lengthMeters;
      if (perMeter < minCostPerMeter) minCostPerMeter = perMeter;
    }
  }
  return {
    costs,
    minutes,
    nature,
    minCostPerMeter: Number.isFinite(minCostPerMeter) ? minCostPerMeter : 0,
  };
}

// --- Петля -----------------------------------------------------------------------

/** Число вейпоинтов-вершин розы по бюджету: 3 для ≤40 мин, 4 для >40. */
export function loopCorners(budgetMinutes: number): number {
  return budgetMinutes <= 40 ? 3 : 4;
}

export interface LoopWaypoint {
  point: LatLng;
  /** Узел графа, ближайший к вейпоинту (null — граф не покрывает точку). */
  node: number | null;
}

/** Вейпоинт на радиусе R в азимуте angle (от центра), с привязкой к графу. */
export function waypointAt(
  center: LatLng,
  radiusMeters: number,
  angle: number,
  project: ReturnType<typeof localProjection>,
  graph: LineGraph,
  nearest: (p: LatLng) => { node: number; distanceMeters: number } | null,
): LoopWaypoint {
  const p = project.fromMeters({ x: Math.sin(angle) * radiusMeters, y: Math.cos(angle) * radiusMeters });
  const hit = nearest(p);
  return { point: hit ? graph.nodes[hit.node].point : p, node: hit ? hit.node : null };
}

export interface ClosedCycle {
  /** Геометрия петли (замкнута: последняя точка = старт). */
  geometry: LatLng[];
  edgeIds: number[];
  cost: number;
  minutes: number;
  distanceMeters: number;
}

interface CycleCandidate {
  cycle: ClosedCycle;
  /** Средняя стоимость на метр — качество маршрута (меньше — приятнее). */
  quality: number;
  signature: string;
  snappedAngles: number[];
}

function cycleSignature(edgeIds: number[]): string {
  return [...new Set(edgeIds)].sort((a, b) => a - b).join(',');
}

/**
 * Поиск петли от узла startNode через розу: K вершин на радиусе R, поворот
 * 0/30/60°; каждый вариант = кратчайшие пути старт→в1→…→вK→старт.
 * Возвращает до maxPlans различных (по составу рёбер) петель.
 */
export function findLoops(
  graph: LineGraph,
  prepared: PreparedGraph,
  startNode: number,
  center: LatLng,
  budgetMinutes: number,
  intent: Pick<LineIntent, 'pace' | 'quiet' | 'courtyard' | 'nature' | 'relief'>,
  options: { maxRadiusMeters?: number; maxPlans?: number } = {},
): ClosedCycle[] {
  const speed = edgeSpeedMetersPerMinute(intent);
  const desiredCost = budgetMinutes; // стоимость в минутах эквивалента
  // Бюджет до 10 часов: радиус петли растёт с бюджетом до 4.5 км (потолок
  // Overpass-данных и LINE_MAX_RADIUS_M), сверх — петля повторяет улицы.
  const rad = Math.min(options.maxRadiusMeters ?? 4500, Math.max(250, (desiredCost * speed) / (2 * Math.PI)) * 1.25);
  const project = localProjection(center);
  const corners = loopCorners(budgetMinutes);
  const maxPlans = options.maxPlans ?? 3;
  // Пустой граф / нет стартового узла — петель нет.
  if (graph.nodes.length === 0 || !graph.adjacency[startNode]) return [];

  const nearestLocal = (p: LatLng): { node: number; distanceMeters: number } | null => {
    // ближайший узел с кэшем по ключу
    const key = p[0].toFixed(5) + ',' + p[1].toFixed(5);
    const cached = nearestCache.get(key);
    if (cached) return cached;
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < graph.nodes.length; i++) {
      // Только узлы компоненты старта: за рекой/у обрыва ближайший узел может
      // быть отрезан → Dijkstra вернёт null и вариант бракуется.
      if (!reachable.has(i)) continue;
      const q = graph.nodes[i].point;
      const dLat = (q[0] - p[0]) * 111320;
      const dLng = (q[1] - p[1]) * 111320 * Math.cos((center[0] * Math.PI) / 180);
      const d = Math.sqrt(dLat * dLat + dLng * dLng);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    const res = best >= 0 ? { node: best, distanceMeters: bestD } : null;
    nearestCache.set(key, res);
    return res;
  };
  const nearestCache = new Map<string, { node: number; distanceMeters: number } | null>();
  // Компонента связности старта: вейпоинты берём только из неё.
  const reachable = new Set<number>();
  {
    const stack = [startNode];
    reachable.add(startNode);
    while (stack.length) {
      const n = stack.pop()!;
      for (const eid of graph.adjacency[n]) {
        const other = graph.edges[eid].from === n ? graph.edges[eid].to : graph.edges[eid].from;
        if (!reachable.has(other)) {
          reachable.add(other);
          stack.push(other);
        }
      }
    }
  }

  // Кандидаты вариантов: радиус сетки = доля бюджета; частота шага даёт
  // шанс попасть в коридор 0.85..1.15 с первого перебора.
  const rotations = [0, (30 * Math.PI) / 180, (60 * Math.PI) / 180];
  const radiusFactors = [0.55, 0.7, 0.85, 1.0, 1.15, 1.3, 1.5];
  const seen = new Map<string, CycleCandidate>();

  for (const radiusFactor of radiusFactors) {
    for (const rotation of rotations) {
      // radiusFactor до 1.5 не должен выходить за радиус графа/Overpass.
      const radius = Math.min(options.maxRadiusMeters ?? 4500, rad * radiusFactor);
      const angles: number[] = [];
      for (let i = 0; i < corners; i++) angles.push(normalizeAngle(rotation + (i * 2 * Math.PI) / corners));
      // Вейпоинты в порядке обхода по часовой стрелке от севера
      angles.sort((a, b) => a - b);

      const waypoints: LoopWaypoint[] = [];
      for (const angle of angles) {
        const wp = waypointAt(center, radius, angle, project, graph, nearestLocal);
        if (wp.node === null) continue;
        if (wp.node === startNode) continue;
        waypoints.push(wp);
      }
      if (waypoints.length < 2) continue;

      // Пути между последовательными узлами.
      const chain = [startNode, ...waypoints.map((w) => w.node as number), startNode];
      const paths: RouteSearch[] = [];
      let chainOk = true;
      // Уже пройденные рёбра штрафуются на следующих ногах: без этого
      // «лепесток» старт→в1 и обратный вK→старт идут по одной улице
      // (на сетке — тот же проход туда-обратно).
      const usedCount = new Map<number, number>();
      // A*: допустимая эвристика — прямая до цели × minCostPerMeter (нижняя
      // оценка стоимости любого пути; множители могут быть <1, поэтому просто
      // время/скорость переоценивало бы). На 4-часовом графе A* режет работу.
      const perMeter = prepared.minCostPerMeter ?? 0;
      let legTarget: LatLng = center;
      const heuristic = (node: number): number =>
        perMeter > 0 ? haversineMeters(graph.nodes[node].point, legTarget) * perMeter : 0;
      for (let i = 0; i + 1 < chain.length; i++) {
        legTarget = graph.nodes[chain[i + 1]].point;
        const legCosts =
          usedCount.size === 0
            ? prepared.costs
            : prepared.costs.map((c, id) => (usedCount.has(id) ? c * (3 + usedCount.get(id)!) : c));
        const p = dijkstra(graph, chain[i], chain[i + 1], legCosts, prepared.minutes, heuristic, TURN_PENALTY_MIN);
        if (!p) {
          chainOk = false;
          break;
        }
        for (const id of p.edgeIds) usedCount.set(id, (usedCount.get(id) ?? 0) + 1);
        paths.push(p);
      }
      if (!chainOk) continue;

      const edgeIds: number[] = [];
      let cost = 0;
      let minutes = 0;
      let distance = 0;
      const geo: LatLng[] = [];
      for (const p of paths) {
        edgeIds.push(...p.edgeIds);
        cost += p.cost;
        minutes += p.minutes;
        distance += p.distanceMeters;
        const seg = geometryOfPath(graph, p);
        if (geo.length === 0) geo.push(...seg);
        else geo.push(...seg.slice(1));
      }
      // Замыкание: последняя точка = первая (петля)
      if (geo.length > 0) {
        const [s, e] = [geo[0], geo[geo.length - 1]];
        if (haversineMeters(s, e) > 0.5) geo.push(s);
      }
      if (distance < 300) continue;

      const signature = cycleSignature(edgeIds);
      if (seen.has(signature)) continue;

      const quality = cost / Math.max(1, distance);
      seen.set(signature, {
        cycle: { geometry: geo, edgeIds, cost, minutes, distanceMeters: distance },
        quality,
        signature,
        snappedAngles: angles,
      });
    }
  }

  const candidates = [...seen.values()].sort(
    (a, b) => a.cycle.minutes - b.cycle.minutes,
  );

  // Гейт бюджета важнее всего: кандидат вне коридора [0.85, 1.15]·B
  // штрафуется сильно, внутри — выбираем ближайшего к бюджету и «приятного»
  // (низкая стоимость на метр) и без повторов улиц.
  //
  // Раньше quality = cost/distance (~0.009–0.015) сравнивался с 1 — член
  // вырождался в константу −9.9, и «приятность» не влияла на выбор (гид:
  // проиграл вариант с 85.6% зелени). Нормируем на нейтральную цену
  // (1 / скорость), тогда quality/neutral = 1 для «обычной» улицы.
  const neutralQuality = 1 / edgeSpeedMetersPerMinute(intent);
  const score = (c: CycleCandidate): number => {
    const dev = Math.abs(c.cycle.minutes - budgetMinutes);
    const inCorridor = c.cycle.minutes >= budgetMinutes * 0.85 && c.cycle.minutes <= budgetMinutes * 1.15;
    const rep = repeatShare(graph, c.cycle.edgeIds);
    const repeatPenalty = rep <= 0.2 ? 0 : (rep - 0.2) * 200;
    const pleasant = (c.quality / neutralQuality - 1) * 25;
    return (inCorridor ? 0 : 1000 + dev * 10) + dev * 0.5 + pleasant + repeatPenalty;
  };
  candidates.sort((a, b) => score(a) - score(b));
  return candidates.slice(0, maxPlans).map((c) => c.cycle);
}

// --- А→Б -------------------------------------------------------------------------

export interface PathResult {
  geometry: LatLng[];
  edgeIds: number[];
  minutes: number;
  distanceMeters: number;
  cost: number;
}

/** Кратчайший по стоимости путь между двумя точками (с привязкой к графу). */
export function findPath(
  graph: LineGraph,
  prepared: PreparedGraph,
  startNode: number,
  endNode: number,
): PathResult | null {
  // A* и на длинных А→Б: допустимая эвристика = прямая до цели × минимальная
  // стоимость на метр (minCostPerMeter из prepareGraph). Без неё 7-км путь
  // в 15-км графе перебирал весь граф (ревизор: А→Б 6.4 с).
  const perMeter = prepared.minCostPerMeter ?? 0;
  const target = graph.nodes[endNode]?.point;
  const heuristic =
    target && perMeter > 0
      ? (node: number): number => {
          const p = graph.nodes[node]?.point;
          if (!p) return 0;
          const dLat = (p[0] - target[0]) * 111320;
          const dLng = (p[1] - target[1]) * 111320 * Math.cos((target[0] * Math.PI) / 180);
          return Math.hypot(dLat, dLng) * perMeter;
        }
      : undefined;
  const search = dijkstra(graph, startNode, endNode, prepared.costs, prepared.minutes, heuristic, TURN_PENALTY_MIN);
  if (!search) return null;
  return {
    geometry: geometryOfPath(graph, search),
    edgeIds: search.edgeIds,
    minutes: search.minutes,
    distanceMeters: search.distanceMeters,
    cost: search.cost,
  };
}

// --- Гейты и план ---------------------------------------------------------------

/** Доля ЛИШНИХ метров по повторно пройденным рёбрам (repeated/total).
 *  Раньше считалась вся длина повторных рёбер дважды и завышала процент. */
export function repeatShare(graph: LineGraph, edgeIds: number[]): number {
  if (edgeIds.length === 0) return 0;
  const counts = new Map<number, number>();
  for (const id of edgeIds) counts.set(id, (counts.get(id) ?? 0) + 1);
  let repeated = 0;
  let total = 0;
  for (const id of edgeIds) {
    total += graph.edges[id].lengthMeters;
    const c = counts.get(id) ?? 0;
    if (c > 1) repeated += (c - 1) * graph.edges[id].lengthMeters;
  }
  return total === 0 ? 0 : repeated / total;
}

export function evaluateLineGates(
  graph: LineGraph,
  edgeIds: number[],
  minutes: number,
  distanceMeters: number,
  budgetMinutes: number,
  loop: boolean,
): { gates: LineGate[]; allGatesPass: boolean } {
  const gates: LineGate[] = [];
  // У А→Б длину задают концы, а не бюджет: недобор — норма, перебор — вопрос.
  const within = loop
    ? minutes >= budgetMinutes * 0.85 && minutes <= budgetMinutes * 1.15
    : minutes <= budgetMinutes * 1.15;
  gates.push({
    gate: 'budget',
    pass: within,
    detail: `${minutes.toFixed(0)} из ${budgetMinutes} мин`,
  });
  if (loop) {
    const repeat = repeatShare(graph, edgeIds);
    gates.push({
      gate: 'no_repeat',
      pass: repeat <= 0.2,
      detail: `повтор улиц ${(repeat * 100).toFixed(0)}%`,
    });
  }
  gates.push({
    gate: 'length',
    pass: distanceMeters >= 300,
    detail: `${Math.round(distanceMeters)} м`,
  });
  return { gates, allGatesPass: gates.every((g) => g.pass) };
}

/** Доли природы и тихих улиц по рёбрам. */
export function sharesOf(
  graph: LineGraph,
  edgeIds: number[],
  nature: EdgeNature[],
): { natureShare: number; quietShare: number } {
  let total = 0;
  let natureLen = 0;
  let quietLen = 0;
  // quietShare — доля тихих улиц: ступени/трек не «тихие» (гид: 99% тишины
  // при 14% лестниц). Считаем по noiseFactor < 1.2, а не по списку классов.
  for (const id of edgeIds) {
    const edge = graph.edges[id];
    total += edge.lengthMeters;
    if (nature[id]?.nearGreen || nature[id]?.nearWater) natureLen += edge.lengthMeters;
    if (noiseFactor(edge) < 1.2) quietLen += edge.lengthMeters;
  }
  return {
    natureShare: total === 0 ? 0 : natureLen / total,
    quietShare: total === 0 ? 0 : quietLen / total,
  };
}

/** Собирает LinePlan из цикла петли (или пути А→Б) и альтернатив. */
export function planFromCycle(
  graph: LineGraph,
  prepared: PreparedGraph,
  cycle: ClosedCycle,
  budgetMinutes: number,
  alternatives: ClosedCycle[] = [],
): LinePlan {
  const { gates, allGatesPass } = evaluateLineGates(
    graph,
    cycle.edgeIds,
    cycle.minutes,
    cycle.distanceMeters,
    budgetMinutes,
    true,
  );
  const shares = sharesOf(graph, cycle.edgeIds, prepared.nature);
  return {
    geometry: cycle.geometry,
    distanceMeters: cycle.distanceMeters,
    durationMinutes: cycle.minutes,
    loop: true,
    gates,
    allGatesPass,
    natureShare: shares.natureShare,
    quietShare: shares.quietShare,
    alternatives: alternatives.map((alt) => {
      const altGates = evaluateLineGates(graph, alt.edgeIds, alt.minutes, alt.distanceMeters, budgetMinutes, true);
      const altShares = sharesOf(graph, alt.edgeIds, prepared.nature);
      return {
        geometry: alt.geometry,
        distanceMeters: alt.distanceMeters,
        durationMinutes: alt.minutes,
        loop: true,
        gates: altGates.gates,
        allGatesPass: altGates.allGatesPass,
        natureShare: altShares.natureShare,
        quietShare: altShares.quietShare,
        alternatives: [],
      };
    }),
  };
}

export function planFromPath(
  graph: LineGraph,
  prepared: PreparedGraph,
  path: PathResult,
  budgetMinutes: number,
  targetEnd?: LatLng,
): LinePlan {
  const shares = sharesOf(graph, path.edgeIds, prepared.nature);
  const { gates, allGatesPass } = evaluateLineGates(
    graph,
    path.edgeIds,
    path.minutes,
    path.distanceMeters,
    budgetMinutes,
    false,
  );
  // Гейт прибытия: линия А→Б обязана закончиться у цели (≤100 м), а не на
  // границе графа за километр до неё (найдено гидом: endSnap 993 м, а гейты PASS).
  if (targetEnd && path.geometry.length > 0) {
    const last = path.geometry[path.geometry.length - 1];
    const arrivalMeters = haversineMeters(last, targetEnd);
    gates.push({
      gate: 'arrival',
      pass: arrivalMeters <= 100,
      detail: `до цели ${Math.round(arrivalMeters)} м`,
    });
  }
  return {
    geometry: path.geometry,
    distanceMeters: path.distanceMeters,
    durationMinutes: path.minutes,
    loop: false,
    gates,
    allGatesPass: gates.every((g) => g.pass),
    natureShare: shares.natureShare,
    quietShare: shares.quietShare,
    alternatives: [],
  };
}

export { LineError };
