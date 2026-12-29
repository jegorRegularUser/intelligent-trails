// src/components/map/maplibre/style.ts
// Тайлы главного сценария (docs/ux-human-wave.md «Решения»): OpenFreeMap positron
// без ключа (лимит только на offline-выгрузки; атрибуция обязательна — её несёт
// сам стиль + AttributionControl канвы).
//
// Дизайн «картографический атлас» (2026-12-29): стиль positron перекрашивается
// на лету в бумажную палитру — бумага #f4efe2, чернила #182a3c, вода и зелень
// приглушённые. Правка идёт по JSON стиля (слои по id), поэтому без своих
// тайлов и шрифтов. Стиль падает/недоступен — фолбэк-растр (честная деградация).

import type { StyleSpecification } from 'maplibre-gl';

/** OpenFreeMap positron — база под атласную перекраску. */
export const STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';

// --- Палитра «атлас» (единые токены с globals.css) ----------------------------
export const ATLAS = {
  paper: '#f4efe2',
  paperDeep: '#e9e1cd',
  land: '#efe8d6',
  building: '#e4dbc4',
  buildingOutline: '#cdbf9f',
  water: '#b6cdd3',
  waterway: '#9fc0c8',
  green: '#ccd9b7',
  greenDeep: '#bccca2',
  roadMinor: '#f8f3e6',
  roadMajor: '#fcf8ee',
  roadCasing: '#d3c6aa',
  roadSubtle: '#cbbd9f',
  rail: '#b3a486',
  boundary: '#c2b698',
  ink: '#182a3c',
  inkMuted: '#55606b',
  accent: '#bc3a10',
} as const;

/** Перекраска одного слоя: патч paint по id. */
function recolor(style: StyleSpecification): StyleSpecification {
  const patch: Record<string, Record<string, unknown>> = {
    background: { 'background-color': ATLAS.paper },
    park: { 'fill-color': ATLAS.green },
    water: { 'fill-color': ATLAS.water },
    waterway: { 'line-color': ATLAS.waterway },
    landcover_wood: { 'fill-color': ATLAS.greenDeep, 'fill-opacity': 0.9 },
    landcover_ice_shelf: { 'fill-color': ATLAS.paper, 'fill-opacity': 0.4 },
    landcover_glacier: { 'fill-color': ATLAS.paper, 'fill-opacity': 0.4 },
    landuse_residential: { 'fill-color': ATLAS.land },
    building: { 'fill-color': ATLAS.building, 'fill-outline-color': ATLAS.buildingOutline },
    highway_path: { 'line-color': ATLAS.roadSubtle, 'line-opacity': 0.8 },
    highway_minor: { 'line-color': ATLAS.roadMinor, 'line-opacity': 0.95 },
    highway_major_casing: { 'line-color': ATLAS.roadCasing },
    highway_major_inner: { 'line-color': ATLAS.roadMajor },
    highway_major_subtle: { 'line-color': ATLAS.roadSubtle },
    highway_motorway_casing: { 'line-color': ATLAS.roadCasing },
    highway_motorway_inner: { 'line-color': ATLAS.roadMajor },
    highway_motorway_subtle: { 'line-color': ATLAS.roadSubtle },
    tunnel_motorway_casing: { 'line-color': ATLAS.roadCasing },
    tunnel_motorway_inner: { 'line-color': ATLAS.roadMinor },
    railway: { 'line-color': ATLAS.rail },
    railway_dashline: { 'line-color': ATLAS.rail },
    railway_transit: { 'line-color': ATLAS.rail },
    railway_transit_dashline: { 'line-color': ATLAS.rail },
    railway_service: { 'line-color': ATLAS.rail },
    railway_service_dashline: { 'line-color': ATLAS.rail },
    boundary_3: { 'line-color': ATLAS.boundary },
    boundary_2: { 'line-color': ATLAS.boundary },
    boundary_disputed: { 'line-color': ATLAS.boundary },
    waterway_line_label: { 'text-color': ATLAS.inkMuted },
    water_name_point_label: { 'text-color': ATLAS.inkMuted },
    water_name_line_label: { 'text-color': ATLAS.inkMuted },
    'highway-name-path': { 'text-color': ATLAS.inkMuted },
    'highway-name-minor': { 'text-color': ATLAS.ink },
    'highway-name-major': { 'text-color': ATLAS.ink },
    label_other: { 'text-color': ATLAS.inkMuted },
    label_village: { 'text-color': ATLAS.inkMuted },
    label_town: { 'text-color': ATLAS.ink },
    label_state: { 'text-color': ATLAS.inkMuted },
    label_city: { 'text-color': ATLAS.ink },
    label_city_capital: { 'text-color': ATLAS.ink },
    label_country_3: { 'text-color': ATLAS.ink },
    label_country_2: { 'text-color': ATLAS.ink },
    label_country_1: { 'text-color': ATLAS.ink },
  };

  const layers = (style.layers ?? []).map((layer) => {
    const p = patch[layer.id];
    if (!p) return layer;
    return { ...layer, paint: { ...(layer.paint ?? {}), ...p } } as typeof layer;
  });
  return { ...style, layers };
}

let cachedStyle: StyleSpecification | null = null;

/** Скачать positron и перекрасить в атлас (кэш на время жизни страницы). */
export async function loadAtlasStyle(): Promise<StyleSpecification | null> {
  if (cachedStyle) return cachedStyle;
  try {
    const response = await fetch(STYLE_URL, { signal: AbortSignal.timeout(6000) });
    if (!response.ok) return null;
    const style = (await response.json()) as StyleSpecification;
    cachedStyle = recolor(style);
    return cachedStyle;
  } catch {
    return null;
  }
}

/**
 * Стиль доступен? Префетч ДО создания канвы: при недоступности сразу берём
 * фолбэк-растр, вместо агрессивного setStyle по любому 'error' канвы.
 */
export async function loadStyleOrFallback(): Promise<string | StyleSpecification> {
  const atlas = await loadAtlasStyle();
  return atlas ?? fallbackRasterStyle();
}

/** Фолбэк-стиль на готовых растрах OSM: работает без ключей и векторного пайплайна. */
export function fallbackRasterStyle(): StyleSpecification {
  return {
    version: 8,
    sources: {
      'osm-raster': {
        type: 'raster',
        tiles: [
          'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
          'https://a.tile.openstreetmap.org/{z}/{x}/{y}.png',
          'https://b.tile.openstreetmap.org/{z}/{x}/{y}.png',
        ],
        tileSize: 256,
        maxzoom: 19,
        attribution: '© OpenStreetMap contributors (ODbL)',
      },
    },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': '#f4efe2' } },
      { id: 'osm-raster', type: 'raster', source: 'osm-raster', paint: { 'raster-opacity': 0.88 } },
    ],
  };
}
