// src/lib/line/weights.ts
// Стоимость ребра графа по осям намерения (docs/PRODUCT.md «Формула прогулки»):
// время прохождения (длина / скорость темпа) × множитель среды. Множитель —
// произведение вкладов осей: тишина (шум классов дорог и трафика), дворовость,
// природа/вода (близость к зелени и воде), рельеф (уклон, лестницы), покрытие.
// Чистые функции, без сети.

import type { LineContext, LineEdge, LineGraph, LineIntent, LineNatureFeature } from './types';
import { distanceToArea } from './internal/geo';

/** Базовая скорость пешехода, км/ч. */
export const BASE_SPEED_KMH = 4.5;
/** Множители темпа. */
export const PACE_MULTIPLIER = { slow: 0.8, normal: 1, fast: 1.25 } as const;

/** «Шумность» класса дороги: 1 — тихо, >1 — шумно. */
export const HIGHWAY_NOISE: Record<string, number> = {
  primary: 4,
  secondary: 2.5,
  tertiary: 1.5,
  residential: 1.1,
  unclassified: 1.1,
  living_street: 0.9,
  pedestrian: 0.8,
  footway: 0.85,
  path: 0.9,
  service: 0.9,
  track: 1.15,
  cycleway: 1.0,
  steps: 1.15,
};

/** «Дворовость»: <1 — приятная домашняя улица, >1 — магистраль. */
export const HIGHWAY_COURTYARD: Record<string, number> = {
  service: 0.7,
  living_street: 0.75,
  residential: 0.85,
  pedestrian: 0.8,
  footway: 0.95,
  path: 1.0,
  primary: 3.0,
  secondary: 2.0,
  tertiary: 1.6,
  unclassified: 1.15,
  track: 1.1,
  cycleway: 1.0,
  steps: 1.0,
};

/** Покрытие: неровное/грунт — чуть дороже. */
const ROUGH_SURFACE = new Set([
  'cobblestone',
  'sett',
  'gravel',
  'ground',
  'dirt',
  'grass',
  'unpaved',
  'pebblestone',
  'compacted',
]);

/** Радиус близости к зелени/воде, м. */
export const NATURE_NEAR_M = 120;

export interface EdgeNature {
  nearWater: boolean;
  nearGreen: boolean;
}

export function edgeSpeedMetersPerMinute(intent: Pick<LineIntent, 'pace'>): number {
  return (BASE_SPEED_KMH * PACE_MULTIPLIER[intent.pace] * 1000) / 60;
}

/** Множитель шума ребра: класс дороги + полосы + скорость. */
export function noiseFactor(edge: LineEdge): number {
  let f = HIGHWAY_NOISE[edge.highway] ?? 1;
  const lanes = Number(edge.tags.lanes);
  if (Number.isFinite(lanes) && lanes >= 4) f *= 1.4;
  else if (Number.isFinite(lanes) && lanes >= 3) f *= 1.15;
  const maxspeed = Number(String(edge.tags.maxspeed ?? '').replace(/[^\d]/g, ''));
  if (Number.isFinite(maxspeed) && maxspeed >= 60) f *= 1.5;
  else if (Number.isFinite(maxspeed) && maxspeed >= 40) f *= 1.2;
  return f;
}

/** Множитель дворовости ребра. */
export function courtyardFactor(edge: LineEdge): number {
  return HIGHWAY_COURTYARD[edge.highway] ?? 1;
}

/** Множитель рельефа по оси relief. */
export function reliefFactor(edge: LineEdge, relief: LineIntent['relief']): number {
  if (relief === 'any') {
    // Базовое правило (PRODUCT.md): ступени — неудобно, лёгкий штраф даже без оси.
    return edge.steps ? 1.3 : 1;
  }
  const incline = String(edge.incline ?? '').toLowerCase();
  const up = incline === 'up' || (Number.parseFloat(incline) || 0) > 0;
  const down = incline === 'down' || (Number.parseFloat(incline) || 0) < 0;
  // Числовой уклон: считаем крутизну как |процент|/10
  const pct = Math.abs(Number.parseFloat(incline) || 0);
  const slope = Number.isFinite(pct) && pct > 0 ? Math.min(3, pct / 10) : 0;
  if (relief === 'flat') {
    let f = 1;
    if (edge.steps) f *= 1.6;
    if (up) f *= 1 + 1.5 * Math.max(slope, 0.5);
    if (down) f *= 1.1;
    return f;
  }
  // relief === 'climb': наоборот, подъёмы и лестницы дешевле
  let f = 1;
  if (edge.steps) f *= 0.8;
  if (up) f *= 1 - 0.4 * Math.max(slope, 0.5);
  if (down) f *= 1.3;
  return Math.max(0.5, f);
}

