// draft: needs Gemini pass
/**
 * Labels, hints and messages of the editor's views. Announcements of command
 * results live in state/text.ts. Parts in `sr` are read by screen readers
 * only; they extend a visible label so the accessible name starts with it
 * (WCAG 2.5.3).
 */

const corner = (i: number): string => `corner ${i + 1}`;
const cutPoint = (i: number): string => `cut point ${i + 1}`;
const planPoint = (lineIndex: number, i: number): string =>
  `line ${lineIndex + 1} point ${i + 1}`;

export const UI = {
  editorLabel: 'Parcel editor',
  mapLabel: 'Parcel map. Arrow keys pan, plus and minus zoom.',

  toolsLegend: 'Map clicks',
  toolSelect: 'Select a parcel',
  toolDraw: 'Draw a parcel',
  toolCut: 'Cut line',

  hintSelect: 'Click a parcel on the map to select it.',
  hintDraw:
    'Click once for each corner. Click the first corner again, or press Finish parcel, to close the shape.',
  hintCutNoSelection:
    'Select a parcel first, then click the points of the cut line (start, optional bend points, end).',
  hintCut:
    'Click the start point, any bend points inside the parcel, and the end point. Click the last point again, press Enter, or press Finish line.',
  hintPlan:
    'Click points for each cut line (click the last point again, press Enter, or press Finish line), or type them below. The plan is applied in one step.',
  zoomToParcels: 'Zoom to parcels',
  backgroundLegend: 'Map background',
  backgroundNone: 'None',

  outsideGrid: 'That point lies outside the Belgian Lambert 2008 grid.',

  drawHeading: 'Drawing',
  cornersPlaced: (n: number): string => `${n} ${n === 1 ? 'corner' : 'corners'} placed.`,
  placedCorner: (i: number, east: string, north: string): string =>
    `Corner ${i + 1}: east ${east} m, north ${north} m`,
  addCornerLegend: 'Add a corner by coordinates (EPSG:3812 metres)',
  east: 'East (m)',
  north: 'North (m)',
  addCorner: 'Add corner',
  finishParcel: 'Finish parcel',
  removeLastCorner: 'Remove last corner',
  cancelDrawing: 'Cancel drawing',

  undo: 'Undo',
  redo: 'Redo',

  shortcutsHeading: 'Keyboard shortcuts',
  shortcuts: [
    ['Ctrl+Z or Cmd+Z', 'Undo'],
    ['Shift+Ctrl+Z or Shift+Cmd+Z', 'Redo'],
    ['Enter', 'Apply the value typed in a field, or finish a cut line with at least 2 points'],
    [
      'Escape',
      'Undo typing in a field; else clear the cut line in progress or cancel the drawing, split plan or divide preview',
    ],
    ['Arrow keys, + and −', 'Pan and zoom the map when it has focus'],
  ] as const,

  parcelsHeading: 'Parcels',
  parcelsCaption: 'Parcels, with the area measured from the shape',
  noParcels: 'No parcels yet. Draw one on the map or add corners by coordinates.',
  colName: 'Name',
  colArea: 'Area (measured)',
  colDeclared: 'Declared area (m²)',
  colSelect: 'Select',
  // draft: needs Gemini pass
  /** A parcel in accessible names; the position is added when another parcel has the same name. */
  parcelRef: (name: string, position: number | null): string =>
    position === null ? name : `${name} (parcel ${position})`,
  nameOf: (name: string): string => `Name of ${name}`,
  declaredOf: (name: string): string => `Declared area of ${name} in m²`,
  select: 'Select',
  parcelSr: (name: string): string => ` ${name}`,
  declaredInvalid: 'Type a positive area in m² with at most 6 decimals, or leave it empty.',
  nameEmpty: 'Type a name.',

  detailsHeading: (name: string): string => `Selected: ${name}`,
  description: 'Description',
  cornersCaption: (name: string): string =>
    `Corners of ${name}, EPSG:3812 (Belgian Lambert 2008) metres`,
  colCorner: 'Corner',
  colEast: 'East (m)',
  colNorth: 'North (m)',
  colWgs84: 'WGS84 (lat, lon)',
  colActions: 'Actions',
  eastOf: (i: number): string => `East of ${corner(i)} in metres`,
  northOf: (i: number): string => `North of ${corner(i)} in metres`,
  insert: 'Add after',
  remove: 'Remove',
  cornerSr: (i: number): string => ` ${corner(i)}`,
  deleteParcel: 'Delete parcel',
  coordinateInvalid: 'Type metres with at most 3 decimals, for example 649123.456.',
  cornerHint: 'Press Enter or leave the field to apply a coordinate. Escape restores it.',

  splitHeading: 'Split',
  splitNeedsSelection: 'Select a parcel to split or divide it.',
  cutHeading: (name: string): string => `Cut line for ${name}`,
  cutPointsPlaced: (n: number): string => `${n} ${n === 1 ? 'point' : 'points'} placed.`,
  cutPointsCaption: 'Cut line points, EPSG:3812 (Belgian Lambert 2008) metres',
  planLinePointsCaption: (lineIndex: number): string =>
    `Points of line ${lineIndex + 1}, EPSG:3812 (Belgian Lambert 2008) metres`,
  colPoint: 'Point',
  cutPointEastOf: (i: number): string => `East of ${cutPoint(i)} in metres`,
  cutPointNorthOf: (i: number): string => `North of ${cutPoint(i)} in metres`,
  cutPointSr: (i: number): string => ` ${cutPoint(i)}`,
  planPointEastOf: (lineIndex: number, i: number): string =>
    `East of ${planPoint(lineIndex, i)} in metres`,
  planPointNorthOf: (lineIndex: number, i: number): string =>
    `North of ${planPoint(lineIndex, i)} in metres`,
  planPointSr: (lineIndex: number, i: number): string => ` ${planPoint(lineIndex, i)}`,
  addCutPointLegend: 'Add a cut point by coordinates (EPSG:3812 metres)',
  addPoint: 'Add point',
  finishLine: 'Finish line',
  removeLastPoint: 'Remove last point',
  cancelCut: 'Cancel cut',
  clearLine: 'Clear line',
  cannotFinishCut: (reason: string): string => `Cannot finish yet: ${reason}.`,
  startPlan: 'Start split plan',
  planHeading: (name: string): string => `Split plan for ${name}`,
  planLines: 'Cut lines',
  newCutLineHeading: 'New cut line',
  noLines: 'No cut lines yet. Click points on the map or add points below, then press Finish line.',
  lineText: (i: number, count: number, points: string): string =>
    `Line ${i + 1} (${count} points): ${points}`,
  lineSr: (i: number): string => ` line ${i + 1}`,
  editPoints: 'Edit points',
  editPointsSr: (i: number): string => ` of line ${i + 1}`,
  point: (east: string, north: string): string => `(${east}, ${north})`,
  previewHeading: 'Preview',
  pieceText: (i: number, area: string): string => `Piece ${i + 1}: ${area}`,
  cannotApply: (reason: string): string => `Cannot apply yet: ${reason}.`,
  applyPlan: 'Apply split plan',
  cancelPlan: 'Cancel split plan',

  divideLegend: 'Divide by area',
  divideMode: 'Divide how',
  divideSplitOff: 'Split off an area',
  divideEqual: 'Equal parts',
  divideArea: 'Area to split off (m²)',
  divideParts: 'Number of parts',
  divideAngle: 'Angle in degrees (optional)',
  divideAngleHint: 'Counter-clockwise from east. Empty: perpendicular to the longest edge.',
  previewDivide: 'Preview divide',
  divideHeading: (name: string): string => `Divide preview for ${name}`,
  applyDivide: 'Apply divide',
  cancelDivide: 'Cancel divide',
  divideAreaInvalid: 'Type a positive area in m² with at most 6 decimals.',
  dividePartsInvalid: 'Type a whole number from 2 to 1000.',
  divideAngleInvalid: 'Type an angle in degrees, or leave it empty.',

  valueError: (reason: string): string => `The value could not be loaded: ${reason}.`,
} as const;
