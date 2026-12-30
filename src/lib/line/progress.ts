// src/lib/line/progress.ts
// Прогресс по линии для режима «В путь»: ближайшая точка на полилинии,
// пройденный путь и префикс геометрии. Чистые функции, без сети и DOM.
//
// Продолжение (prevAlongMeters) важно для петли: старт и финиш — одна точка.
// Без него проекция у старта всегда выбирала бы начало линии; с ним — сегмент,
// который ближе к предыдущему прогрессу (человек вернулся к старту → финиш).

import type { LatLng } from './types';
import { closestOnSegment, haversineMeters, polylineLength } from './internal/geo';

/** Допуск «ничьей» при проекции: сегменты в пределах этого расстояния от
 *  ближайшего считаются равноудалёнными — между ними решает прогресс. */
const TIE_BAND_METERS = 10;

/** Порог «дошёл»: до конца линии осталось не больше этого (петля: у старта). */
export const WALK_FINISH_METERS = 25;

export interface LineProjection {
  /** Пройденное расстояние от начала линии, метры. */
  alongMeters: number;
  /** Расстояние от точки до линии, метры. */
  offLineMeters: number;
  /** Ближайшая точка на линии. */
  point: LatLng;
  /** Индекс сегмента [i, i+1], -1 для пустой линии. */
  segmentIndex: number;
}

/**
 * Ближайшая точка на полилинии и её позиция вдоль линии.
 * prevAlongMeters задаёт непрерывность на самопересечениях: среди сегментов
 * в пределах TIE_BAND_METERS от ближайшего выбирается тот, что ближе к
 * предыдущему прогрессу. Без prev — самый ранний (старт петли = 0, не финиш).
 */
export function projectOnLine(
  line: LatLng[],
  point: LatLng,
  prevAlongMeters?: number,
): LineProjection {
  if (line.length === 0) {
    return { alongMeters: 0, offLineMeters: Infinity, point, segmentIndex: -1 };
  }
  if (line.length === 1) {
    return { alongMeters: 0, offLineMeters: haversineMeters(point, line[0]), point: line[0], segmentIndex: 0 };
  }

  const cumulative = new Array<number>(line.length);
  cumulative[0] = 0;
  for (let i = 1; i < line.length; i++) {
    cumulative[i] = cumulative[i - 1] + haversineMeters(line[i - 1], line[i]);
  }

  const candidates: { along: number; off: number; point: LatLng; seg: number }[] = [];
  for (let i = 0; i < line.length - 1; i++) {
    const segLen = cumulative[i + 1] - cumulative[i];
    const c = closestOnSegment(point, line[i], line[i + 1]);
    candidates.push({ along: cumulative[i] + c.t * segLen, off: c.distanceMeters, point: c.point, seg: i });
  }

  let minOff = Infinity;
  for (const c of candidates) {
    if (c.off < minOff) minOff = c.off;
  }
  const near = candidates.filter((c) => c.off <= minOff + TIE_BAND_METERS);
  let best = near[0];
  if (prevAlongMeters !== undefined) {
    let bestDelta = Math.abs(best.along - prevAlongMeters);
    for (const c of near) {
      const d = Math.abs(c.along - prevAlongMeters);
      if (d < bestDelta) {
        best = c;
        bestDelta = d;
      }
    }
  } else {
    for (const c of near) {
      if (c.along < best.along) best = c;
    }
  }
  return { alongMeters: best.along, offLineMeters: best.off, point: best.point, segmentIndex: best.seg };
}

/**
 * Префикс полилинии до alongMeters: точки от старта + точка интерполяции
 * на сегменте, где заканчивается пройденное. Для отрисовки пройденного участка.
 */
export function linePrefix(line: LatLng[], alongMeters: number): LatLng[] {
  if (line.length === 0) return [];
  if (alongMeters <= 0) return [line[0]];
  const out: LatLng[] = [line[0]];
  let acc = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const segLen = haversineMeters(line[i], line[i + 1]);
    if (acc + segLen <= alongMeters) {
      out.push(line[i + 1]);
      acc += segLen;
      continue;
    }
    const t = segLen === 0 ? 0 : (alongMeters - acc) / segLen;
    out.push([
      line[i][0] + (line[i + 1][0] - line[i][0]) * t,
      line[i][1] + (line[i + 1][1] - line[i][1]) * t,
    ]);
    return out;
  }
  return out;
}

export interface WalkProgress {
  /** Пройдено по линии, метры (0..totalMeters). */
  alongMeters: number;
  totalMeters: number;
  /** Доля 0..1. */
  fraction: number;
  remainingMeters: number;
  remainingMinutes: number;
  offLineMeters: number;
  point: LatLng;
  finished: boolean;
}

/**
 * Прогресс человека по линии: проекция текущей точки, остаток метров и минут
 * (пропорционально оставшейся доле геометрии от общего времени плана).
 */
export function computeWalkProgress(
  line: LatLng[],
  point: LatLng,
  durationMinutes: number,
  prevAlongMeters?: number,
): WalkProgress {
  const totalMeters = polylineLength(line);
  const proj = projectOnLine(line, point, prevAlongMeters);
  const along = Math.max(0, Math.min(totalMeters, proj.alongMeters));
  const fraction = totalMeters > 0 ? along / totalMeters : 1;
  const remainingMeters = Math.max(0, totalMeters - along);
  const minutes = Number.isFinite(durationMinutes) && durationMinutes > 0 ? durationMinutes : 0;
  const remainingMinutes = Math.max(0, minutes * (1 - fraction));
  // «Пришли» — у финиша (25 м) или на последних 0.5% длинной линии
  // (для 10 км это ~50 м; 2% давали бы «Пришли» за 200 м до конца).
  const finished = totalMeters > 0 && (remainingMeters <= WALK_FINISH_METERS || fraction >= 0.995);
  return {
    alongMeters: along,
    totalMeters,
    fraction,
    remainingMeters: finished ? 0 : remainingMeters,
    remainingMinutes: finished ? 0 : remainingMinutes,
    offLineMeters: proj.offLineMeters,
    point: proj.point,
    finished,
  };
}
