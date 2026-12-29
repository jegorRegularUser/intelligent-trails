import { describe, expect, it } from 'vitest';
import {
  haversineMeters,
  localProjection,
  closestOnSegment,
  polylineLength,
  azimuthRad,
  normalizeAngle,
  angleDistance,
  distanceToPolyline,
  pointInPolygon,
  distanceToArea,
} from '../internal/geo';

describe('line/internal/geo', () => {
  it('haversine: 1° широты ≈ 111 км', () => {
    const d = haversineMeters([56.3269, 44.0059], [57.3269, 44.0059]);
    expect(d).toBeGreaterThan(110_000);
    expect(d).toBeLessThan(112_500);
  });

  it('haversine: нулевая дистанция', () => {
    expect(haversineMeters([56.32, 44.0], [56.32, 44.0])).toBe(0);
  });

  it('localProjection: обратимая', () => {
    const proj = localProjection([56.3269, 44.0059]);
    const p: [number, number] = [56.33, 44.01];
    const m = proj.toMeters(p);
    const back = proj.fromMeters(m);
    expect(back[0]).toBeCloseTo(p[0], 8);
    expect(back[1]).toBeCloseTo(p[1], 8);
  });

  it('closestOnSegment: проекция на середину и концы', () => {
    const a: [number, number] = [56.0, 44.0];
    const b: [number, number] = [56.0, 44.01];
    const mid = closestOnSegment([56.001, 44.005], a, b);
    expect(mid.t).toBeGreaterThan(0.4);
    expect(mid.t).toBeLessThan(0.6);
    expect(mid.point[0]).toBeCloseTo(56.0, 6);
    const beyond = closestOnSegment([56.0, 43.99], a, b);
    expect(beyond.t).toBe(0);
    expect(beyond.distanceMeters).toBeGreaterThan(500);
  });

  it('polylineLength: три стороны квадрата ~ 250 м', () => {
    const d = 0.0009; // ~100 м по широте, ~55 м по долготе на 56.3°
    const line: [number, number][] = [
      [56.3, 44.0],
      [56.3 + d, 44.0],
      [56.3 + d, 44.0 + d],
      [56.3, 44.0 + d],
    ];
    const len = polylineLength(line);
    expect(len).toBeGreaterThan(220);
    expect(len).toBeLessThan(320);
  });

  it('azimuthRad: север 0, восток π/2', () => {
    const c: [number, number] = [56.3, 44.0];
    expect(azimuthRad(c, [56.31, 44.0])).toBeCloseTo(0, 3);
    expect(azimuthRad(c, [56.3, 44.01])).toBeCloseTo(Math.PI / 2, 3);
  });

  it('angleDistance: симметрия и заворачивание', () => {
    expect(angleDistance(0, Math.PI / 2)).toBeCloseTo(Math.PI / 2, 6);
    expect(angleDistance(0.1, 2 * Math.PI - 0.1)).toBeCloseTo(0.2, 6);
    expect(normalizeAngle(-0.5)).toBeCloseTo(2 * Math.PI - 0.5, 6);
  });

  it('distanceToPolyline: точка на линии — ноль, в стороне — положительно', () => {
    const line: [number, number][] = [
      [56.3, 44.0],
      [56.3, 44.01],
      [56.31, 44.01],
    ];
    const on = distanceToPolyline([56.3, 44.005], line);
    expect(on.distanceMeters).toBeLessThan(1);
    const off = distanceToPolyline([56.305, 44.005], line);
    expect(off.distanceMeters).toBeGreaterThan(250);
  });

  it('pointInPolygon и distanceToArea', () => {
    const square: [number, number][] = [
      [56.3, 44.0],
      [56.3, 44.01],
      [56.31, 44.01],
      [56.31, 44.0],
    ];
    expect(pointInPolygon([56.305, 44.005], square)).toBe(true);
    expect(pointInPolygon([56.32, 44.005], square)).toBe(false);
    expect(distanceToArea([56.305, 44.005], square)).toBe(0);
    expect(distanceToArea([56.32, 44.005], square)).toBeGreaterThan(1000);
  });
});
