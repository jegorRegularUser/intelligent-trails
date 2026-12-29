// src/lib/line/shareCodec.ts
// Шаринг линии (принцип 4 PRODUCT.md: «Ссылка = маршрут»): прогулка
// упаковывается в ?l= — компактный v1-кодек на lz-string (уже в deps).
// Что едет в ссылке: полилиния (≤400 точек, децимация), метрики (мин, м, loop),
// флаги гейтов, доли природы/тихих улиц и все альтернативы. Локаль не едет —
// каждый читает на своём языке. Открытие ссылки восстанавливает карточку и
// линию без сети (HYDRATE-путь, как ?w= в старой концепции).

import LZString from 'lz-string';
import type { LatLng, LinePlan } from './types';

export const LINE_SHARE_VERSION = 1;
/** Потолок точек полилинии в ссылке: длинная геометрия децимируется. */
const MAX_SHARE_POINTS = 400;

interface SharedLine {
  v: number;
  /** [lat,lng] с 5 знаками (~1 м) плоским списком. */
  g: number[];
  m: number; // durationMinutes, округлённые до 0.1
  d: number; // distanceMeters, округлённые до 1 м
  l: 0 | 1; // loop
  gs: 0 | 1; // allGatesPass
  n: number; // natureShare ×100
  q: number; // quietShare ×100
  alts?: SharedAlt[];
}

interface SharedAlt {
  g: number[];
  m: number;
  d: number;
  l: 0 | 1;
  gs: 0 | 1;
  n: number;
  q: number;
}

function round(value: number, digits: number): number {
  const k = 10 ** digits;
  return Math.round(value * k) / k;
}

function packGeometry(geometry: LatLng[]): number[] {
  let points = geometry;
  if (points.length > MAX_SHARE_POINTS) {
    const step = (points.length - 1) / (MAX_SHARE_POINTS - 1);
    points = Array.from({ length: MAX_SHARE_POINTS }, (_, i) => points[Math.round(i * step)]);
  }
  const out: number[] = [];
  for (const [lat, lng] of points) {
    out.push(round(lat, 5), round(lng, 5));
  }
  return out;
}

function unpackGeometry(flat: number[] | undefined): LatLng[] {
  if (!Array.isArray(flat) || flat.length < 4) return [];
  const out: LatLng[] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) {
    out.push([flat[i], flat[i + 1]]);
  }
  return out;
}

/** Упаковать план в строку для ?l=. */
export function encodeLineShare(plan: LinePlan): string {
  const payload: SharedLine = {
    v: LINE_SHARE_VERSION,
    g: packGeometry(plan.geometry),
    m: round(plan.durationMinutes, 1),
    d: Math.round(plan.distanceMeters),
    l: plan.loop ? 1 : 0,
    gs: plan.allGatesPass ? 1 : 0,
    n: Math.round(plan.natureShare * 100),
    q: Math.round(plan.quietShare * 100),
    alts: plan.alternatives.length
      ? plan.alternatives.map((alt) => ({
          g: packGeometry(alt.geometry),
          m: round(alt.durationMinutes, 1),
          d: Math.round(alt.distanceMeters),
          l: alt.loop ? 1 : 0,
          gs: alt.allGatesPass ? 1 : 0,
          n: Math.round(alt.natureShare * 100),
          q: Math.round(alt.quietShare * 100),
        }))
      : undefined,
  };
  return LZString.compressToEncodedURIComponent(JSON.stringify(payload));
}

/** Восстановить план из ?l=; битая/чужая строка → null. */
export function decodeLineShare(raw: string): LinePlan | null {
  if (!raw) return null;
  let payload: SharedLine;
  try {
    const json = LZString.decompressFromEncodedURIComponent(raw);
    if (!json) return null;
    payload = JSON.parse(json) as SharedLine;
  } catch {
    return null;
  }
  if (!payload || payload.v !== LINE_SHARE_VERSION) return null;
  const geometry = unpackGeometry(payload.g);
  if (geometry.length < 2) return null;

  const toPlan = (part: Omit<SharedAlt, 'g'> & { g?: number[] }, withAlts: SharedAlt[] | undefined): LinePlan => ({
    geometry: part.g ? unpackGeometry(part.g) : [],
    distanceMeters: Number(part.d) || 0,
    durationMinutes: Number(part.m) || 0,
    loop: part.l === 1,
    gates: [],
    allGatesPass: part.gs === 1,
    natureShare: (Number(part.n) || 0) / 100,
    quietShare: (Number(part.q) || 0) / 100,
    alternatives: withAlts ? withAlts.map((alt) => toPlan(alt, undefined)) : [],
  });

  return toPlan(payload, payload.alts);
}

/** URL шаринга для текущего origin. */
export function lineShareUrl(plan: LinePlan, origin: string): string {
  return `${origin}/?l=${encodeLineShare(plan)}`;
}