/**
 * Итоговый множитель стоимости ребра по намерению. 0 — ребро нежелательно
 * до полной непригодности не доходит (минимум 0.35): линия должна быть
 * связной, а не исчезать.
 *
 * Базовый шум (quiet=0) не равен нулю: PRODUCT.md — «магистрали и шумные
 * проспекты — дорого» по умолчанию, а не только по оси тишины. Базовый
 * коэффициент 0.5: silent-предпочтение усиливается осью quiet до 1.0.
 */
export function edgeMultiplier(
  edge: LineEdge,
  intent: Pick<LineIntent, 'quiet' | 'courtyard' | 'nature' | 'relief'>,
  nature: EdgeNature = { nearWater: false, nearGreen: false },
  context?: LineContext,
): number {
  let factor = 1;

  const quietEff = Math.max(intent.quiet, 0.5);
  {
    const noise = noiseFactor(edge);
    // >1 (шумно) — дорожает до noise; <1 (тихо) — чуть дешевеет
    factor *= noise >= 1 ? 1 + quietEff * (noise - 1) : 1 - quietEff * (1 - noise) * 0.7;
  }

  if (intent.courtyard > 0) {
    const cy = courtyardFactor(edge);
    factor *= cy >= 1 ? 1 + intent.courtyard * (cy - 1) * 0.7 : 1 - intent.courtyard * (1 - cy) * 0.8;
  }

  if (intent.nature > 0) {
    let natureFactor = 1.15; // без природы — лёгкий штраф
    if (nature.nearWater) natureFactor = 0.55; // вода ценнее зелени
    else if (nature.nearGreen) natureFactor = 0.7;
    factor *= 1 - intent.nature * (1 - natureFactor);
  }

  // Контекст — поправка, не ось (docs/PRODUCT.md): вечером освещённые улицы
  // дешевле, в дождь крытые/под навесом, в жару зелень. Данные OSM есть не
  // везде — нет тега, нет поправки (честная деградация).
  if (context) {
    if (context.dark && edge.lit === 'no') factor *= 1.35;
    if (context.dark && edge.lit === 'yes') factor *= 0.9;
    if (context.raining) {
      const covered = edge.tags.covered === 'yes' || edge.tags.tunnel === 'yes' || edge.tags.indoor === 'yes';
      factor *= covered ? 0.75 : 1.1;
    }
    if (context.hot) factor *= nature.nearGreen || nature.nearWater ? 0.85 : 1.1;
  }

  if (edge.surface && ROUGH_SURFACE.has(edge.surface)) factor *= 1.12;

  factor *= reliefFactor(edge, intent.relief);

  return Math.max(0.35, factor);
}

/**
 * Стоимость ребра в «минутах эквивалента»: реальное время × множитель.
 * Dijkstra минимизирует именно стоимость; реальное время считается отдельно.
 */
export function edgeCost(
  edge: LineEdge,
  intent: Pick<LineIntent, 'pace' | 'quiet' | 'courtyard' | 'nature' | 'relief'>,
  nature?: EdgeNature,
  context?: LineContext,
): { cost: number; minutes: number } {
  const minutes = edge.lengthMeters / edgeSpeedMetersPerMinute(intent);
  return { cost: minutes * edgeMultiplier(edge, intent, nature, context), minutes };
}

// --- Природа: близость рёбер к зелени/воде -----------------------------------

interface FeatureBox {
  kind: 'green' | 'water';
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
  geometry: LineNatureFeature['geometry'];
}

