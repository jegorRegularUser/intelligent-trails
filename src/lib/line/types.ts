// src/lib/line/types.ts
// Типы движка «линия» (docs/PRODUCT.md ревизия 2026-12-29, docs/LINE-PLAN.md).
// Единица продукта — линия по улицам; вход — намерение (7 осей); POI, остановок
// и вайбов-категорий нет.

/** Координаты в порядке приложения: [широта, долгота]. */
export type LatLng = [number, number];

export type LinePace = 'slow' | 'normal' | 'fast';
export type LineRelief = 'flat' | 'any' | 'climb';

/**
 * Намерение человека, разложенное на оси (docs/PRODUCT.md «Оси намерения»).
 * Числовые оси — 0..1 (0 = не просил, 1 = максимально).
 */
export interface LineIntent {
  /** Бюджет прогулки, минуты. Первое ограничение. */
  budgetMinutes: number;
  /** Форма: петля от старта или А→Б до end. */
  form: 'loop' | 'a2b';
  /** Точка Б (обязательна при form='a2b'). */
  end?: LatLng;
  /** Темп: slow 0.8 / normal 1 / fast 1.25 от базовой скорости. */
  pace: LinePace;
  /** Тишина/шум: 1 — максимально избегать шумных улиц. */
  quiet: number;
  /** Дворовость: 1 — предпочитать тихие дворы и домашние улицы. */
  courtyard: number;
  /** Природа/вода: 1 — держаться зелени и воды. */
  nature: number;
  /** Рельеф: 'flat' — избегать подъёмов и лестниц; 'climb' — наоборот; 'any'. */
  relief: LineRelief;
}

/** Дефолтное намерение: петля на 60 минут, обычный темп, без предпочтений. */
export function defaultIntent(budgetMinutes = 60): LineIntent {
  return {
    budgetMinutes,
    form: 'loop',
    pace: 'normal',
    quiet: 0,
    courtyard: 0,
    nature: 0,
    relief: 'any',
  };
}

/**
 * Погодно-временной контекст — не ось, а поправка (docs/PRODUCT.md): при
 * дожде дешевле крытые участки, вечером — освещённые, в жару — зелень.
 * null/undefined = контекста нет, веса нейтральны (честная деградация).
 */
export interface LineContext {
  /** Темно (после заката / ночью). */
  dark?: boolean;
  /** Дождь идёт или вот-вот начнётся. */
  raining?: boolean;
  /** Жара (>27 °C) — тень и зелень важнее. */
  hot?: boolean;
}

// --- OSM-сырьё -----------------------------------------------------------------

/** Way из Overpass (`out tags geom`) — геометрия в порядке way. */
export interface LineWay {
  id: number;
  tags: Record<string, string>;
  geometry: LatLng[];
}

/** Зелень/вода вокруг (полигон или линия) — источник оси «природа/вода». */
export interface LineNatureFeature {
  kind: 'green' | 'water';
  geometry: LatLng[];
}

/** Классы highway, по которым можно идти (прочие в граф не попадают). */
export const WALKABLE_HIGHWAY = [
  'footway',
  'path',
  'pedestrian',
  'living_street',
  'residential',
  'service',
  'steps',
  'tertiary',
  'secondary',
  'primary',
  'unclassified',
  'track',
  'cycleway',
] as const;

/** Классы, которые в граф не берём никогда (не пешие / не построены). */
export const EXCLUDED_HIGHWAY = new Set([
  'motorway',
  'motorway_link',
  'trunk',
  'trunk_link',
  'proposed',
  'construction',
  'raceway',
  'bus_guideway',
]);

// --- Граф ----------------------------------------------------------------------

export interface LineNode {
  id: number;
  /** Координата узла [lat, lng]. */
  point: LatLng;
}

export interface LineEdge {
  id: number;
  from: number;
  to: number;
  /** Длина сегмента по геометрии, метры. */
  lengthMeters: number;
  /** Геометрия ребра от from к to. */
  geometry: LatLng[];
  highway: string;
  tags: Record<string, string>;
  /** Имя улицы, если есть. */
  name?: string;
  /** Лестница (steps). */
  steps: boolean;
  /** Покрытие (surface) — участвует в стоимости. */
  surface?: string;
  /** Освещённость: 'yes' | 'no' | undefined. */
  lit?: 'yes' | 'no' | undefined;
  /** Уклон из OSM incline (up/down/число) — если есть. */
  incline?: string;
  /** Был ли это виртуальный подводной отрезок к старту/финишу. */
  virtual?: boolean;
}

/** Неориентированный граф улиц (рёбра хранятся один раз, adjacency — оба конца). */
export interface LineGraph {
  nodes: LineNode[];
  edges: LineEdge[];
  adjacency: number[][];
}

// --- Результат -----------------------------------------------------------------

export type LineGateName = 'budget' | 'no_repeat' | 'length' | 'arrival';

export interface LineGate {
  gate: LineGateName;
  pass: boolean;
  detail: string;
}

/** Готовая линия прогулки. */
export interface LinePlan {
  /** Полная полилиния [lat,lng]. */
  geometry: LatLng[];
  distanceMeters: number;
  durationMinutes: number;
  /** Петля (старт = финиш) или А→Б. */
  loop: boolean;
  gates: LineGate[];
  allGatesPass: boolean;
  /** Доля пройденного расстояния вдоль зелени/воды (0..1) — для отладки и цвета. */
  natureShare: number;
  /** Доля расстояния по тихим улицам (не primary/secondary) (0..1). */
  quietShare: number;
  /** Альтернативные линии (другие варианты той же прогулки, до 2). */
  alternatives: LinePlan[];
}

export type LineErrorCode = 'EMPTY_GRAPH' | 'NO_ROUTE' | 'INVALID_INPUT';

export class LineError extends Error {
  readonly code: LineErrorCode;
  constructor(code: LineErrorCode, message: string) {
    super(message);
    this.name = 'LineError';
    this.code = code;
  }
}

export type LineResult =
  | { ok: true; plan: LinePlan }
  | { ok: false; code: LineErrorCode; message: string };
