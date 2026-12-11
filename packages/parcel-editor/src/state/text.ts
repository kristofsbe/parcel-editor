// draft: needs Gemini pass
/**
 * Every user-facing text of the editor state: default names, reason words and
 * the live-region announcements. Areas are always measured from the shape.
 */
import { area2, formatHectares, formatSquareMetres, GRID } from '@kristofsbe/parcel-geom';
import { declaredAreaCheck } from './declared.ts';
import type { Command, EditorState, Outcome, Parcel, PlanPreview, Reason } from './types.ts';

/** From this area upward, areas are shown in hectares (1 ha). */
export const HECTARE_FROM_MM2 = 10_000_000_000;

/** Name of a newly drawn parcel: the n-th parcel created in this editor. */
export function newParcelName(n: number): string {
  return `Parcel ${n}`;
}

/** Name of piece i (0-based) of a split parcel. */
export function pieceName(parentName: string, index: number): string {
  return `${parentName}.${index + 1}`;
}

function group(digits: string): string {
  const [whole = '', fraction] = digits.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}

/** Rounded area for display: whole m² below 1 ha, hectares with 2 decimals from 1 ha. */
export function formatArea(doubledAreaMm2: bigint): string {
  if (doubledAreaMm2 >= 2n * BigInt(HECTARE_FROM_MM2)) {
    return `${group(formatHectares(doubledAreaMm2, 2))} ha`;
  }
  return `${group(formatSquareMetres(doubledAreaMm2, 0))} m²`;
}

export function formatAreaMm2(areaMm2: number): string {
  return formatArea(2n * BigInt(Math.round(areaMm2)));
}

const minArea = formatAreaMm2(GRID.minAreaMm2Default);

/** One short sentence per reason code (parcel-geom's and the editor's). */
export const REASON_TEXT: Readonly<Record<Reason, string>> = {
  'non-integer-coordinate': 'a coordinate is not a whole number of millimetres',
  'out-of-extent': 'a point lies outside the Belgian Lambert 2008 grid',
  'too-few-vertices': 'a parcel needs at least 3 corners',
  'duplicate-vertex': 'the outline would touch itself at a corner',
  'zero-area': 'all corners lie on one line',
  'self-intersection': 'the outline would cross itself',
  'cut-point-count': 'a cut line needs 2 to 64 points',
  'cut-degenerate-line': 'the cut line has no length',
  'cut-self-intersects': 'the cut line crosses or touches itself',
  'cut-reenters-parcel':
    'the cut line leaves the parcel and comes back, or touches the edge from inside, and would make more than two pieces',
  'cut-endpoint-inside': 'a cut line must start and end outside the parcel or on its edge',
  'cut-along-edge': 'the cut line runs along an edge',
  'cut-misses-parcel': 'the cut line does not cross the parcel',
  'cut-more-than-two-pieces':
    'the line crosses the parcel boundary more than twice and would make more than two pieces',
  'cut-snap-invalid': 'rounding to the millimetre grid would make an invalid shape',
  'piece-below-minimum-area': `a piece would be smaller than ${minArea}`,
  'plan-empty': 'the split plan has no lines',
  'plan-line-invalid': 'a line of the split plan is not a valid cut',
  'plan-duplicate-line': 'two lines cut along the same path',
  'unknown-parcel': 'that parcel does not exist',
  'duplicate-parcel-id': 'two parcels have the same id',
  'set-overlap': 'two parcels overlap',
  'divide-invalid-target': 'the target must be smaller than the parcel, or 2 to 1000 parts',
  'divide-invalid-angle': 'the angle is not a number',
  'divide-angle-not-possible':
    'a cut at this angle would cross the parcel more than twice; choose another angle',
  'divide-tolerance-not-met': 'no cut at this angle reaches the target area',
  'geojson-invalid': 'the GeoJSON is not a valid polygon',
  'grid-json-invalid': 'the grid JSON is not valid',
  'not-closed': 'the outline is not closed',
  'holes-not-supported': 'parcels with holes are not supported',
  'no-selection': 'no parcel is selected',
  'no-draft': 'nothing is being drawn',
  'not-drawing': 'no parcel is being drawn',
  'not-cutting': 'no cut line is being drawn',
  'no-split-plan': 'no split plan is open',
  'draft-open': 'finish or cancel the current drawing or plan first',
  'nothing-to-undo': 'there is nothing to undo',
  'nothing-to-redo': 'there is nothing to redo',
  'no-change': 'nothing would change',
  'would-overlap': 'the parcel would overlap another parcel',
  'below-minimum-area': `the parcel would be smaller than ${minArea}`,
  'invalid-corner-index': 'that corner does not exist',
  'invalid-edge-index': 'that edge does not exist',
  'invalid-line-index': 'that plan line does not exist',
  'invalid-point-index': 'that cut line point does not exist',
  'invalid-name': 'the name is empty',
  'invalid-declared-area': 'the declared area must be a positive whole number of mm²',
  'value-invalid': 'the value is not a parcel collection',
  'unknown-command': 'the editor does not know this command',
  'internal-error': 'an internal error occurred',
};

