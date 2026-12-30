import { describe, expect, it } from 'vitest';
import { formatDistance } from '../format';

describe('line/format', () => {
  it('ru: дробные км с запятой, м без десятых', () => {
    expect(formatDistance(1500, 'ru', 'км', 'м')).toBe('1,5 км');
    expect(formatDistance(800, 'ru', 'км', 'м')).toBe('800 м');
    expect(formatDistance(847, 'ru', 'км', 'м')).toBe('850 м');
  });

  it('en: точка в дробях, единицы из i18n', () => {
    expect(formatDistance(1500, 'en', 'km', 'm')).toBe('1.5 km');
    expect(formatDistance(800, 'en', 'km', 'm')).toBe('800 m');
  });

  it('длинные дистанции без десятых; ноль/NaN не ломают вывод', () => {
    expect(formatDistance(15200, 'ru', 'км', 'м')).toBe('15 км');
    expect(formatDistance(0, 'ru', 'км', 'м')).toBe('0 м');
    expect(formatDistance(Number.NaN, 'ru', 'км', 'м')).toBe('0 м');
  });
});
