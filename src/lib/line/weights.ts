// src/lib/line/weights.ts
// Стоимость ребра графа по осям намерения (docs/PRODUCT.md «Формула прогулки»):
// время прохождения (длина / скорость темпа) × множитель среды. Множитель —
// произведение вкладов осей: тишина (шум классов дорог и трафика), дворовость,
// природа/вода (близость к зелени и воде), рельеф (уклон, лестницы), покрытие.
// Чистые функции, без сети.

import type { LineEdge, LineGraph, LineIntent, LineNatureFeature } from './types';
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
export const NATURE_NEAR_M = 80;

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
  if (relief === 'any') return 1;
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
 */
export function edgeMultiplier(
  edge: LineEdge,
  intent: Pick<LineIntent, 'quiet' | 'courtyard' | 'nature' | 'relief'>,
  nature: EdgeNature = { nearWater: false, nearGreen: false },
): number {
  let factor = 1;

  if (intent.quiet > 0) {
    const noise = noiseFactor(edge);
    // >1 (шумно) — дорожает до noise; <1 (тихо) — чуть дешевеет
    factor *= noise >= 1 ? 1 + intent.quiet * (noise - 1) : 1 - intent.quiet * (1 - noise) * 0.7;
  }

  if (intent.courtyard > 0) {
    const cy = courtyardFactor(edge);
    factor *= cy >= 1 ? 1 + intent.courtyard * (cy - 1) * 0.7 : 1 - intent.courtyard * (1 - cy) * 0.8;
  }

  if (intent.nature > 0) {
    let natureFactor = 1.15; // без природы — лёгкий штраф
    if (nature.nearGreen || nature.nearWater) natureFactor = 0.62;
    factor *= 1 - intent.nature * (1 - natureFactor);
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
): { cost: number; minutes: number } {
  const minutes = edge.lengthMeters / edgeSpeedMetersPerMinute(intent);
  return { cost: minutes * edgeMultiplier(edge, intent, nature), minutes };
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

/** Для каждого ребра графа: близко ли к зелени/воде (в пределах NATURE_NEAR_M). */
export function computeEdgeNature(graph: LineGraph, nature: LineNatureFeature[]): EdgeNature[] {
  const boxes = nature.map(boxOf);
  const flags: EdgeNature[] = new Array(graph.edges.length);

  for (const edge of graph.edges) {
    const a = edge.geometry[0];
    const b = edge.geometry[edge.geometry.length - 1];
    const mid: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const pad = degPad(NATURE_NEAR_M, mid[0]);
    const result: EdgeNature = { nearWater: false, nearGreen: false };

    for (const box of boxes) {
      if (result.nearWater && result.nearGreen) break;
      if (
        mid[0] < box.minLat - pad.dLat ||
        mid[0] > box.maxLat + pad.dLat ||
        mid[1] < box.minLng - pad.dLng ||
        mid[1] > box.maxLng + pad.dLng
      ) {
        continue;
      }
      const d = distanceToArea(mid, box.geometry);
      if (d <= NATURE_NEAR_M) {
        if (box.kind === 'water') result.nearWater = true;
        else result.nearGreen = true;
      }
    }
    flags[edge.id] = result;
  }

  return flags;
}
