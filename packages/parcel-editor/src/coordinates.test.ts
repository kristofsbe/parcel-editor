import { describe, expect, test } from 'vite-plus/test';
import {
  formatLatLon,
  formatMetres,
  formatSquareMetresInput,
  parseMetres,
  parseSquareMetres,
} from './coordinates.ts';

describe('typed coordinates', () => {
  test('metres with up to 3 decimals convert exactly to integer mm', () => {
    expect(parseMetres('649123.456')).toBe(649_123_456);
    expect(parseMetres(' 649123.4 ')).toBe(649_123_400);
    expect(parseMetres('649123')).toBe(649_123_000);
    expect(parseMetres('649123,5')).toBe(649_123_500);
    // 0.1 + 0.2 style float errors cannot happen: no multiplication.
    expect(parseMetres('670000.001')).toBe(670_000_001);
    expect(parseMetres('-1.5')).toBe(-1500);
  });

  test('more than 3 decimals or no number is rejected', () => {
    expect(parseMetres('1.0001')).toBeUndefined();
    expect(parseMetres('')).toBeUndefined();
    expect(parseMetres('abc')).toBeUndefined();
    expect(parseMetres('1e3')).toBeUndefined();
    expect(parseMetres('99999999999999999')).toBeUndefined();
  });

  test('format and parse round trip', () => {
    for (const mm of [0, 1, 999, 1000, 649_123_456, 760_000_000, -1500]) {
      expect(parseMetres(formatMetres(mm))).toBe(mm);
    }
    expect(formatMetres(649_123_050)).toBe('649123.050');
    expect(formatMetres(-1500)).toBe('-1.500');
  });

  test('declared area in m² converts to mm²; empty means none', () => {
    expect(parseSquareMetres('2500')).toBe(2_500_000_000);
    expect(parseSquareMetres('0.000001')).toBe(1);
    expect(parseSquareMetres('')).toBeNull();
    expect(parseSquareMetres('1.0000001')).toBeUndefined();
    expect(formatSquareMetresInput(2_500_000_000)).toBe('2500');
    expect(formatSquareMetresInput(2_500_500_000)).toBe('2500.5');
  });

  test('WGS84 is shown as latitude, longitude', () => {
    expect(formatLatLon([4.35, 50.85])).toBe('50.8500000, 4.3500000');
  });
});
