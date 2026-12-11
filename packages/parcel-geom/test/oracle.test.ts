/** The independent oracle used by the property tests must itself catch broken tilings. */
import { describe, expect, it } from 'vite-plus/test';
import { validate, type GridPoint, type ValidPolygon } from '../src/index.ts';
import { expectOracleTiling, fanArea2 } from './helpers/oracle.ts';

const X0 = 650_000_000;
const Y0 = 670_000_000;
const P = (x: number, y: number): GridPoint => [X0 + x, Y0 + y];

function poly(ring: readonly GridPoint[]): ValidPolygon {
  const r = validate(ring);
  if (!r.ok) throw new Error(r.reason);
  return r.polygon;
}

const parent = poly([P(0, 0), P(100, 0), P(100, 100), P(0, 100)]);
const left = poly([P(0, 0), P(50, 0), P(50, 100), P(0, 100)]);
const right = poly([P(50, 0), P(100, 0), P(100, 100), P(50, 100)]);

describe('oracle', () => {
  it('fan area of a 100 x 100 square is 20000 doubled mm²', () => {
    expect(fanArea2(parent.ring.slice(0, -1))).toBe(20_000n);
  });

  it('accepts a correct tiling', () => {
    expect(() => expectOracleTiling(parent, [left, right])).not.toThrow();
  });

  it('rejects a gap, an overlap and a 1 mm sliver overlap with a neighbour', () => {
    const narrow = poly([P(51, 0), P(100, 0), P(100, 100), P(51, 100)]);
    expect(() => expectOracleTiling(parent, [left, narrow])).toThrow();
    const wide = poly([P(49, 0), P(100, 0), P(100, 100), P(49, 100)]);
    expect(() => expectOracleTiling(parent, [left, wide])).toThrow();
    // A correct tiling of a parent whose east edge bends 1 mm into a neighbour.
    const neighbour = poly([P(100, 0), P(200, 0), P(200, 100), P(100, 100)]);
    const bent = poly([P(0, 0), P(100, 0), P(101, 50), P(100, 100), P(0, 100)]);
    const poke = poly([P(50, 0), P(100, 0), P(101, 50), P(100, 100), P(50, 100)]);
    expect(() => expectOracleTiling(parent, [left, right], [neighbour])).not.toThrow();
    expect(() => expectOracleTiling(bent, [left, poke])).not.toThrow();
    expect(() => expectOracleTiling(bent, [left, poke], [neighbour])).toThrow();
  });
});