function boxOf(feature: LineNatureFeature): FeatureBox {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const [lat, lng] of feature.geometry) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
  }
  return { kind: feature.kind, minLat, maxLat, minLng, maxLng, geometry: feature.geometry };
}

/** ±градусы для радиуса (с запасом на широту). */
function degPad(radiusMeters: number, lat: number): { dLat: number; dLng: number } {
  const dLat = radiusMeters / 111320;
  const dLng = radiusMeters / (111320 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  return { dLat, dLng };
}

/**
 * Для каждого ребра графа: близко ли к зелени/воде (в пределах NATURE_NEAR_M).
 * Пространственный индекс: фичи биннятся в сетку ~250 м по расширенному bbox,
 * ребро смотрит только бакет своей середины. Раньше был вложенный цикл
 * edges × nature (71k × 3.2k ≈ 230M проверок, 3.7 с на 4-часовом графе).
 */
export function computeEdgeNature(graph: LineGraph, nature: LineNatureFeature[]): EdgeNature[] {
  const CELL_DEG = 0.0025; // ~278 м по широте, ~155 м по долготе на 56° — > 2×NATURE_NEAR_M
  type Indexed = { box: FeatureBox };
  const buckets = new Map<string, Indexed[]>();
  const globalEntries: Indexed[] = [];

  for (const feature of nature) {
    const box = boxOf(feature);
    const pad = degPad(NATURE_NEAR_M, (box.minLat + box.maxLat) / 2);
    const entry: Indexed = { box };
    const lat0 = Math.floor((box.minLat - pad.dLat) / CELL_DEG);
    const lat1 = Math.floor((box.maxLat + pad.dLat) / CELL_DEG);
    const lng0 = Math.floor((box.minLng - pad.dLng) / CELL_DEG);
    const lng1 = Math.floor((box.maxLng + pad.dLng) / CELL_DEG);
    // Защита от гигантских bbox (река через весь город) — кап ячеек,
    // такие фичи проверяются всегда.
    const cells = (lat1 - lat0 + 1) * (lng1 - lng0 + 1);
    if (cells > 400) {
      globalEntries.push(entry);
      continue;
    }
    for (let i = lat0; i <= lat1; i++) {
      for (let j = lng0; j <= lng1; j++) {
        const k = `${i},${j}`;
        const list = buckets.get(k) ?? [];
        list.push(entry);
        buckets.set(k, list);
      }
    }
  }

  const flags: EdgeNature[] = new Array(graph.edges.length);
  for (const edge of graph.edges) {
    const a = edge.geometry[0];
    const b = edge.geometry[edge.geometry.length - 1];
    const mid: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const pad = degPad(NATURE_NEAR_M, mid[0]);
    const result: EdgeNature = { nearWater: false, nearGreen: false };

    // Фича расширена своим pad при индексации; mid, лежащий в пределах
    // NATURE_NEAR_M от фичи, гарантированно попал в бакет(mid) — достаточно
    // его одного, плюс «глобальные» гиганты.
    const local = buckets.get(
      `${Math.floor(mid[0] / CELL_DEG)},${Math.floor(mid[1] / CELL_DEG)}`,
    );
    const check = (entry: Indexed): void => {
      const box = entry.box;
      if (
        mid[0] < box.minLat - pad.dLat ||
        mid[0] > box.maxLat + pad.dLat ||
        mid[1] < box.minLng - pad.dLng ||
        mid[1] > box.maxLng + pad.dLng
      ) {
        return;
      }
      const d = distanceToArea(mid, box.geometry);
      if (d <= NATURE_NEAR_M) {
        if (box.kind === 'water') result.nearWater = true;
        else result.nearGreen = true;
      }
    };
    if (local) {
      for (const entry of local) {
        if (result.nearWater && result.nearGreen) break;
        check(entry);
      }
    }
    if (!(result.nearWater && result.nearGreen)) {
      for (const entry of globalEntries) {
        if (result.nearWater && result.nearGreen) break;
        check(entry);
      }
    }
    flags[edge.id] = result;
  }

  return flags;
}
