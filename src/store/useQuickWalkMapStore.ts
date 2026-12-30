// src/store/useQuickWalkMapStore.ts
// Отдельный мини-стор линии прогулки: карта (MapCanvas/RouteMap) читает только
// его и рисует линию + пины. Прямой связи между движком прогулки и картой нет.
//
// Контракт диф-апдейта карты (docs/ux-human-wave.md F1): стор разделяет ДАННЫЕ
// (geometry, start) и СИГНАЛ КАМЕРЫ (fitNonce). setWalk инкрементит fitNonce
// только когда просят камеру ({fit:true} — новая прогулка/новая сборка);
// листание вариантов приходит с {fit:false} — карта обновляет линию через
// source.setData, камеру не трогает.
//
// Режим «В путь»: walking + прогресс по линии (пройдено/осталось), ошибка
// геолокации и флаг следования камеры за человеком.
import { create } from 'zustand';
import { computeWalkProgress, type WalkProgress } from '@/lib/line/progress';

/** Building-фаза (M1/S1): центр и радиус пунктирной петли, пока идёт сборка. */
export interface QuickWalkBuildingZone {
  start: [number, number];
  radiusMeters: number;
}

export type WalkGeoError = 'denied' | 'unavailable' | null;

interface QuickWalkMapState {
  /** Есть ли активная прогулка для отрисовки. */
  isActive: boolean;
  /** Полная полилиния [lat,lng]. */
  geometry: [number, number][];
  /** Стартовая точка прогулки — гидрация ?l= и «Идти» берут её отсюда. */
  start: [number, number] | null;
  /** Имя стартовой точки для пина. */
  startName: string;
  /** Конец линии А→Б: [lat,lng] (null для петли) — маркер финиша на канве. */
  endPoint: [number, number] | null;
  /** Флаг: прогулка замкнута (петля) — если endPoint = null, финиш не рисуем. */
  isLoop: boolean;
  /** Плановая длительность, минуты — база для «осталось N мин» в «В путь». */
  durationMinutes: number;
  /** Меняется только при новой прогулке/сборке — сигнал камеры автофита. */
  fitNonce: number;
  /** Пунктирная окружность зоны поиска на время building (M1); вне сборки — null. */
  building: QuickWalkBuildingZone | null;

  // --- «В путь» (идём по линии) ---------------------------------------------
  walking: boolean;
  /** Номер сессии слежения: startWalk() инкрементит — watchPosition
   *  перезапускается по «Повторить» после ошибки геолокации. */
  walkSession: number;
  /** Текущая позиция человека [lat,lng] от watchPosition; null до первой точки. */
  walkPosition: [number, number] | null;
  /** Прогресс по линии от watchPosition; null до первой точки. */
  walkProgress: WalkProgress | null;
  walkError: WalkGeoError;
  /** Камера следует за человеком (выключается ручным жестом по карте). */
  follow: boolean;
  startWalk: () => void;
  stopWalk: () => void;
  updateWalkPosition: (point: [number, number]) => void;
  setWalkError: (error: WalkGeoError) => void;
  setFollow: (follow: boolean) => void;

  setWalk: (
    geometry: [number, number][],
    startName: string,
    opts?: { fit?: boolean; endPoint?: [number, number] | null; isLoop?: boolean; durationMinutes?: number },
  ) => void;
  setBuilding: (building: QuickWalkBuildingZone | null) => void;
  clear: () => void;
}

const WALK_RESET = {
  walking: false,
  walkPosition: null,
  walkProgress: null,
  walkError: null,
  follow: true,
} as const;

export const useQuickWalkMapStore = create<QuickWalkMapState>((set, get) => ({
  isActive: false,
  geometry: [],
  start: null,
  startName: '',
  endPoint: null,
  isLoop: true,
  durationMinutes: 0,
  fitNonce: 0,
  building: null,
  walkSession: 0,
  ...WALK_RESET,
  startWalk: () =>
    set((prev) => ({
      walking: true,
      walkSession: prev.walkSession + 1,
      follow: true,
      walkError: null,
      walkProgress: null,
      walkPosition: null,
    })),
  stopWalk: () => set({ ...WALK_RESET }),
  updateWalkPosition: (point) => {
    const s = get();
    if (!s.walking || s.geometry.length < 2) return;
    const progress = computeWalkProgress(s.geometry, point, s.durationMinutes, s.walkProgress?.alongMeters);
    // Успешная точка снимает прошлую ошибку геолокации: браузеры (и
    // playwright) шлют транзиентный POSITION_UNAVAILABLE при смене фикса.
    set({ walkPosition: point, walkProgress: progress, walkError: null });
  },
  setWalkError: (walkError) => set({ walkError }),
  setFollow: (follow) => set({ follow }),
  setWalk: (geometry, startName, opts) =>
    set((prev) => ({
      isActive: true,
      geometry,
      start: geometry[0] ?? prev.start,
      startName,
      durationMinutes: opts?.durationMinutes ?? 0,
      // Сигнал камеры: по умолчанию новая прогулка/сборка (fit), листание
      // вариантов приходит с {fit:false} (F1) и nonce не трогает.
      fitNonce: (opts?.fit ?? true) ? prev.fitNonce + 1 : prev.fitNonce,
      building: null,
      endPoint: opts?.endPoint ?? null,
      isLoop: opts?.isLoop ?? true,
      ...WALK_RESET,
    })),
  setBuilding: (building) => set({ building }),
  clear: () =>
    set({
      isActive: false,
      geometry: [],
      start: null,
      startName: '',
      endPoint: null,
      isLoop: true,
      durationMinutes: 0,
      fitNonce: 0,
      building: null,
      ...WALK_RESET,
    }),
}));