const COMMAND_TEXT: Readonly<Record<Command['type'], string>> = {
  placeCorner: 'Corner not placed',
  removeLastCorner: 'No corner removed',
  closeDraft: 'Parcel not created',
  cancelDraft: 'Nothing cancelled',
  moveCorner: 'Corner not moved',
  insertCorner: 'Corner not added',
  removeCorner: 'Corner not removed',
  setCornerCoordinate: 'Coordinate not changed',
  rename: 'Name not changed',
  setDescription: 'Description not changed',
  setDeclaredArea: 'Declared area not changed',
  deleteParcel: 'Parcel not deleted',
  cut: 'Cut refused',
  placeCutPoint: 'Point not placed',
  setCutPointCoordinate: 'Coordinate not changed',
  insertCutPoint: 'Point not added',
  removeCutPoint: 'Point not removed',
  removeLastCutPoint: 'No point removed',
  finishCutLine: 'Cut line refused',
  cancelCutLine: 'Nothing cancelled',
  startSplitPlan: 'Split plan not started',
  addPlanLine: 'Line not added',
  removePlanLine: 'Line not removed',
  setPlanLinePoint: 'Coordinate not changed',
  insertPlanLinePoint: 'Point not added',
  removePlanLinePoint: 'Point not removed',
  applySplitPlan: 'Split plan refused',
  previewDivide: 'Divide not possible',
  divideByArea: 'Divide refused',
  select: 'Nothing selected',
  undo: 'Undo not possible',
  redo: 'Redo not possible',
  load: 'Value not loaded',
};

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function parcelById(state: EditorState, id: string): Parcel | undefined {
  return state.document.parcels.find((p) => p.id === id);
}

function nameOf(state: EditorState, id: string): string {
  return parcelById(state, id)?.name ?? id;
}

function areaOf(state: EditorState, id: string): string {
  const p = parcelById(state, id);
  return p === undefined ? '' : formatArea(area2(p.polygon));
}

function neighbours(changed: readonly string[]): string {
  return changed.length === 0
    ? ''
    : ` ${plural(changed.length, 'neighbouring parcel', 'neighbouring parcels')} changed with it.`;
}

/** Warning sentence when the drawn area is off from the declared area, else ''. */
export function declaredAreaWarning(parcel: Parcel): string {
  const check = declaredAreaCheck(parcel);
  if (check === undefined || !check.exceedsTolerance) return '';
  const pct = (Math.abs(check.difference) * 100).toFixed(1);
  return ` Warning: the drawn area ${formatArea(check.measuredArea2)} differs ${pct} % from the declared ${formatAreaMm2(check.declaredMm2)}.`;
}

function cutPreviewText(preview: PlanPreview | null): string {
  if (preview === null) return '';
  if (preview.ok) {
    const areas = preview.pieces.map((p) => formatArea(area2(p)));
    return ` Preview: ${preview.pieces.length} pieces (${areas.join(', ')}).`;
  }
  return ` Cannot finish yet: ${REASON_TEXT[preview.reason]}.`;
}

