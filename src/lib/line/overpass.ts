// src/lib/line/overpass.ts
// Overpass-запросы для движка «линия»: улицы (way["highway"] + out geom) и
// природа (вода/зелень). Зеркала переставляем: kumi и openstreetmap.fr
// отвечают за ~1 с, overpass-api.de и lz4 сейчас 406 (проверено 29.12).
// Чистый маппер ответ→LineWay/LineNatureFeature; сеть — в fetchLineData.

import {
  EXCLUDED_HIGHWAY,
  type LatLng,
  type LineNatureFeature,
  type LineWay,
} from './types';

/** Радиус поиска от бюджета: половина проходимого пути ×0.9. Потолок — 4500 м
 *  (10-часовой пеший поход: r=4 км отдаёт ~14k ways / 7 МБ за 2.4 с — живой замер). */
export const LINE_MAX_RADIUS_M = 4500;
export function lineSearchRadiusMeters(budgetMinutes: number, speedKmh = 4.5): number {
  const half = (speedKmh * 1000 * budgetMinutes) / 60 / 2;
  return Math.round(Math.min(LINE_MAX_RADIUS_M, Math.max(500, half * 0.9)));
}

const EARTH_M_PER_DEG = 6371008.8 * (Math.PI / 180);

function bboxOf(center: LatLng, radiusMeters: number): [number, number, number, number] {
  const dLat = radiusMeters / EARTH_M_PER_DEG;
  const dLng = radiusMeters / (EARTH_M_PER_DEG * Math.cos(center[0] * (Math.PI / 180)));
  const round6 = (v: number): number => Math.round(v * 1e6) / 1e6;
  return [
    round6(center[0] - dLat),
    round6(center[1] - dLng),
    round6(center[0] + dLat),
    round6(center[1] + dLng),
  ];
}

/** Overpass QL: все улицы в радиусе (bbox-фильтр + out geom — клип геометрии). */
export function streetsQuery(center: LatLng, radiusMeters: number): string {
  const [s, w, n, e] = bboxOf(center, radiusMeters);
  return `[out:json][timeout:60];way["highway"](${s},${w},${n},${e});out tags geom;`;
}

/** Overpass QL: вода и зелень в радиусе. */
export function natureQuery(center: LatLng, radiusMeters: number): string {
  const [s, w, n, e] = bboxOf(center, radiusMeters);
  const bb = `${s},${w},${n},${e}`;
  return [
    '[out:json][timeout:60];',
    '(',
    `  way["natural"="water"](${bb});`,
    `  way["waterway"~"^(riverbank|canal)$"](${bb});`,
    `  way["leisure"~"^(park|garden|greenfield)$"](${bb});`,
    `  way["landuse"~"^(forest|grass|meadow|recreation_ground)$"](${bb});`,
    ');',
    'out tags geom;',
  ].join('\n');
}

interface OverpassElement {
  type?: string;
  id?: number;
  tags?: Record<string, string>;
  geometry?: { lat: number; lon: number }[];
}

export interface OverpassPayload {
  elements?: OverpassElement[];
  remark?: string;
}

/** Ответ Overpass → LineWay[] (фильтр непеших классов и пустой геометрии). */
export function parseWays(payload: OverpassPayload): LineWay[] {
  const ways: LineWay[] = [];
  for (const el of payload.elements ?? []) {
    if (el.type !== 'way' || typeof el.id !== 'number') continue;
    const tags = el.tags ?? {};
    const highway = tags.highway;
    if (!highway || EXCLUDED_HIGHWAY.has(highway)) continue;
    const geometry: LatLng[] = (el.geometry ?? []).map((p) => [p.lat, p.lon] as LatLng);
    if (geometry.length < 2) continue;
    ways.push({ id: el.id, tags, geometry });
  }
  return ways;
}

