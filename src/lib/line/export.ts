// src/lib/line/export.ts
// Вывод линии во внешние карты: пеший маршрут в Яндекс.Картах по точкам
// полилинии. Яндекс принимает маршрут через `rtext` (точки через «~») и
// `rtt=pd` (пешком). Лимит точек в URL — берём не больше 10 равномерно.

import type { LatLng } from './types';

const MAX_MAP_POINTS = 10;

/** Равномерная выборка до max точек (первая и последняя всегда входят). */
export function sampleForMaps(geometry: LatLng[], max = MAX_MAP_POINTS): LatLng[] {
  if (geometry.length <= max) return geometry;
  const out: LatLng[] = [];
  for (let i = 0; i < max; i++) {
    out.push(geometry[Math.round((i * (geometry.length - 1)) / (max - 1))]);
  }
  return out;
}

/** Ссылка на пеший маршрут в Яндекс.Картах по линии (≤10 точек). */
export function yandexRouteUrl(geometry: LatLng[]): string {
  const pts = sampleForMaps(geometry)
    .map(([lat, lng]) => `${lat.toFixed(5)},${lng.toFixed(5)}`)
    .join('~');
  return `https://yandex.ru/maps/?mode=routes&rtext=${pts}&rtt=pd`;
}
