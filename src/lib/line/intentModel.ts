// src/lib/line/intentModel.ts
// Смысловые оси намерения через embedding-модель в браузере (docs/PRODUCT.md):
// multilingual-e5-small q8 (~118 МБ, RU+EN), transformers.js (WASM), ленивая
// загрузка — только при первом обращении (фокус в поле «Как хочешь гулять?»).
//
// Как устроено: для каждой оси — набор якорных фраз (RU+EN); текст человека
// сравнивается с ними косинусной близостью (e5: query: … / passage: …).
// Порог — по MARGIN над «нейтральными» фразами («просто прогуляться»):
// измерено 29.12 на e5-small q8: реальные намерения дают margin ≥ 0.03,
// нейтральные — отрицательный (≤ -0.01). Это отсекает «просто погулять»
// от «тихо без шума».
//
// Модуль — клиентский («use client» не нужен: импортируется только из
// клиентских компонентов). Никаких сетевых вызовов к своим серверам: модель
// тянется с HF CDN (jsDelivr для ONNX runtime) при первом использовании.

import type { LineRelief } from './types';

export interface ModelAxes {
  quiet?: number;
  courtyard?: number;
  nature?: number;
  relief?: LineRelief;
}

/** Внешний вид эмбеддингов: нормализованные векторы. */
type Vec = Float32Array;

const MODEL_ID = 'Xenova/multilingual-e5-small';
/** Имя квантизованного файла: 118 МБ (int8). */
const DTYPE = 'q8';

// Якорные фразы осей. Держим на двух языках: модель мультиязычная.
const ANCHORS: Record<Exclude<keyof ModelAxes, 'relief'>, string[]> = {
  quiet: [
    'тихая спокойная улица без шума и машин',
    'избегать шумных дорог и толпы',
    'a quiet calm street without traffic noise',
  ],
  courtyard: [
    'тихий уютный двор, домашние переулки и закоулки',
    'пройтись по дворам',
    'a cozy courtyard, backstreets and alleys',
  ],
  nature: [
    'парк, зелёные деревья, набережная, вода, лес',
    'прогуляться у воды и в зелени',
    'a green park, trees, river embankment and water',
  ],
};

const RELIEF_ANCHORS: Record<'climb' | 'flat', string[]> = {
  climb: ['подъём в гору, лестницы, высокий холм', 'uphill climb, stairs, a hill with a view'],
  flat: ['ровная дорога без подъёмов и лестниц', 'flat easy walk without hills or stairs'],
};

const NEUTRAL = [
  'просто прогуляться по городу',
  'обычная прогулка',
  'just a normal walk around the city',
];

/** Порог margin над нейтральными фразами (калибровка 29.12). */
export const AXIS_MARGIN_THRESHOLD = 0.025;
/** Максимальная сила оси при margin ≥ этого значения (шкала 0..1). */
const MARGIN_FULL = 0.12;

const ANCHOR_PREFIX = 'passage: ';
const QUERY_PREFIX = 'query: ';

function dot(a: Vec, b: Vec): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

function maxSim(query: Vec, anchors: Vec[]): number {
  let best = -Infinity;
  for (const a of anchors) {
    const d = dot(query, a);
    if (d > best) best = d;
  }
  return best;
}

/** margin → сила оси 0..1 (линейно до MARGIN_FULL). */
export function strengthFromMargin(margin: number): number {
  if (!Number.isFinite(margin) || margin < AXIS_MARGIN_THRESHOLD) return 0;
  return Math.min(1, (margin - AXIS_MARGIN_THRESHOLD) / (MARGIN_FULL - AXIS_MARGIN_THRESHOLD));
}

/**
 * Чистая функция: по векторам (query, anchors по осям, neutral) → ModelAxes.
 * Вынесена отдельно от загрузки модели — тестируется без ONNX/сети.
 */
