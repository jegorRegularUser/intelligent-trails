// src/actions/line.ts — server action для движка «линия».
"use server";
// Серверный экшен: текст намерения + координата старта → LinePlan.
// Экшен тонкий: разбор текста (intent.ts) — регулярные оси; смысловые оси
// приходят от клиентской модели (params.axes). Геоданные — Overpass через
// overpass.ts (kumi → openstreetmap.fr → overpass-api.de).
// Кэш: in-memory на инстанс (Vercel serverless), ключ = (старт ~100 м,
// бюджет, оси) — повтор того же запроса в течение 10 минут бесплатен.
//
// Форма А→Б: если в тексте есть «от X до Y»/«from X to Y» — адреса
// геокодятся через geo-слой (Photon/Nominatim) и становятся стартом/концом.

import { buildLine } from '@/lib/line';
import { LineError, type LineIntent, type LinePlan } from '@/lib/line/types';
import { parseIntentText, mergeModelAxes, type ParsedIntent } from '@/lib/line/intent';
import { getCloudProvider } from '@/lib/geo/instance';
import { fetchWeatherContext, mapToHints } from '@/lib/weather';

export interface BuildLineInput {
  /** Свободный текст, как его ввёл человек («хочу проветриться, 45 минут»). */
  text: string;
  /** Координата старта [lat, lng]. */
  start: [number, number];
  /** Оси, извлечённые клиентской embedding-моделью (опционально). */
  axes?: { quiet?: number; courtyard?: number; nature?: number; relief?: LineIntent['relief'] };
  /** Бюджет из чипа времени (используется, если в тексте времени нет). */
  budgetMinutes?: number;
  /** Точка Б (А→Б); иначе петля. */
  end?: [number, number];
}

export interface BuildLineResponse {
  ok: boolean;
  plan?: LinePlan;
  error?: string;
  /** Разобранное намерение (для UI-подсказок/отладки). */
  intent?: Omit<LineIntent, 'end'> & {
    recognized: ParsedIntent['recognized'];
    fromAddress?: string;
    toAddress?: string;
  };
}

const CACHE_TTL_MS = 10 * 60 * 1000;
/** Жёсткий предел записей кэша планов (каждая — LinePlan с геометрией ≥10 КБ). */
const CACHE_MAX_ENTRIES = 40;
const cache = new Map<string, { at: number; plan: LinePlan }>();

function cacheKey(input: BuildLineInput, intent: LineIntent): string {
  const cell = `${input.start[0].toFixed(3)},${input.start[1].toFixed(3)}`;
  return [
    cell,
    intent.budgetMinutes,
    intent.form,
    intent.end ? `${intent.end[0].toFixed(3)},${intent.end[1].toFixed(3)}` : '',
    intent.pace,
    intent.quiet.toFixed(2),
    intent.courtyard.toFixed(2),
    intent.nature.toFixed(2),
    intent.relief,
  ].join('|');
}

/** Кандидаты-варианты запроса для геокодера: «кремля» → «кремль»,
 *  «парка швейцария» → «парк швейцария» (родительный падеж из фразы «от … до …»).
 *  Не экспортируется: в "use server"-файле экспорты обязаны быть async. */
function addressCandidates(address: string): string[] {
  const base = address.trim().replace(/\s+/g, ' ');
  if (!base) return [];
  const variants = new Set<string>([base]);
  const words = base.split(' ');
  const last = words[words.length - 1];
  const first = words[0];
  // Вариант «по первому слову» (часто: «парка швейцария» → «парк швейцария»)
  const nomFirst = first.endsWith('я')
    ? first.slice(0, -1) + 'ь'
    : first.endsWith('а') || first.endsWith('ы')
      ? first.slice(0, -1)
      : first;
  if (nomFirst !== first) variants.add([nomFirst, ...words.slice(1)].join(' '));
  // Вариант без последнего слова, если оно похоже на уточнение
  if (words.length > 1) variants.add(words.slice(0, -1).join(' '));
  // Вариант «по первому слову целиком» (без уточнений)
  if (words.length > 1) variants.add(nomFirst);
  void last;
  return [...variants];
}

