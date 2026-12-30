import { describe, expect, it } from 'vitest';
import { computeWalkProgress, linePrefix, projectOnLine, WALK_FINISH_METERS } from '../progress';
import { haversineMeters } from '../internal/geo';

// Квадрат ~111 м стороной по широте на 56.3°: 0.001° широты ≈ 111 м.
const A: [number, number] = [56.3, 44.0];
const B: [number, number] = [56.301, 44.0];
const C: [number, number] = [56.301, 44.002];
const D: [number, number] = [56.3, 44.002];
const SQUARE: [number, number][] = [A, B, C, D, A];

describe('line/progress', () => {
  it('projectOnLine: точка на середине первого сегмента', () => {
    const mid: [number, number] = [56.3005, 44.0];
    const p = projectOnLine([A, B], mid);
    expect(p.segmentIndex).toBe(0);
    expect(p.offLineMeters).toBeLessThan(1);
    expect(p.alongMeters).toBeCloseTo(haversineMeters(A, B) / 2, 0);
  });

  it('projectOnLine: точка вне линии — расстояние до сегмента, прогресс по проекции', () => {
    const p = projectOnLine([A, B], [56.3005, 44.001]);
    expect(p.offLineMeters).toBeGreaterThan(40);
    expect(p.offLineMeters).toBeLessThan(80);
    expect(p.alongMeters).toBeCloseTo(haversineMeters(A, B) / 2, 0);
  });

  it('projectOnLine: пустая и одноточечная линия не падают', () => {
    expect(projectOnLine([], A).segmentIndex).toBe(-1);
    expect(projectOnLine([A], B).alongMeters).toBe(0);
    expect(projectOnLine([A], B).offLineMeters).toBeGreaterThan(0);
  });

  it('петля: без prev старт = 0, с prev у финиша — конец линии (не начало)', () => {
    const atStart = projectOnLine(SQUARE, A);
    expect(atStart.alongMeters).toBeLessThan(1);

    const total = haversineMeters(A, B) + haversineMeters(B, C) + haversineMeters(C, D) + haversineMeters(D, A);
    const nearFinish = projectOnLine(SQUARE, A, total * 0.95);
    expect(nearFinish.alongMeters).toBeGreaterThan(total - 5);
  });

  it('петля: на середине пути (у D) prev выбирает правильную сторону', () => {
    const total = haversineMeters(A, B) + haversineMeters(B, C) + haversineMeters(C, D) + haversineMeters(D, A);
    const atD = projectOnLine(SQUARE, D, total * 0.7);
    // D встречается дважды: на ~75% пути (середина) и в конце; prev≈70% → середина.
    expect(atD.alongMeters).toBeGreaterThan(total * 0.6);
    expect(atD.alongMeters).toBeLessThan(total * 0.8);
  });

  it('linePrefix: длина префикса растёт с прогрессом и не выходит за линию', () => {
    expect(linePrefix(SQUARE, 0)).toHaveLength(1);
    const total = haversineMeters(A, B) + haversineMeters(B, C) + haversineMeters(C, D) + haversineMeters(D, A);
    const half = linePrefix(SQUARE, total / 2);
    expect(half.length).toBeGreaterThanOrEqual(3);
    expect(half.length).toBeLessThanOrEqual(SQUARE.length);
    const end = linePrefix(SQUARE, total * 10);
    expect(end).toHaveLength(SQUARE.length);
  });

  it('computeWalkProgress: доля, остаток минут и «дошёл» у финиша', () => {
    const total = haversineMeters(A, B) + haversineMeters(B, C) + haversineMeters(C, D) + haversineMeters(D, A);
    const p = computeWalkProgress(SQUARE, [56.3005, 44.0], 20);
    expect(p.fraction).toBeGreaterThan(0.05);
    expect(p.fraction).toBeLessThan(0.2);
    expect(p.remainingMinutes).toBeGreaterThan(15);
    expect(p.remainingMinutes).toBeLessThan(20);
    expect(p.finished).toBe(false);

    // Вернулся к старту после прохождения всей петли (prev почти у конца).
    const done = computeWalkProgress(SQUARE, A, 20, total * 0.999);
    expect(done.finished).toBe(true);
    expect(done.remainingMinutes).toBe(0);
    expect(done.remainingMeters).toBe(0);
  });

  it('computeWalkProgress: порог финиша — WALK_FINISH_METERS', () => {
    const total = haversineMeters(A, B) + haversineMeters(B, C) + haversineMeters(C, D) + haversineMeters(D, A);
    // Точка на последнем отрезке D→A в 40 м от финиша (0.001° долготы ≈ 62 м на 56.3°).
    const notYet = computeWalkProgress(SQUARE, [56.3, 44.00065], 20, total - 65);
    expect(notYet.finished).toBe(false);
    // В 5 м от финиша — дошёл.
    const almost = computeWalkProgress(SQUARE, [56.3, 44.000081], 20, total - 5);
    expect(almost.finished).toBe(true);
  });

  it('computeWalkProgress: нулевая длительность не даёт NaN', () => {
    const p = computeWalkProgress(SQUARE, B, 0);
    expect(Number.isFinite(p.remainingMinutes)).toBe(true);
    expect(p.remainingMinutes).toBe(0);
  });
});
