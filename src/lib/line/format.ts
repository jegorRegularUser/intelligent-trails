// src/lib/line/format.ts
// Форматирование метрик линии под локаль: в русском разделитель дробной
// части — запятая («1,5 км»), в английском — точка («1.5 km»). Раньше панель
// показывала «1.5 км» и в ru-лонали (найдено критическим проходом).

/** Единицы приходят из i18n (lineUnitKm/lineUnitM), формат — по локали. */
export function formatDistance(meters: number, locale: string, kmUnit: string, mUnit: string): string {
  const safe = Number.isFinite(meters) && meters > 0 ? meters : 0;
  if (safe < 1000) {
    // До километра округляем до 10 м — «850 м», без десятых.
    const rounded = Math.round(safe / 10) * 10;
    return `${rounded} ${mUnit}`;
  }
  const km = safe / 1000;
  const nf = new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'ru-RU', {
    minimumFractionDigits: 0,
    // До 10 км — десятые («1,5 км»), дальше целые («15 км»): длинные прогулки
    // не нуждаются в точности до сотни метров.
    maximumFractionDigits: km >= 10 ? 0 : 1,
  });
  return `${nf.format(km)} ${kmUnit}`;
}
