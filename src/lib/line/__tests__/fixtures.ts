// src/lib/line/__tests__/fixtures.ts
// Синтетический город для оффлайн-тестов движка «линия»: квадратная сетка
// улиц с шагом 200 м вокруг центра, разные классы дорог, лестницы, вода/зелень.
// Фиксированная геометрия → детерминированные тесты.

import type { LatLng, LineNatureFeature, LineWay } from '../types';

export const BASE: LatLng = [56.32, 44.0];
export const EARTH_DEG_M = 111195;

export function offsetPoint(eastM: number, northM: number, base: LatLng = BASE): LatLng {
  const lngPerM = 1 / (EARTH_DEG_M * Math.cos((base[0] * Math.PI) / 180));
  return [base[0] + northM / EARTH_DEG_M, base[1] + eastM * lngPerM];
}

export interface GridOptions {
  /** Полу-размер сетки в клетках (create: от -N до +N). */
  halfSize?: number;
  /** Шаг, метры. */
  stepMeters?: number;
  /** Класс для горизонтальных/вертикальных улиц по умолчанию. */
  horizontalHighway?: string;
  verticalHighway?: string;
  /** Имя большой шумной магистрали (второй horizontal от центра). */
  loudHighway?: string;
}

/**
 * Квадратная сетка: (2N+1)×(2N+1) узлов. Горизонтальные линии — highway A,
 * вертикальные — highway B. Если задан loudHighway, линия north=0 становится
 * шумной магистралью (primary, lanes=6).
 */
export function gridCity(options: GridOptions = {}): LineWay[] {
  const n = options.halfSize ?? 5;
  const step = options.stepMeters ?? 200;
  const hHw = options.horizontalHighway ?? 'footway';
  const vHw = options.verticalHighway ?? 'residential';
  const ways: LineWay[] = [];
  let id = 1;

  // Горизонтальные: запад → восток, на фиксированной северной координате
  for (let i = -n; i <= n; i++) {
    const north = i * step;
    const tags: Record<string, string> = {
      highway: options.loudHighway && i === 0 ? options.loudHighway : hHw,
      name: `Горизонтальная ${i}`,
    };
    if (options.loudHighway && i === 0) tags.lanes = '6';
    ways.push({
      id: id++,
      tags,
      geometry: Array.from({ length: 2 * n + 1 }, (_, j) => offsetPoint((j - n) * step, north)),
    });
  }
  // Вертикальные: юг → север, на фиксированной восточной координате
  for (let j = -n; j <= n; j++) {
    const east = j * step;
    ways.push({
      id: id++,
      tags: { highway: vHw, name: `Вертикальная ${j}` },
      geometry: Array.from({ length: 2 * n + 1 }, (_, i) => offsetPoint(east, (i - n) * step)),
    });
  }
  return ways;
}

/** Прямоугольный парк/пруд в координатах сетки (восток/север, метры). */
export function natureRect(kind: 'green' | 'water', eastM: number, northM: number, sizeM: number): LineNatureFeature {
  return {
    kind,
    geometry: [
      offsetPoint(eastM, northM),
      offsetPoint(eastM + sizeM, northM),
      offsetPoint(eastM + sizeM, northM + sizeM),
      offsetPoint(eastM, northM + sizeM),
    ],
  };
}

/** Линейная река/набережная по горизонтали (север=константа). */
export function natureBand(kind: 'green' | 'water', northM: number, fromEast: number, toEast: number, widthM: number): LineNatureFeature {
  return {
    kind,
    geometry: [
      offsetPoint(fromEast, northM),
      offsetPoint(toEast, northM),
      offsetPoint(toEast, northM + widthM),
      offsetPoint(fromEast, northM + widthM),
    ],
  };
}
