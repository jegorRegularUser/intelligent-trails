// src/app/actions/line.ts — server action для движка «линия».
"use server";
// Серверный экшен: текст намерения + координата старта → LinePlan.
// Экшен тонкий: разбор текста (intent.ts) — регулярные оси; смысловые оси
// приходят от клиентской модели (params.axes). Геоданные — Overpass через
// overpass.ts (kumi → openstreetmap.fr → overpass-api.de).
// Кэш: in-memory на инстанс (Vercel serverless), ключ = (старт ~100 м,
// бюджет, оси) — повтор того же запроса в течение 10 минут бесплатен.

import { buildLine } from '@/lib/line';
import { LineError, type LineIntent, type LinePlan } from '@/lib/line/types';
import { parseIntentText, mergeModelAxes, type ParsedIntent } from '@/lib/line/intent';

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
  intent?: Omit<LineIntent, 'end'> & { recognized: ParsedIntent['recognized'] };
}

const CACHE_TTL_MS = 10 * 60 * 1000;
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

export async function buildLineAction(input: BuildLineInput): Promise<BuildLineResponse> {
  try {
    if (!Array.isArray(input.start) || input.start.length !== 2) {
      return { ok: false, error: 'Нужна координата старта' };
    }
    let parsed = parseIntentText(input.text ?? '', input.budgetMinutes ?? 60);
    if (input.budgetMinutes && !parsed.recognized.budget) {
      parsed = { ...parsed, budgetMinutes: input.budgetMinutes };
    }
    if (input.axes) parsed = mergeModelAxes(parsed, input.axes);
    let intent: LineIntent = parsed;
    if (input.end) intent = { ...parsed, form: 'a2b', end: input.end };
    else if (intent.form === 'a2b') intent = { ...intent, form: 'loop', end: undefined };

    const key = cacheKey(input, intent);
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
      return { ok: true, plan: hit.plan, intent: stripEnd(intent, parsed.recognized) };
    }

    const plan = await buildLine(input.start, intent);
    cache.set(key, { at: Date.now(), plan });
    // Чистим старые записи, чтобы карта не росла бесконечно
    if (cache.size > 60) {
      const now = Date.now();
      for (const [k, v] of cache) if (now - v.at > CACHE_TTL_MS) cache.delete(k);
    }
    return { ok: true, plan, intent: stripEnd(intent, parsed.recognized) };
  } catch (e) {
    if (e instanceof LineError) return { ok: false, error: e.message };
    console.error('[buildLineAction]', e);
    return { ok: false, error: 'Не удалось построить прогулку' };
  }
}

function stripEnd(intent: LineIntent, recognized: ParsedIntent['recognized']) {
  const { end: _end, ...rest } = intent;
  return { ...rest, recognized };
}
