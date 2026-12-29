import { describe, expect, it } from 'vitest';
import { parseAxesByKeywords, parseForm, parseRelief } from '../intent';
describe('intent: ложные срабатывания (ревизор)', () => {
  it('«от 30 до 60 минут» — не А→Б', () => {
    expect(parseForm('от 30 до 60 минут')).toBeNull();
    expect(parseForm('от 30 минут до часа')).toBeNull();
  });
  it('«не хочу лестниц» — flat, не climb', () => {
    expect(parseRelief('не хочу лестниц').relief).toBe('flat');
  });
  it('«с лестницами» — climb, но не природа', () => {
    expect(parseRelief('с лестницами').relief).toBe('climb');
    expect(parseAxesByKeywords('с лестницами').nature).toBe(0);
  });
  it('«хочу шумную улицу» — не тишина', () => {
    expect(parseAxesByKeywords('хочу шумную улицу').quiet).toBe(0);
  });
  it('«провода» — не вода', () => {
    expect(parseAxesByKeywords('провода и входы').nature).toBe(0);
  });
});
