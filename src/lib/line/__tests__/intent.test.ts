import { describe, expect, it } from 'vitest';
import {
  mergeModelAxes,
  normalizeText,
  parseAxesByKeywords,
  parseBudgetMinutes,
  parseForm,
  parseIntentText,
  parsePace,
  parseRelief,
} from '../intent';

describe('line/intent — время', () => {
  it('минуты: «30 минут», «45 мин», «90 minutes»', () => {
    expect(parseBudgetMinutes('гулять 30 минут')).toBe(30);
    expect(parseBudgetMinutes('45 мин')).toBe(45);
    expect(parseBudgetMinutes('90 minutes walk')).toBe(90);
  });

  it('часы: «полтора часа», «2 часа», «час», «1 ч 30 мин»', () => {
    expect(parseBudgetMinutes('полтора часа')).toBe(90);
    expect(parseBudgetMinutes('2 часа')).toBe(120);
    expect(parseBudgetMinutes('хочу час')).toBe(60);
    expect(parseBudgetMinutes('1 ч 30 мин')).toBe(90);
    expect(parseBudgetMinutes('1.5 hours')).toBe(90);
  });

  it('«пол часа» = 30, «полчаса» = 30', () => {
    expect(parseBudgetMinutes('пол часа')).toBe(30);
    expect(parseBudgetMinutes('полчаса')).toBe(30);
  });

  it('разговорный порядок «минут 30»', () => {
    expect(parseBudgetMinutes('тихо, минут 30')).toBe(30);
    expect(parseBudgetMinutes('минут 45 прогуляться')).toBe(45);
    expect(parseBudgetMinutes('minutes 20')).toBe(20);
  });

  it('нет числа — null', () => {
    expect(parseBudgetMinutes('хочу проветриться')).toBeNull();
  });

  it('клампинг: <5 → 5, >600 → 600', () => {
    expect(parseBudgetMinutes('2 минуты')).toBe(5);
    expect(parseBudgetMinutes('900 минут')).toBe(600);
  });
});

describe('line/intent — темп', () => {
  it('рус/eng', () => {
    expect(parsePace('медленно пройтись')).toBe('slow');
    expect(parsePace('неспешная прогулка')).toBe('slow');
    expect(parsePace('slow walk')).toBe('slow');
    expect(parsePace('быстро')).toBe('fast');
    expect(parsePace('brisk')).toBe('fast');
    expect(parsePace('прогуляться')).toBeNull();
  });
});

describe('line/intent — форма А→Б', () => {
  it('«от X до Y» / «из X в Y»', () => {
    const a = parseForm('хочу дойти от метро до дома');
    expect(a).toEqual({ form: 'a2b', from: 'метро', to: 'дома' });
    const b = parseForm('из парка в кафе');
    expect(b?.form).toBe('a2b');
  });

  it('en: from X to Y', () => {
    const c = parseForm('walk from the station to the park');
    expect(c?.form).toBe('a2b');
    expect(c?.from).toBe('the station');
    expect(c?.to).toBe('the park');
  });

  it('нет — null', () => {
    expect(parseForm('хочу проветриться')).toBeNull();
  });
});

describe('line/intent — рельеф', () => {
  it('плоско и наоборот', () => {
    expect(parseRelief('без подъемов и лестниц').relief).toBe('flat');
    expect(parseRelief('ровная дорога').relief).toBe('flat');
    expect(parseRelief('flat walk').relief).toBe('flat');
    expect(parseRelief('хочу в горку').relief).toBe('climb');
    expect(parseRelief('прогуляться').relief).toBe('any');
  });
});

describe('line/intent — смысловые оси словарём', () => {
  it('тишина', () => {
    expect(parseAxesByKeywords('хочу тихо, без шума').quiet).toBeGreaterThan(0.5);
    expect(parseAxesByKeywords('a quiet walk').quiet).toBeGreaterThan(0.5);
    expect(parseAxesByKeywords('просто погулять').quiet).toBe(0);
  });

  it('дворы', () => {
    expect(parseAxesByKeywords('по дворам и переулкам').courtyard).toBeGreaterThan(0.5);
    expect(parseAxesByKeywords('courtyards and alleys').courtyard).toBeGreaterThan(0.5);
  });

  it('природа/вода', () => {
    expect(parseAxesByKeywords('вдоль воды в парке').nature).toBeGreaterThan(0.5);
    expect(parseAxesByKeywords('люблю парки').nature).toBeGreaterThan(0.5);
    expect(parseAxesByKeywords('набережная').nature).toBeGreaterThan(0.5);
  });
});

describe('line/intent — parseIntentText', () => {
  it('«хочу проветриться, медленно, 45 минут»', () => {
    const p = parseIntentText('хочу проветриться, медленно, 45 минут');
    expect(p.budgetMinutes).toBe(45);
    expect(p.pace).toBe('slow');
    expect(p.form).toBe('loop');
    expect(p.recognized.budget).toBe(true);
  });

  it('«тихо, без машин, от метро до дома»', () => {
    const p = parseIntentText('тихо, без машин, от метро до дома');
    expect(p.form).toBe('a2b');
    expect(p.quiet).toBeGreaterThan(0.5);
  });

  it('пустой текст — дефолты с fallbackBudget', () => {
    const p = parseIntentText('', 90);
    expect(p.budgetMinutes).toBe(90);
    expect(p.form).toBe('loop');
    expect(p.pace).toBe('normal');
    expect(p.quiet).toBe(0);
  });
});

describe('line/intent — mergeModelAxes', () => {
  it('модель усиливает оси, не перебивая время и форму', () => {
    const base = parseIntentText('тихо, 30 минут');
    const merged = mergeModelAxes(base, { quiet: 0.9, nature: 0.8, relief: 'flat' });
    expect(merged.budgetMinutes).toBe(30);
    expect(merged.quiet).toBe(0.9);
    expect(merged.nature).toBe(0.8);
    expect(merged.relief).toBe('flat');
    expect(merged.recognized.relief).toBe(true);
  });

  it('явный рельеф из текста не перебивается моделью', () => {
    const base = parseIntentText('хочу в горку');
    const merged = mergeModelAxes(base, { relief: 'flat' });
    expect(merged.relief).toBe('climb');
  });
});
