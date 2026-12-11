/**
 * Editor state: one store that the map, the parcel table and the panels all
 * render from. Plain immutable data; no React, DOM or map imports.
 */
import type {
  CutLine,
  CutReason,
  DivideReason,
  DivideTarget,
  GridLine,
  GridPoint,
  ParseReason,
  PlanReason,
  SetReason,
  ValidPolygon,
} from '@kristofsbe/parcel-geom';

export interface Parcel {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly polygon: ValidPolygon;
  /** Id of the parcel this one was split from (it may no longer exist). */
  readonly parentId?: string;
  /** Legal or cadastral area in mm², typed by the user. Never used as the measured area. */
  readonly declaredAreaMm2?: number;
}

/** The undoable part of the state. */
export interface EditorDocument {
  /** Stable order: new parcels are appended, pieces take their parent's place. */
  readonly parcels: readonly Parcel[];
}

export type PlanPreview =
  | { readonly ok: true; readonly pieces: readonly ValidPolygon[] }
  | { readonly ok: false; readonly reason: Reason; readonly detail: string };

export type Draft =
  | { readonly kind: 'none' }
  /** Corners placed so far, in click order. */
  | { readonly kind: 'drawing'; readonly points: readonly GridPoint[] }
  /** A single cut line being built for `targetId`. */
  | {
      readonly kind: 'cutting';
      readonly targetId: string;
      readonly points: readonly GridPoint[];
      /** Pieces the line would give now, or null while fewer than 2 points are placed. */
      readonly preview: PlanPreview | null;
    }
  | {
      readonly kind: 'split-plan';
      readonly targetId: string;
      readonly lines: readonly CutLine[];
      /** Pieces the plan would give now, or why it cannot be applied yet. */
      readonly preview: PlanPreview;
      /** Points of the cut line currently being built for the plan. */
      readonly pendingLine: readonly GridPoint[];
      /** Live preview of `[...lines, pendingLine]`, or null while fewer than 2 points are placed. */
      readonly pendingPreview: PlanPreview | null;
    }
  | {
      readonly kind: 'divide-preview';
      readonly targetId: string;
      readonly target: DivideTarget;
      readonly angleDeg: number | null;
      readonly lines: readonly GridLine[];
      /** In sweep order: the split-off piece (or first part) first. */
      readonly pieces: readonly ValidPolygon[];
      readonly toleranceMm2: number;
    };

export interface History {
  /** Older documents, most recent last. */
  readonly past: readonly EditorDocument[];
  /** Undone documents, the next redo last. */
  readonly future: readonly EditorDocument[];
}

export interface EditorState {
  readonly document: EditorDocument;
  readonly selection: string | null;
  readonly draft: Draft;
  readonly history: History;
  /** Deterministic id source: the next generated id is `p<idSeq>`. Never rewinds on undo. */
  readonly idSeq: number;
}

export type ParcelRef = { readonly parcelId?: string };

/** Domain commands. Map gestures, table edits, keys and buttons all emit these. */
export type Command =
  | { readonly type: 'placeCorner'; readonly point: GridPoint; readonly snapMm?: number }
  | { readonly type: 'removeLastCorner' }
  | { readonly type: 'closeDraft'; readonly name?: string }
  | { readonly type: 'cancelDraft' }
  | (ParcelRef & { readonly type: 'moveCorner'; readonly index: number; readonly to: GridPoint })
  | (ParcelRef & {
      readonly type: 'insertCorner';
      readonly edge: number;
      readonly point?: GridPoint;
    })
  | (ParcelRef & { readonly type: 'removeCorner'; readonly index: number })
  | (ParcelRef & {
      readonly type: 'setCornerCoordinate';
      readonly index: number;
      readonly point: GridPoint;
    })
  | (ParcelRef & { readonly type: 'rename'; readonly name: string })
  | (ParcelRef & { readonly type: 'setDescription'; readonly description: string })
  | (ParcelRef & { readonly type: 'setDeclaredArea'; readonly areaMm2: number | null })
  | (ParcelRef & { readonly type: 'deleteParcel' })
  | (ParcelRef & { readonly type: 'cut'; readonly line: CutLine })
  | (ParcelRef & {
      readonly type: 'placeCutPoint';
      readonly point: GridPoint;
      readonly snapMm?: number;
    })
  | { readonly type: 'setCutPointCoordinate'; readonly index: number; readonly point: GridPoint }
  | { readonly type: 'insertCutPoint'; readonly index: number; readonly point?: GridPoint }
  | { readonly type: 'removeCutPoint'; readonly index: number }
  | { readonly type: 'removeLastCutPoint' }
  | { readonly type: 'finishCutLine' }
  | { readonly type: 'cancelCutLine' }
  | (ParcelRef & { readonly type: 'startSplitPlan' })
  | { readonly type: 'addPlanLine'; readonly line: CutLine }
  | { readonly type: 'removePlanLine'; readonly index: number }
  | {
      readonly type: 'setPlanLinePoint';
      readonly lineIndex: number;
      readonly index: number;
      readonly point: GridPoint;
    }
  | {
      readonly type: 'insertPlanLinePoint';
      readonly lineIndex: number;
      readonly index: number;
      readonly point?: GridPoint;
    }
  | { readonly type: 'removePlanLinePoint'; readonly lineIndex: number; readonly index: number }
  | { readonly type: 'applySplitPlan' }
  | (ParcelRef & {
      readonly type: 'previewDivide';
      readonly target: DivideTarget;
      readonly angleDeg?: number;
    })
  | (ParcelRef & {
      readonly type: 'divideByArea';
      readonly target: DivideTarget;
      readonly angleDeg?: number;
    })
  | { readonly type: 'select'; readonly parcelId: string | null }
  | { readonly type: 'undo' }
  | { readonly type: 'redo' }
  /** Replace the document (controlled value from the host). Clears history and drafts. */
  | { readonly type: 'load'; readonly document: EditorDocument };

