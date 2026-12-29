// src/lib/line/sheet.ts
// Логика мобильной шторки главного экрана (наследие M3, docs/ux-human-wave.md):
// высоты 45/60/85 dvh по фазе экрана и свайп-шаг ручки. Вынесено из старого
// components/walk/logic.ts (удалён вместе с POI-конвейером 2026-12-29).

/** Фазы экрана главного сценария «линия». */
export type WalkPhase = "idle" | "params" | "building" | "ready" | "error" | "offline";

/** Высоты шторки, % от dvh: 45 — первый экран, 60 — сборка/ошибка, 85 — результат. */
export type SheetHeight = 45 | 60 | 85;

export const SHEET_HEIGHTS: readonly SheetHeight[] = [45, 60, 85];

export function sheetHeightForPhase(phase: WalkPhase): SheetHeight {
  switch (phase) {
    case "ready":
      return 85;
    case "building":
    case "error":
      return 60;
    default:
      // Атласная панель выше старой: поле + время + вид прогулки + адрес — 60dvh
      return 60;
  }
}

/** Порог свайпа ручки шторки, px: жест короче порога — это тап. */
export const SWIPE_THRESHOLD_PX = 24;

/**
 * Свайп ручки: вертикальный жест ≥ порога ведёт на соседнюю высоту —
 * вверх раскрывает, вниз сворачивает. Горизонтальный/короткий — null.
 */
export function swipeStepHeight(
  deltaY: number,
  current: SheetHeight,
  threshold: number = SWIPE_THRESHOLD_PX,
): SheetHeight | null {
  if (Math.abs(deltaY) < threshold) return null;
  const index = SHEET_HEIGHTS.indexOf(current);
  if (index === -1) return null;
  const next = deltaY < 0 ? index + 1 : index - 1;
  return SHEET_HEIGHTS[Math.min(SHEET_HEIGHTS.length - 1, Math.max(0, next))];
}
