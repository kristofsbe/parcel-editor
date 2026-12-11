// draft: needs Gemini pass
/**
 * Labels, hints and messages of the editor's views. Announcements of command
 * results live in state/text.ts.
 */

export const UI = {
  editorLabel: 'Parcel editor',
  mapLabel: 'Parcel map',
  map: 'Map',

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

  drawHeading: 'Drawing',
  cornersPlaced: (n: number): string => `${n} ${n === 1 ? 'corner' : 'corners'} placed.`,
  addCornerLegend: 'Add a corner by coordinates',
  addCorner: 'Add corner',
  finishParcel: 'Finish parcel',
  removeLastCorner: 'Remove last corner',
  cancelDrawing: 'Cancel drawing',

  history: 'History',
  undo: 'Undo',
  redo: 'Redo',

  shortcutsHeading: 'Keyboard shortcuts',
  shortcuts: [
    ['Ctrl+Z or Cmd+Z', 'Undo'],
    ['Shift+Ctrl+Z or Shift+Cmd+Z', 'Redo'],
    ['Escape', 'Cancel the drawing, split plan or divide preview'],
    ['Arrow keys, + and −', 'Pan and zoom the map when it has focus'],
  ] as const,

  parcelsHeading: 'Parcels',
  noParcels: 'No parcels yet. Draw one on the map or add corners by coordinates.',
  colName: 'Name',
  colArea: 'Area (measured)',
  colDeclared: 'Declared area (m²)',
  colActions: 'Actions',
  nameOf: (name: string): string => `Name of ${name}`,
  declaredOf: (name: string): string => `Declared area of ${name} in m²`,
  select: 'Select',
  selectParcel: (name: string): string => `Select ${name}`,
  declaredInvalid: 'Type a positive area in m² with at most 6 decimals, or leave it empty.',

  detailsHeading: (name: string): string => `Corners of ${name}`,
  description: 'Description',
  cornersCaption: (name: string): string =>
    `Corners of ${name}, EPSG:3812 (Belgian Lambert 2008) metres`,
  colCorner: 'Corner',
  colEast: 'East (m)',
  colNorth: 'North (m)',
  colWgs84: 'WGS84 (lat, lon)',
  eastOf: (i: number): string => `East of corner ${i + 1} in metres`,
  northOf: (i: number): string => `North of corner ${i + 1} in metres`,
  insertAfter: (i: number): string => `Add corner after corner ${i + 1}`,
  insert: 'Add after',
  removeCornerN: (i: number): string => `Remove corner ${i + 1}`,
  remove: 'Remove',
  deleteParcel: (name: string): string => `Delete ${name}`,
  coordinateInvalid: 'Type metres with at most 3 decimals, for example 649123.456.',
  cornerHint: 'Press Enter or leave the field to apply a coordinate.',

  splitHeading: 'Split',
  splitNeedsSelection: 'Select a parcel to split it.',
  startPlan: 'Start split plan',
  planHeading: (name: string): string => `Split plan for ${name}`,
  planLines: 'Cut lines',
  noLines: 'No cut lines yet. Click two end points on the map or type them below.',
  lineText: (i: number, a: string, b: string): string => `Line ${i + 1}: ${a} to ${b}`,
  removeLine: (i: number): string => `Remove line ${i + 1}`,
  addLineLegend: 'Add a cut line by coordinates (EPSG:3812 metres)',
  startEast: 'Start east (m)',
  startNorth: 'Start north (m)',
  endEast: 'End east (m)',
  endNorth: 'End north (m)',
  addLine: 'Add line',
  previewHeading: 'Preview',
  pieceText: (i: number, area: string): string => `Piece ${i + 1}: ${area}`,
  cannotApply: (reason: string): string => `Cannot apply: ${reason}.`,
  applyPlan: 'Apply split plan',
  cancelPlan: 'Cancel split plan',

  divideLegend: 'Divide by area',
  divideSplitOff: 'Split off an area',
  divideEqual: 'Divide into equal parts',
  divideArea: 'Area to split off (m²)',
  divideParts: 'Number of parts',
  divideAngle: 'Angle in degrees (optional)',
  divideAngleHint: 'Empty: perpendicular to the longest edge.',
  previewDivide: 'Preview divide',
  applyDivide: 'Apply divide',
  cancelDivide: 'Cancel divide',
  divideInvalid: 'Type a positive number.',

  outsideGrid: 'That point lies outside the Belgian Lambert 2008 grid.',
  selectFirst: 'Select a parcel first, then draw the cut line.',
} as const;