/** Геокодинг одного адреса через geo-слой; пусто/отказ → null. */
async function geocodeAddress(address: string | undefined): Promise<[number, number] | null> {
  if (!address?.trim()) return null;
  for (const query of addressCandidates(address)) {
    try {
      const items = await getCloudProvider().suggest(query);
      const hit = items.find((item) => item.coordinates);
      if (hit?.coordinates) return hit.coordinates;
    } catch {
      // пробуем следующий вариант
    }
  }
  return null;
}

export async function buildLineAction(input: BuildLineInput): Promise<BuildLineResponse> {
  try {
    // Валидация координат: NaN/Infinity/строки/вне диапазона → Overpass с
    // битым bbox и «NaN» в ключе кэша (найдено ревизором).
    const finiteCoord = (p: unknown): p is [number, number] =>
      Array.isArray(p) &&
      p.length === 2 &&
      Number.isFinite(p[0]) &&
      Number.isFinite(p[1]) &&
      Math.abs(p[0]) <= 90 &&
      Math.abs(p[1]) <= 180;
    if (!finiteCoord(input.start)) {
      return { ok: false, error: 'Нужна координата старта' };
    }
    if (input.end !== undefined && !finiteCoord(input.end)) {
      return { ok: false, error: 'Некорректная точка назначения' };
    }
    const text = (input.text ?? '').slice(0, 500);
    let parsed = parseIntentText(text, input.budgetMinutes ?? 60);
    // Число из UI (поле «Своё время»/чип) — явный выбор: оно главнее текста.
    // Клиент синхронизирует поле с временем из текста, поэтому расхождение
    // значит, что человек поправил число руками.
    if (input.budgetMinutes) {
      parsed = { ...parsed, budgetMinutes: input.budgetMinutes };
    }
    if (input.axes) parsed = mergeModelAxes(parsed, input.axes);

    let start = input.start;
    let end: [number, number] | undefined = input.end;
    // Явный end из UI («До места») задаёт форму А→Б независимо от текста.
    let form = end ? 'a2b' : parsed.form;

    // Форма из текста: «от X до Y» / «from X to Y» — геокодим адреса.
    if (form === 'a2b' && !end) {
      const [fromCoords, toCoords] = await Promise.all([
        geocodeAddress(parsed.fromAddress),
        geocodeAddress(parsed.toAddress),
      ]);
      if (fromCoords && toCoords) {
        start = fromCoords;
        end = toCoords;
      } else {
        // Адреса не нашлись — честно строим петлю от старта, не ломаемся.
        form = 'loop';
      }
    }

    let intent: LineIntent = parsed;
    if (end && form === 'a2b') intent = { ...parsed, form: 'a2b', end };
    else intent = { ...parsed, form: 'loop', end: undefined };

    // Погодно-временной контекст (Open-Meteo): тёмно — освещённые улицы,
    // дождь — крытые, жара — зелень. Ошибка/нет сети → null, веса нейтральны
    // (честная деградация, docs/PRODUCT.md).
    const weather = await fetchWeatherContext(start[0], start[1]).catch(() => null);
    const hints = weather ? mapToHints(weather) : null;
    const context = hints
      ? { dark: hints.preferLighted, raining: hints.preferIndoor, hot: hints.preferShade }
      : undefined;

    const key = cacheKey({ ...input, start }, intent) + (context ? `|ctx:${JSON.stringify(context)}` : '');
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
      return { ok: true, plan: hit.plan, intent: stripEnd(intent, parsed) };
    }

    const plan = await buildLine(start, intent, { context });
    // Жёсткий LRU-предел: при переполнении выкидываем САМУЮ СТАРУЮ запись
    // (раньше удалялись только протухшие — при свежем кэше размер не ограничен).
    cache.set(key, { at: Date.now(), plan });
    while (cache.size > CACHE_MAX_ENTRIES) {
      const oldest = cache.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
    return { ok: true, plan, intent: stripEnd(intent, parsed) };
  } catch (e) {
    if (e instanceof LineError) return { ok: false, error: e.message };
    console.error('[buildLineAction]', e);
    return { ok: false, error: 'Не удалось построить прогулку' };
  }
}

function stripEnd(intent: LineIntent, parsed: ParsedIntent) {
  const rest = { ...intent };
  delete rest.end;
  return {
    ...rest,
    recognized: parsed.recognized,
    fromAddress: parsed.fromAddress,
    toAddress: parsed.toAddress,
  };
}
