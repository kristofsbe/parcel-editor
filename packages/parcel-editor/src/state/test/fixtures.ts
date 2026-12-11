/** Synthetic parcels around a realistic EPSG:3812 origin (x 650 km, y 670 km). */
import {
  validate,
  type GridLine,
  type GridPoint,
  type ValidPolygon,
} from '@kristofsbe/parcel-geom';
import { createEditorState, reduce } from '../reduce.ts';
import type { Command, EditorState, Outcome, Parcel } from '../types.ts';

export const ORIGIN: GridPoint = [650_000_000, 670_000_000];

/** Grid point at (x, y) metres from the origin. */
export function m(x: number, y: number): GridPoint {
  return [ORIGIN[0] + Math.round(x * 1000), ORIGIN[1] + Math.round(y * 1000)];
}

export function line(a: GridPoint, b: GridPoint): GridLine {
  return [a, b];
}

export function polygon(ring: readonly GridPoint[]): ValidPolygon {
  const v = validate(ring);
  if (!v.ok) throw new Error(`fixture polygon invalid: ${v.reason} ${v.detail}`);
  return v.polygon;
}

/** Axis-aligned rectangle in metres from the origin. */
export function rect(x0: number, y0: number, x1: number, y1: number): ValidPolygon {
  return polygon([m(x0, y0), m(x1, y0), m(x1, y1), m(x0, y1)]);
}

/** L-shaped field: 100 m square with the top-right 60 m x 60 m quarter missing. */
export function lField(dx = 0, dy = 0): ValidPolygon {
  return polygon([
    m(dx, dy),
    m(dx + 100, dy),
    m(dx + 100, dy + 40),
    m(dx + 40, dy + 40),
    m(dx + 40, dy + 100),
    m(dx, dy + 100),
  ]);
}

export function parcel(id: string, polygon: ValidPolygon, name = id): Parcel {
  return { id, name, description: '', polygon };
}

export function stateWith(...parcels: Parcel[]): EditorState {
  return { ...createEditorState({ parcels }), idSeq: 100 };
}

/** Apply commands in order; throws if one is refused (for setting up examples). */
export function run(state: EditorState, ...commands: Command[]): EditorState {
  let s = state;
  for (const c of commands) {
    const r = reduce(s, c);
    if (!r.outcome.ok)
      throw new Error(`${c.type} refused: ${r.outcome.reason} ${r.outcome.detail}`);
    s = r.state;
  }
  return s;
}

export function outcomeOf(
  state: EditorState,
  command: Command,
): { state: EditorState; outcome: Outcome } {
  return reduce(state, command);
}

export function byId(state: EditorState, id: string): Parcel {
  const p = state.document.parcels.find((q) => q.id === id);
  if (p === undefined) throw new Error(`no parcel ${id}`);
  return p;
}
