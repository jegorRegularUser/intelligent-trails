// src/lib/line/intent.ts
// Разбор свободного текста на оси намерения (docs/PRODUCT.md «Оси намерения»).
// Часть без модели: время (числа, «час», «полтора»), форма А→Б («от…до…»),
// темп (медленно/быстро) — регулярками. Смысловые оси (тишина, дворовость,
// природа, рельеф) — через якорные фразы: в браузере их размешивает
// embedding-модель (intentModel.ts), офлайн/без модели — словарь ключевых
// слов ниже. Модуль чисто синхронный, без сети и DOM.

import { defaultIntent, type LineIntent, type LinePace, type LineRelief } from './types';

export interface ParsedIntent extends LineIntent {
  /** Адрес отправления из текста («от метро…»), если форма А→Б. */
  fromAddress?: string;
  /** Адрес прибытия из текста («…до дома»), если форма А→Б. */
  toAddress?: string;
  /** Что удалось вытащить из текста (для отладки и UI-подсказок). */
  recognized: {
    budget: boolean;
    form: boolean;
    pace: boolean;
    quiet: boolean;
    courtyard: boolean;
    nature: boolean;
    relief: boolean;
  };
}

const MIN_BUDGET = 5;
const MAX_BUDGET = 600;

/** Нормализация: нижний регистр, ё → е, пробелы схлопнуть. */
export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Часы из фрагмента: «1.5», «полтора», «1,5», «1 30», «час». */
function parseHoursNumber(raw: string): number | null {
  const n = raw.match(/(\d+(?:[.,]\d+)?)/);
  if (n) return Number.parseFloat(n[1].replace(',', '.'));
  return null;
}