export function axesFromVectors(
  query: Vec,
  anchorVecs: Record<Exclude<keyof ModelAxes, 'relief'>, Vec[]>,
  neutralVecs: Vec[],
  reliefVecs: Record<'climb' | 'flat', Vec[]>,
): ModelAxes {
  const neutral = maxSim(query, neutralVecs);
  const axes: ModelAxes = {};
  for (const axis of ['quiet', 'courtyard', 'nature'] as const) {
    const margin = maxSim(query, anchorVecs[axis]) - neutral;
    const strength = strengthFromMargin(margin);
    if (strength > 0) axes[axis] = strength;
  }
  const climb = maxSim(query, reliefVecs.climb) - neutral;
  const flat = maxSim(query, reliefVecs.flat) - neutral;
  const bestRelief = climb >= flat ? 'climb' : 'flat';
  if (strengthFromMargin(bestRelief === 'climb' ? climb : flat) > 0) {
    axes.relief = bestRelief;
  }
  return axes;
}

// --- Живая модель -----------------------------------------------------------------

interface FeatureExtractor {
  (texts: string[], options: { pooling: 'mean'; normalize: true }): Promise<{ tolist(): number[][] }>;
}

let extractorPromise: Promise<FeatureExtractor> | null = null;
let anchorsPromise: Promise<{
  anchors: Record<Exclude<keyof ModelAxes, 'relief'>, Vec[]>;
  neutral: Vec[];
  relief: Record<'climb' | 'flat', Vec[]>;
}> | null = null;

/** Загрузка модели и предрасчёт якорей. Вызывается лениво из UI.
 *  При reject промис сбрасывается в null — одна сетевая ошибка не должна
 *  навсегда выключать модель (найдено ревизором). */
async function getExtractor(): Promise<FeatureExtractor> {
  if (!extractorPromise) {
    extractorPromise = (async () => {
      const { pipeline } = await import('@huggingface/transformers');
      const pipe = await pipeline('feature-extraction', MODEL_ID, { dtype: DTYPE });
      return pipe as unknown as FeatureExtractor;
    })();
    extractorPromise.catch(() => {
      extractorPromise = null;
    });
  }
  return extractorPromise;
}

async function embed(extractor: FeatureExtractor, texts: string[]): Promise<Vec[]> {
  const out = await extractor(texts, { pooling: 'mean', normalize: true });
  const list = out.tolist();
  return list.map((row) => Float32Array.from(row));
}

async function getAnchorVectors() {
  if (!anchorsPromise) {
    anchorsPromise = (async () => {
      const extractor = await getExtractor();
      const all = [
        ...ANCHORS.quiet,
        ...ANCHORS.courtyard,
        ...ANCHORS.nature,
        ...RELIEF_ANCHORS.climb,
        ...RELIEF_ANCHORS.flat,
        ...NEUTRAL,
      ].map((t) => ANCHOR_PREFIX + t);
      const vecs = await embed(extractor, all);
      let i = 0;
      const take = (n: number): Vec[] => vecs.slice(i, (i += n));
      const quiet = take(ANCHORS.quiet.length);
      const courtyard = take(ANCHORS.courtyard.length);
      const nature = take(ANCHORS.nature.length);
      const climb = take(RELIEF_ANCHORS.climb.length);
      const flat = take(RELIEF_ANCHORS.flat.length);
      const neutral = take(NEUTRAL.length);
      return { anchors: { quiet, courtyard, nature }, neutral, relief: { climb, flat } };
    })();
    anchorsPromise.catch(() => {
      anchorsPromise = null;
    });
  }
  return anchorsPromise;
}

/** Прогрев: начать грузить модель И якоря (вызывать при фокусе в поле ввода). */
export function warmupIntentModel(): void {
  void getAnchorVectors().catch(() => {});
}

/** Готова ли модель уже (без загрузки). */
export function isIntentModelLoaded(): boolean {
  return extractorPromise !== null;
}

/**
 * Разбор свободного текста в смысловые оси через модель.
 * Первый вызов грузит ~118 МБ с HF CDN (кэш браузера переживает перезагрузку).
 * Ошибка сети/модели → {} (вызывающий остаётся на словаре intent.ts).
 */
export async function extractModelAxes(text: string): Promise<ModelAxes> {
  const trimmed = text.trim();
  if (!trimmed) return {};
  try {
    const extractor = await getExtractor();
    const [queryVec] = await embed(extractor, [QUERY_PREFIX + trimmed]);
    const { anchors, neutral, relief } = await getAnchorVectors();
    return axesFromVectors(queryVec, anchors, neutral, relief);
  } catch (e) {
    console.warn('[intentModel] модель недоступна:', e);
    return {};
  }
}