export type CommandType = Command['type'];

export const EDITOR_REASONS = [
  'no-selection',
  'no-draft',
  'not-drawing',
  'not-cutting',
  'no-split-plan',
  'draft-open',
  'nothing-to-undo',
  'nothing-to-redo',
  'no-change',
  'would-overlap',
  'below-minimum-area',
  'invalid-corner-index',
  'invalid-edge-index',
  'invalid-line-index',
  'invalid-point-index',
  'invalid-name',
  'invalid-declared-area',
  'value-invalid',
  'unknown-command',
  'internal-error',
] as const;

export type EditorReason = (typeof EDITOR_REASONS)[number];

/** parcel-geom's reason codes (fixtures/grid.json) plus the editor's own. */
export type Reason = CutReason | PlanReason | SetReason | DivideReason | ParseReason | EditorReason;

export interface Refusal {
  readonly ok: false;
  readonly reason: Reason;
  readonly detail: string;
  /** For split plans: the line that is not a valid cut. */
  readonly lineIndex?: number;
}

export type SplitSource = 'cut' | 'plan' | 'divide';

export type Effect =
  | {
      readonly kind: 'corner-placed';
      readonly count: number;
      readonly point: GridPoint;
      readonly snapped: 'vertex' | 'edge' | 'none';
    }
  | { readonly kind: 'last-corner-removed'; readonly count: number }
  | { readonly kind: 'parcel-created'; readonly parcelId: string }
  | { readonly kind: 'draft-cancelled'; readonly draft: Exclude<Draft['kind'], 'none'> }
  | {
      readonly kind: 'corner-moved' | 'corner-inserted';
      readonly parcelId: string;
      /** Index of the corner in the parcel's new (canonical) ring. */
      readonly index: number;
      /** Other parcels whose ring changed in the same step. */
      readonly changed: readonly string[];
    }
  | {
      readonly kind: 'corner-removed';
      readonly parcelId: string;
      readonly changed: readonly string[];
    }
  | {
      readonly kind: 'renamed' | 'description-set' | 'declared-area-set';
      readonly parcelId: string;
    }
  | { readonly kind: 'parcel-deleted'; readonly parcelId: string; readonly name: string }
  | {
      readonly kind: 'split';
      readonly via: SplitSource;
      readonly parentId: string;
      readonly parentName: string;
      readonly parentPolygon: ValidPolygon;
      readonly pieceIds: readonly string[];
      readonly changed: readonly string[];
      readonly lines: readonly CutLine[];
    }
  | { readonly kind: 'plan-started'; readonly parcelId: string }
  | { readonly kind: 'plan-changed'; readonly lines: number }
  | {
      readonly kind: 'cut-point-placed';
      readonly count: number;
      readonly point: GridPoint;
      readonly snapped: 'vertex' | 'edge' | 'none';
      readonly preview: PlanPreview | null;
    }
  | {
      readonly kind: 'cut-point-moved';
      readonly index: number;
      readonly preview: PlanPreview | null;
    }
  | {
      readonly kind: 'cut-point-inserted';
      readonly index: number;
      readonly preview: PlanPreview | null;
    }
  | {
      readonly kind: 'cut-point-removed';
      readonly count: number;
      readonly preview: PlanPreview | null;
    }
  | {
      readonly kind: 'last-cut-point-removed';
      readonly count: number;
      readonly preview: PlanPreview | null;
    }
  | { readonly kind: 'cut-line-cancelled'; readonly inPlan: boolean }
  | { readonly kind: 'divide-previewed'; readonly parcelId: string }
  | { readonly kind: 'selected'; readonly parcelId: string | null }
  | { readonly kind: 'undone' | 'redone' }
  | { readonly kind: 'loaded'; readonly count: number };

export type Outcome = { readonly ok: true; readonly effect: Effect } | Refusal;

export interface ReduceResult {
  readonly state: EditorState;
  readonly outcome: Outcome;
}