/** The live-region text for the result of a command. */
export function announce(command: Command, outcome: Outcome, state: EditorState): string {
  if (!outcome.ok) {
    const line = outcome.lineIndex === undefined ? '' : ` (line ${outcome.lineIndex + 1})`;
    const what = (COMMAND_TEXT[command.type] as string | undefined) ?? 'Not done';
    return `${what}${line}: ${REASON_TEXT[outcome.reason]}.`;
  }
  const e = outcome.effect;
  switch (e.kind) {
    case 'corner-placed': {
      const snapped =
        e.snapped === 'vertex'
          ? ' Snapped to a corner.'
          : e.snapped === 'edge'
            ? ' Snapped to an edge.'
            : '';
      return `Corner ${e.count} placed.${snapped}`;
    }
    case 'last-corner-removed':
      return `Last corner removed. ${plural(e.count, 'corner', 'corners')} left.`;
    case 'parcel-created':
      return `${nameOf(state, e.parcelId)} created, ${areaOf(state, e.parcelId)}.`;
    case 'draft-cancelled':
      return e.draft === 'drawing'
        ? 'Drawing cancelled.'
        : e.draft === 'cutting'
          ? 'Cut line cancelled.'
          : e.draft === 'split-plan'
            ? 'Split plan cancelled.'
            : 'Divide preview cancelled.';
    case 'corner-moved':
      return `Corner ${e.index + 1} of ${nameOf(state, e.parcelId)} moved. Area ${areaOf(state, e.parcelId)}.${neighbours(e.changed)}`;
    case 'corner-inserted':
      return `Corner ${e.index + 1} added to ${nameOf(state, e.parcelId)}. Area ${areaOf(state, e.parcelId)}.${neighbours(e.changed)}`;
    case 'corner-removed':
      return `Corner removed from ${nameOf(state, e.parcelId)}. Area ${areaOf(state, e.parcelId)}.${neighbours(e.changed)}`;
    case 'renamed':
      return `Renamed to ${nameOf(state, e.parcelId)}.`;
    case 'description-set':
      return `Description of ${nameOf(state, e.parcelId)} updated.`;
    case 'declared-area-set': {
      const p = parcelById(state, e.parcelId);
      if (p === undefined) return '';
      if (p.declaredAreaMm2 === undefined) return `Declared area of ${p.name} removed.`;
      return `Declared area of ${p.name} set to ${formatAreaMm2(p.declaredAreaMm2)}.${declaredAreaWarning(p)}`;
    }
    case 'parcel-deleted':
      return `${e.name} deleted.`;
    case 'split': {
      const pieces = e.pieceIds.map((id) => `${nameOf(state, id)}, ${areaOf(state, id)}`);
      return `${e.parentName} split into ${e.pieceIds.length} pieces: ${pieces.join('; ')}.${neighbours(e.changed)}`;
    }
    case 'plan-started':
      return `Split plan for ${nameOf(state, e.parcelId)}. Add cut lines.`;
    case 'plan-changed': {
      const d = state.draft;
      if (d.kind !== 'split-plan') return '';
      const lines = plural(e.lines, 'line', 'lines');
      if (!d.preview.ok)
        return `Split plan: ${lines}. Cannot apply: ${REASON_TEXT[d.preview.reason]}.`;
      const areas = d.preview.pieces.map((p) => formatArea(area2(p)));
      return `Split plan: ${lines}, ${d.preview.pieces.length} pieces: ${areas.join(', ')}.`;
    }
    case 'cut-point-placed': {
      const snapped =
        e.snapped === 'vertex'
          ? ' Snapped to a corner.'
          : e.snapped === 'edge'
            ? ' Snapped to an edge.'
            : '';
      return `Cut point ${e.count} placed.${snapped}${cutPreviewText(e.preview)}`;
    }
    case 'cut-point-moved':
      return `Cut point ${e.index + 1} moved.${cutPreviewText(e.preview)}`;
    case 'cut-point-inserted':
      return `Cut point ${e.index + 1} added.${cutPreviewText(e.preview)}`;
    case 'cut-point-removed':
      return `Cut point removed. ${plural(e.count, 'point', 'points')} left.${cutPreviewText(e.preview)}`;
    case 'last-cut-point-removed':
      return `Last cut point removed. ${plural(e.count, 'point', 'points')} left.${cutPreviewText(e.preview)}`;
    case 'cut-line-cancelled':
      return 'Cut line cancelled.';
    case 'divide-previewed': {
      const d = state.draft;
      if (d.kind !== 'divide-preview') return '';
      const areas = d.pieces.map((p) => formatArea(area2(p)));
      return `Divide preview for ${nameOf(state, e.parcelId)}: ${d.pieces.length} pieces: ${areas.join(', ')}.`;
    }
    case 'selected':
      return e.parcelId === null
        ? 'Selection cleared.'
        : `${nameOf(state, e.parcelId)} selected, ${areaOf(state, e.parcelId)}.`;
    case 'undone':
      return 'Undone.';
    case 'redone':
      return 'Redone.';
    case 'loaded':
      return `${plural(e.count, 'parcel', 'parcels')} loaded.`;
    default: {
      const never: never = e;
      return String(never);
    }
  }
}
