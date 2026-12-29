// src/lib/line/internal/geo.ts
// Геометрия городского масштаба для движка «линия»: гаверсинус, локальная
// проекция, проекция точки на отрезок, площадь/буфер. Чистые функции, без сети.

import type { LatLng } from '../types';

const EARTH_RADIUS_M = 6371008.8;

/** Расстояние по поверхности земли, метры. */
export function haversineMeters(a: LatLng, b: LatLng): number {
  const rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad;
  const dLng = (b[1] - a[1]) * rad;
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface LocalProjection {
  toMeters(p: LatLng): { x: number; y: number };
  fromMeters(m: { x: number; y: number }): LatLng;
}

export function localProjection(center: LatLng): LocalProjection {
  const rad = Math.PI / 180;
  const kx = EARTH_RADIUS_M * rad * Math.cos(center[0] * rad);
  const ky = EARTH_RADIUS_M * rad;
  return {
    toMeters: (p: LatLng) => ({ x: (p[1] - center[1]) * kx, y: (p[0] - center[0]) * ky }),
    fromMeters: (m: { x: number; y: number }) => [center[0] + m.y / ky, center[1] + m.x / kx],
  };
}

/** Длина полилинии, метры. */
export function polylineLength(points: LatLng[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += haversineMeters(points[i - 1], points[i]);
  return total;
}

/** Точка на отрезке a→b, ближайшая к p: параметр t∈[0,1] и расстояние, метры. */
export function closestOnSegment(
  p: LatLng,
  a: LatLng,
  b: LatLng,
): { t: number; point: LatLng; distanceMeters: number } {
  const proj = localProjection(p);
  const p0 = proj.toMeters(p);
  const a0 = proj.toMeters(a);
  const b0 = proj.toMeters(b);
  const dx = b0.x - a0.x;
  const dy = b0.y - a0.y;
  const den = dx * dx + dy * dy;
  const t = den === 0 ? 0 : Math.max(0, Math.min(1, ((p0.x - a0.x) * dx + (p0.y - a0.y) * dy) / den));
  const point: LatLng = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  return { t, point, distanceMeters: haversineMeters(p, point) };
}

/** Азимут от центра к точке, радианы: от севера по часовой, [0, 2π). */
export function azimuthRad(center: LatLng, point: LatLng): number {
  const { x, y } = localProjection(center).toMeters(point);
  return (Math.atan2(x, y) + 2 * Math.PI) % (2 * Math.PI);
}

/** Нормализация угла в [0, 2π). */
export function normalizeAngle(a: number): number {
  return ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
}

/** Минимальное угловое расстояние между двумя азимутами, радианы. */
export function angleDistance(a: number, b: number): number {
  const d = Math.abs(normalizeAngle(a) - normalizeAngle(b));
  return Math.min(d, 2 * Math.PI - d);
}

/**
 * Расстояние от точки до полилинии (минимальное по сегментам), метры.
 * Возвращает также ближайшую точку и индекс сегмента.
 */
export function distanceToPolyline(
  p: LatLng,
  line: LatLng[],
): { distanceMeters: number; point: LatLng; segmentIndex: number } {
  if (line.length === 0) {
    return { distanceMeters: Infinity, point: p, segmentIndex: -1 };
  }
  if (line.length === 1) {
    return { distanceMeters: haversineMeters(p, line[0]), point: line[0], segmentIndex: 0 };
  }
  let best = { distanceMeters: Infinity, point: line[0], segmentIndex: 0 };
  for (let i = 0; i < line.length - 1; i++) {
    const c = closestOnSegment(p, line[i], line[i + 1]);
    if (c.distanceMeters < best.distanceMeters) {
      best = { distanceMeters: c.distanceMeters, point: c.point, segmentIndex: i };
    }
  }
  return best;
}

/** Точка внутри контура (ray casting) — для полигонов зелени/воды. */
export function pointInPolygon(p: LatLng, polygon: LatLng[]): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i][1];
    const yi = polygon[i][0];
    const xj = polygon[j][1];
    const yj = polygon[j][0];
    const intersect = yi > p[0] !== yj > p[0] && p[1] < ((xj - xi) * (p[0] - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** Минимальное расстояние от точки до контура полигона (0, если внутри). */
export function distanceToArea(p: LatLng, polygon: LatLng[]): number {
  if (pointInPolygon(p, polygon)) return 0;
  const asLine = polygon.length > 1 ? [...polygon, polygon[0]] : polygon;
  return distanceToPolyline(p, asLine).distanceMeters;
}
