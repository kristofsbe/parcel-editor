// draft: needs Gemini pass
/**
 * Labels, hints and messages of the editor's views. Announcements of command
 * results live in state/text.ts. Parts in `sr` are read by screen readers
 * only; they extend a visible label so the accessible name starts with it
 * (WCAG 2.5.3).
 */

const corner = (i: number): string => `corner ${i + 1}`;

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
  hintCutNoSelection: 'Select a parcel first, then click the two end points of the cut line.',
  hintCut: 'Click the two end points of the cut line, outside the parcel or on its edge.',
  hintPlan: 'Click the two end points of each cut line. The plan is applied in one step.',
  zoomToParcels: 'Zoom to parcels',
  backgroundLegend: 'Map background',
  backgroundNone: 'None',

  cutStarted: 'Start of the cut line placed. Click the end point.',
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
    ['Enter', 'Apply the value typed in a field'],
    ['Escape', 'Undo typing in a field; else cancel the drawing, split plan or divide preview'],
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
  startPlan: 'Start split plan',
  planHeading: (name: string): string => `Split plan for ${name}`,
  planLines: 'Cut lines',
  noLines: 'No cut lines yet. Click two end points on the map or type them below.',
  lineText: (i: number, a: string, b: string): string => `Line ${i + 1}: ${a} to ${b}`,
  lineSr: (i: number): string => ` line ${i + 1}`,
  point: (east: string, north: string): string => `(${east}, ${north})`,
  addLineLegend: 'Add a cut line by coordinates (EPSG:3812 metres)',
  startEast: 'Start east (m)',
  startNorth: 'Start north (m)',
  endEast: 'End east (m)',
  endNorth: 'End north (m)',
  addLine: 'Add line',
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
