import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

export const FIXTURES_DIR = fileURLToPath(new URL('../../../../fixtures/', import.meta.url));

export const FIXTURE_FILES = [
  'validate.json',
  'cut.json',
  'split-plan.json',
  'divide.json',
  'neighbour-cut.json',
  'roundtrip.json',
] as const;

export function readJson(file: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURES_DIR, file), 'utf8'));
}

export type Pt = [number, number];

export interface FixtureFile<C> {
  readonly version: string;
  readonly category: string;
  readonly cases: readonly C[];
}

export interface ValidateCase {
  id: string;
  description: string;
  input: { ring: number[][] };
  expected:
    | {
        ok: true;
        area2Mm2: string;
        areaMm2: number;
        vertexCount: number;
        ring?: Pt[];
        jtsValid: boolean;
      }
    | { ok: false; reason: string; jtsValid: boolean };
}

export interface PiecesExpected {
  ok: true;
  pieceCount: number;
  pieceAreas2Mm2?: string[];
  parentArea2Mm2?: string;
  inserted?: Pt[];
}

export interface CutCase {
  id: string;
  description: string;
  input: { ring: Pt[]; line: [Pt, Pt]; minAreaMm2?: number };
  expected: PiecesExpected | { ok: false; reason: string };
}

export interface SplitPlanCase {
  id: string;
  description: string;
  input: { ring: Pt[]; lines: [Pt, Pt][]; minAreaMm2?: number };
  expected: PiecesExpected | { ok: false; reason: string; lineIndex?: number; lineReason?: string };
}

export interface DivideCase {
  id: string;
  description: string;
  input: {
    ring: Pt[];
    target: { mode: 'split-off'; targetMm2: number } | { mode: 'equal-parts'; parts: number };
    angleDeg?: number;
    minAreaMm2?: number;
  };
  expected:
    | {
        ok: true;
        pieceCount: number;
        targetsMm2: number[];
        toleranceMm2: number;
        pieceAreas2Mm2?: string[];
      }
    | { ok: false; reason: string };
}

export interface NeighbourCase {
  id: string;
  description: string;
  input: {
    parcels: { id: string; ring: Pt[] }[];
    targetId: string;
    lines: [Pt, Pt][];
    minAreaMm2?: number;
  };
  expected:
    | {
        ok: true;
        pieceCount: number;
        pieceAreas2Mm2?: string[];
        inserted?: Pt[];
        neighbours: { id: string; vertexCount: number; area2Mm2: string; contains?: Pt[] }[];
      }
    | { ok: false; reason: string };
}

export interface RoundtripCase {
  id: string;
  description: string;
  input: { grid: Pt };
  expected: { lonLat: [number, number] };
}

export function load<C>(file: (typeof FIXTURE_FILES)[number]): FixtureFile<C> {
  return readJson(file) as FixtureFile<C>;
}

/** Sort decimal integer strings numerically. */
export function sortArea2(values: readonly (string | bigint)[]): string[] {
  return values
    .map((v) => BigInt(v))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map(String);
}