/** Ответ Overpass → природа (полигоны/линии). */
export function parseNature(payload: OverpassPayload): LineNatureFeature[] {
  const out: LineNatureFeature[] = [];
  for (const el of payload.elements ?? []) {
    if (el.type !== 'way') continue;
    const tags = el.tags ?? {};
    const geometry: LatLng[] = (el.geometry ?? []).map((p) => [p.lat, p.lon] as LatLng);
    if (geometry.length < 2) continue;
    const isWater =
      tags.natural === 'water' || tags.waterway === 'riverbank' || tags.waterway === 'canal';
    const isGreen =
      tags.leisure === 'park' ||
      tags.leisure === 'garden' ||
      tags.leisure === 'greenfield' ||
      ['forest', 'grass', 'meadow', 'recreation_ground'].includes(tags.landuse ?? '');
    if (isWater) out.push({ kind: 'water', geometry });
    else if (isGreen) out.push({ kind: 'green', geometry });
  }
  return out;
}

// --- Сеть ----------------------------------------------------------------------

/** Зеркала в порядке живых (проверено 29.12: kumi ~1.0 с, fr ~1.2 с). */
export const LINE_OVERPASS_MIRRORS = [
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.openstreetmap.fr/api/interpreter',
  'https://overpass-api.de/api/interpreter',
] as const;

/** Победившее зеркало (sticky, как в старом overpass-places): не гоняем все
 *  зеркала на каждый запрос — после первого успеха начинаем с него. */
let preferredMirror: string | null = null;

export interface OverpassOptions {
  mirrors?: readonly string[];
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

async function fetchOverpass(query: string, options: OverpassOptions = {}): Promise<OverpassPayload> {
  const all = options.mirrors ?? LINE_OVERPASS_MIRRORS;
  const first =
    preferredMirror && all.includes(preferredMirror) ? preferredMirror : all[0];
  const ordered = [first, ...all.filter((m) => m !== first)];
  const timeoutMs = options.timeoutMs ?? 12_000;
  const fetchImpl = options.fetchImpl ?? fetch;
  let lastError: unknown;
  for (const mirror of ordered) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(mirror, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          'User-Agent': 'intelligent-trails/0.2 (walk line engine)',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
      if (!res.ok) {
        lastError = new Error(`Overpass ${mirror}: HTTP ${res.status}`);
        continue;
      }
      const json = (await res.json()) as OverpassPayload;
      if (!Array.isArray(json.elements)) {
        lastError = new Error(`Overpass ${mirror}: нет elements`);
        continue;
      }
      preferredMirror = mirror;
      return json;
    } catch (e) {
      lastError = e;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Overpass: все зеркала недоступны');
}

export interface LineOsmData {
  ways: LineWay[];
  nature: LineNatureFeature[];
}

/** TTL in-memory кэша OSM-данных на инстанс (Vercel serverless). */
const OSM_CACHE_TTL_MS = 10 * 60 * 1000;
const osmCache = new Map<string, { at: number; data: LineOsmData }>();

function osmCacheKey(center: LatLng, radiusMeters: number): string {
  // Клетка ~300 м и радиус кратно 100 м: повтор из той же зоны — бесплатен.
  const cell = `${center[0].toFixed(3)},${center[1].toFixed(3)}`;
  return `${cell}|${Math.round(radiusMeters / 100) * 100}`;
}

/** Сеть: улицы + природа параллельно; in-memory кэш 10 минут на зону. */
export async function fetchLineOsmData(
  center: LatLng,
  radiusMeters: number,
  options: OverpassOptions = {},
): Promise<LineOsmData> {
  const key = osmCacheKey(center, radiusMeters);
  const hit = osmCache.get(key);
  if (hit && Date.now() - hit.at < OSM_CACHE_TTL_MS) return hit.data;

  const [streetPayload, naturePayload] = await Promise.all([
    fetchOverpass(streetsQuery(center, radiusMeters), options),
    fetchOverpass(natureQuery(center, radiusMeters), options),
  ]);
  const data: LineOsmData = {
    ways: parseWays(streetPayload),
    nature: parseNature(naturePayload),
  };
  osmCache.set(key, { at: Date.now(), data });
  if (osmCache.size > 40) {
    const now = Date.now();
    for (const [k, v] of osmCache) if (now - v.at > OSM_CACHE_TTL_MS) osmCache.delete(k);
  }
  return data;
}