/** Время из текста в минутах. Русский + английский. */
export function parseBudgetMinutes(text: string): number | null {
  const t = normalizeText(text);
  // Кириллица не входит в JS-\b (word boundary ASCII-only), поэтому границы
  // слов задаём явным классом: конец строки/пунктуация/пробел.
  const end = '(?=$|[\\s.,;!?])';

  // «N ч M мин»: 1 ч 30 мин — проверяем раньше «M мин», иначе матчится хвост.
  const combo = t.match(/(\d+)\s*(?:ч|h)\s*(\d+)\s*(?:мин|m)/);
  if (combo) return clampBudget(Number(combo[1]) * 60 + Number(combo[2]));

  // «N минут» / «N мин» / «N min» / «N minutes»
  const minutes = t.match(new RegExp(`(\\d+)\\s*(?:минут[аы]?|мин|minutes?|min)${end}`));
  if (minutes) return clampBudget(Number(minutes[1]));
  // Разговорный порядок «минут 30» / «минут 45» (число после слова)
  const minutesAfter = t.match(new RegExp(`(?:минут[аы]?|мин|minutes?|min)\\s+(\\d+)${end}`));
  if (minutesAfter) return clampBudget(Number(minutesAfter[1]));

  // «полтора часа» / «пол часа» → 90/30
  if (/полтора\s*час|hour and a half|1\.5\s*h/.test(t)) return 90;
  if (/пол\s*час|half an hour|полчаса/.test(t)) return 30;

  // «N часа» / «N часов» / «N час» / «N hours» / «N h»
  const hours = t.match(new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*(?:часа?|часов|hours?|h)${end}`));
  if (hours) {
    const h = parseHoursNumber(hours[1]);
    if (h !== null) return clampBudget(Math.round(h * 60));
  }
  // «час» без числа → 60
  if (/(?:^|\s)час(?:$|\s|[.,;!?])|an hour|one hour/.test(t)) return 60;

  return null;
}

function clampBudget(v: number): number | null {
  if (!Number.isFinite(v)) return null;
  if (v < MIN_BUDGET) return MIN_BUDGET;
  if (v > MAX_BUDGET) return MAX_BUDGET;
  return Math.round(v);
}

/** Темп из текста. */
export function parsePace(text: string): LinePace | null {
  const t = normalizeText(text);
  if (/(?:очень\s+)?медленн|неспешн|спокойн(?:ым)?\s+шаг|прогулочн|slow|leisurely/.test(t)) return 'slow';
  if (/(?:очень\s+)?быстр|бодр|быстрым\s+шаг|fast|brisk/.test(t)) return 'fast';
  return null;
}

/** Форма А→Б: «от X до Y», «из X в Y», «from X to Y». Границы — строки.
 *  Числовые/временные фрагменты («от 30 до 60 минут») — не адреса: такие
 *  совпадения отсекаются, иначе два бессмысленных геокод-запроса и
 *  recognised.form=true враньё (найдено ревизором). */
export function parseForm(text: string): { form: 'a2b'; from?: string; to?: string } | null {
  const t = normalizeText(text);
  const looksLikeNumber = (s: string): boolean =>
    /^\d/.test(s.trim()) || /^\d+\s*(мин|час|ч|min|h)/.test(s.trim()) || /^(пол.?час|час|минут)/.test(s.trim());
  const ru = t.match(/(?:^|\s)(?:от|из)\s+(.+?)\s+(?:до|в)\s+(.+?)(?:[.,;!?]|$)/);
  if (ru && ru[1].trim() && ru[2].trim() && !looksLikeNumber(ru[1]) && !looksLikeNumber(ru[2])) {
    return { form: 'a2b', from: ru[1].trim(), to: ru[2].trim() };
  }
  const en = t.match(/\bfrom\s+(.+?)\s+to\s+(.+?)(?:[.,;!?]|$)/);
  if (en && en[1].trim() && en[2].trim() && !looksLikeNumber(en[1]) && !looksLikeNumber(en[2])) {
    return { form: 'a2b', from: en[1].trim(), to: en[2].trim() };
  }
  return null;
}

/** Рельеф: словарь (модель может перебить). Негация («не хочу лестниц»,
 *  «без лестниц») → flat; «лестница» не должна матчиться как «лес». */
export function parseRelief(text: string): { relief: LineRelief; explicit: boolean } {
  const t = normalizeText(text);
  if (/без\s+(?:подъем|уклон|горк|лестниц)|не\s+хочу\s+(?:подъем|уклон|горк|лестниц)|ровн|плоск|максимально\s+ровн|flat|no\s+(?:hills?|stairs|climbs?)/.test(t)) {
    return { relief: 'flat', explicit: true };
  }
  if (/(?:с\s+)?подъем|в\s+горк|на\s+горк|горку|холм|лестниц|climb|uphill|hills?/.test(t)) {
    return { relief: 'climb', explicit: true };
  }
  return { relief: 'any', explicit: false };
}

/** Смысловые оси словарём (fallback без модели и для тестов).
 *  Границы слов — чтобы «лестница» не матчилась как «лес», «провода» как
 *  «вода» (найдено ревизором). Инверсия смысла («шумную улицу») — не тишина. */
export function parseAxesByKeywords(text: string): {
  quiet: number;
  courtyard: number;
  nature: number;
} {
  const t = normalizeText(text);
  let quiet = 0;
  let courtyard = 0;
  let nature = 0;

  const wantsQuiet = /тих|покой|без\s+шум|не\s+шумн|без\s+машин|без\s+люд|quiet|calm|no\s+noise|no\s+traffic/.test(t);
  // «хочу шумную улицу» / «где оживлённо» — не тишина (инверсия смысла).
  const wantsLoud = /(?:хочу|люблю|давай|побольше|нужн\w*)\s+(?:шумн|оживлен|людн|магистрал|проспект)|шумн\w*\s+улиц|оживленн|(?:больше|побольше)\s+люд|busy\s+street|lively/.test(t);
  if (wantsQuiet) quiet = 0.9;
  else if (!wantsLoud && /шумн|оживлен|людн|магистрал|проспект|noise|busy|traffic/.test(t)) quiet = 0.7;

  if (/двор|домашн|уютн|тихие\s+улиц|закоулк|переулк|courtyard|backstreet|alley/.test(t)) courtyard = 0.8;
  if (/(?:^|[^а-я])(?:парк|зелен|природ|вод|набережн|рек|пруд|озер|сквер)|(?:^|[^a-z])(?:nature|park|water|river|green|forest|lake)/.test(t)
    && !/лестниц|провод|вход|выход|переход|заход|подход|отход|вывод|довод|привод|школьн/.test(t)) {
    nature = /набережн|вдоль\s+воды|у\s+воды|river|water/.test(t) ? 0.9 : 0.7;
  }
  return { quiet, courtyard, nature };
}

/**
 * Полный разбор текста без модели: регулярки + словарь.
 * Модель (intentModel.ts) уточняет смысловые оси поверх этого результата.
 */
export function parseIntentText(text: string, fallbackBudget = 60): ParsedIntent {
  const base = defaultIntent(fallbackBudget);
  const budget = parseBudgetMinutes(text);
  const pace = parsePace(text);
  const form = parseForm(text);
  const relief = parseRelief(text);
  const axes = parseAxesByKeywords(text);

  return {
    ...base,
    budgetMinutes: budget ?? base.budgetMinutes,
    pace: pace ?? base.pace,
    form: form ? 'a2b' : 'loop',
    relief: relief.relief,
    quiet: axes.quiet,
    courtyard: axes.courtyard,
    nature: axes.nature,
    fromAddress: form?.from,
    toAddress: form?.to,
    recognized: {
      budget: budget !== null,
      form: form !== null,
      pace: pace !== null,
      quiet: axes.quiet > 0,
      courtyard: axes.courtyard > 0,
      nature: axes.nature > 0,
      relief: relief.explicit,
    },
  };
}

/** Наложение результатов модели на разбор (модель не перебивает время/форму). */
export function mergeModelAxes(
  parsed: ParsedIntent,
  axes: { quiet?: number; courtyard?: number; nature?: number; relief?: LineRelief },
): ParsedIntent {
  return {
    ...parsed,
    quiet: Math.max(parsed.quiet, clamp01(axes.quiet ?? 0)),
    courtyard: Math.max(parsed.courtyard, clamp01(axes.courtyard ?? 0)),
    nature: Math.max(parsed.nature, clamp01(axes.nature ?? 0)),
    relief: parsed.recognized.relief ? parsed.relief : (axes.relief ?? parsed.relief),
    recognized: {
      ...parsed.recognized,
      quiet: parsed.recognized.quiet || (axes.quiet ?? 0) > 0,
      courtyard: parsed.recognized.courtyard || (axes.courtyard ?? 0) > 0,
      nature: parsed.recognized.nature || (axes.nature ?? 0) > 0,
      relief: parsed.recognized.relief || (axes.relief !== undefined && axes.relief !== 'any'),
    },
  };
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}
