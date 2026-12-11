import { describe, expect, it } from 'vite-plus/test';
import { mulberry32, parseArgs, parseSeed } from './lib.ts';

describe('parseArgs', () => {
  it('reads a scenario and a seed', () => {
    expect(parseArgs(['smoke', '--seed', '1'])).toEqual({
      ok: true,
      scenarios: ['smoke'],
      seed: 1,
    });
    expect(parseArgs(['--seed=42', 'all'])).toEqual({ ok: true, scenarios: ['all'], seed: 42 });
  });

  it('reads several scenarios', () => {
    expect(parseArgs(['smoke', 'split', '--seed', '3'])).toEqual({
      ok: true,
      scenarios: ['smoke', 'split'],
      seed: 3,
    });
  });

  it('leaves the seed undefined when it is not given', () => {
    expect(parseArgs(['smoke'])).toEqual({ ok: true, scenarios: ['smoke'], seed: undefined });
  });

  it('rejects bad input with a reason', () => {
    expect(parseArgs([]).ok).toBe(false);
    expect(parseArgs(['smoke', '--seed']).ok).toBe(false);
    expect(parseArgs(['smoke', '--seed', '-1']).ok).toBe(false);
    expect(parseArgs(['smoke', '--seed', '1.5']).ok).toBe(false);
    expect(parseArgs(['smoke', '--verbose']).ok).toBe(false);
    expect(parseArgs(['smoke', 'smoke']).ok).toBe(false);
    expect(parseArgs(['all', 'smoke']).ok).toBe(false);
    expect(parseArgs(['../etc']).ok).toBe(false);
  });
});

describe('parseSeed', () => {
  it('accepts unsigned 32-bit integers only', () => {
    expect(parseSeed('0')).toBe(0);
    expect(parseSeed('4294967295')).toBe(4294967295);
    expect(parseSeed('4294967296')).toBeUndefined();
    expect(parseSeed('1e3')).toBeUndefined();
  });
});

describe('mulberry32', () => {
  it('is deterministic for a seed', () => {
    const a = mulberry32(7);
    const b = mulberry32(7);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });

  it('returns values in [0, 1)', () => {
    const next = mulberry32(123);
    for (let i = 0; i < 1000; i++) {
      const v = next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});
