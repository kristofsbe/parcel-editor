export { GRID, comparePoints, compareRings, inExtent, isGridPoint, samePoint } from './grid.ts';
export type { CutLine, Extent, GridLine, GridPoint } from './grid.ts';

export { validate, vertices, VALIDATE_REASONS } from './validate.ts';
export type { ValidateReason, ValidateResult, ValidPolygon } from './validate.ts';

export {
  area2,
  areaMm2,
  areaMm2String,
  formatHectares,
  formatSquareMetres,
  ringArea2,
} from './area.ts';

export { locatePoint, orient } from './predicates.ts';
export type { Location } from './predicates.ts';

export { cut, CUT_REASONS } from './cut.ts';
export type { CutOptions, CutReason, CutResult } from './cut.ts';
export type { InsertedVertex } from './arrangement.ts';

export { splitPlan, PLAN_REASONS } from './splitPlan.ts';
export type { PlanFailure, PlanReason, SplitPlanOptions, SplitPlanResult } from './splitPlan.ts';

export { cutInSet, sharedEdgeMismatches, splitPlanInSet, SET_REASONS } from './topology.ts';
export type {
  CutInSetResult,
  SetParcel,
  SetReason,
  SetSuccess,
  SplitPlanInSetResult,
} from './topology.ts';

export { covers, interiorsIntersect, overlaps } from './overlaps.ts';

export { divideByArea, divideToleranceMm2, DIVIDE_REASONS } from './divide.ts';
export type { DivideOptions, DivideReason, DivideResult, DivideTarget } from './divide.ts';

export { snap } from './snap.ts';
export type { SnapResult } from './snap.ts';

export { EPSG_3812_PROJ4, fromGrid, roundDegrees, toGrid } from './crs.ts';
export type { LonLat } from './crs.ts';

export { fromGeoJson, fromGridJson, PARSE_REASONS, toGeoJson, toGridJson } from './geojson.ts';
export type { GeoJsonPolygon, GridJson, ParseReason, ParseResult } from './geojson.ts';
