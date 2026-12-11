import { area2, fromGrid, type GridPoint, type ValidPolygon } from '@kristofsbe/parcel-geom';
import { useState, type FormEvent } from 'react';
import { formatLatLon, formatMetres, parseMetres } from '../coordinates.ts';
import { formatArea } from '../state/index.ts';
import { UI } from '../text.ts';
import type { EditorController } from './controller.ts';
import { Button, CommitInput, css, Field, Sr } from './fields.tsx';

export function Pieces({ pieces }: { pieces: readonly ValidPolygon[] }) {
  return (
    <ol className="pe:m-0 pe:pl-6 pe:text-sm pe:text-gray-900">
      {pieces.map((p, i) => (
        <li key={i} className={css.number}>
          {UI.pieceText(i, formatArea(area2(p)))}
        </li>
      ))}
    </ol>
  );
}

/**
 * Table of points on a cut line (either the active cut line when `lineIndex` is
 * omitted, or committed line `lineIndex` of a split plan). Each coordinate can
 * be edited in place, a midpoint can be inserted after any point before the
 * last, and points can be removed.
 */
export function CutLinePointsTable({
  editor,
  points,
  source,
  idPrefix,
  lineIndex,
  emptyFocusId,
}: {
  editor: EditorController;
  points: readonly GridPoint[];
  source: string;
  idPrefix: string;
  /** Defined when editing a committed line in a split plan. */
  lineIndex?: number;
  /** Where focus moves when the last remaining point is removed. */
  emptyFocusId: string;
}) {
  const { run, id } = editor;
  const pointField = (i: number, axis: 'east' | 'north'): string => id(idPrefix, i, axis);
  const caption =
    lineIndex === undefined ? UI.cutPointsCaption : UI.planLinePointsCaption(lineIndex);
  const hintId = id(idPrefix, 'hint');

  const setCoordinate = (
    i: number,
    axis: 'east' | 'north',
    text: string,
    how: 'enter' | 'blur',
  ): string | null => {
    const mm = parseMetres(text);
    if (mm === undefined) {
      editor.say(UI.coordinateInvalid, 'alert');
      return UI.coordinateInvalid;
    }
    const [x, y] = points[i] as GridPoint;
    const point: GridPoint = axis === 'east' ? [mm, y] : [x, mm];
    const field = pointField(i, axis);
    const command =
      lineIndex === undefined
        ? ({ type: 'setCutPointCoordinate', index: i, point } as const)
        : ({ type: 'setPlanLinePoint', lineIndex, index: i, point } as const);
    run(command, {
      source: field,
      focus: how === 'enter' ? () => field : () => null,
    });
    return null;
  };

  return (
    <>
      <p id={hintId} className={`pe:m-0 ${css.hint}`}>
        {UI.cornerHint}
      </p>
      <div className="pe:overflow-x-auto">
        <table className={css.table} aria-describedby={hintId}>
          <caption className={css.caption}>{caption}</caption>
          <thead>
            <tr>
              <th scope="col" className={css.th}>
                {UI.colPoint}
              </th>
              <th scope="col" className={css.th}>
                {UI.colEast}
              </th>
              <th scope="col" className={css.th}>
                {UI.colNorth}
              </th>
              <th scope="col" className={css.th}>
                {UI.colWgs84}
              </th>
              <th scope="col" className={css.th}>
                {UI.colActions}
              </th>
            </tr>
          </thead>
          <tbody>
            {points.map((p, i) => {
              const eastId = pointField(i, 'east');
              const northId = pointField(i, 'north');
              const [lon, lat] = fromGrid(p);
              const eastLabel =
                lineIndex === undefined
                  ? UI.cutPointEastOf(i)
                  : UI.planPointEastOf(lineIndex, i);
              const northLabel =
                lineIndex === undefined
                  ? UI.cutPointNorthOf(i)
                  : UI.planPointNorthOf(lineIndex, i);
              const sr = lineIndex === undefined ? UI.cutPointSr(i) : UI.planPointSr(lineIndex, i);
              return (
                <tr key={i}>
                  <th scope="row" className={`${css.td} pe:text-left pe:font-normal`}>
                    {i + 1}
                  </th>
                  <td className={`${css.td} pe:min-w-36`}>
                    <CommitInput
                      id={eastId}
                      label={eastLabel}
                      labelHidden
                      inputMode="decimal"
                      value={formatMetres(p[0])}
                      error={editor.refusalFor(eastId)}
                      onCommit={(text, how) => setCoordinate(i, 'east', text, how)}
                    />
                  </td>
                  <td className={`${css.td} pe:min-w-36`}>
                    <CommitInput
                      id={northId}
                      label={northLabel}
                      labelHidden
                      inputMode="decimal"
                      value={formatMetres(p[1])}
                      error={editor.refusalFor(northId)}
                      onCommit={(text, how) => setCoordinate(i, 'north', text, how)}
                    />
                  </td>
                  <td className={`${css.td} ${css.number} pe:whitespace-nowrap`}>
                    {formatLatLon([lon, lat])}
                  </td>
                  <td className={css.td}>
                    <div className="pe:flex pe:gap-1">
                      {i < points.length - 1 ? (
                        <Button
                          id={id(idPrefix, i, 'insert')}
                          onClick={() =>
                            run(
                              lineIndex === undefined
                                ? { type: 'insertCutPoint', index: i }
                                : { type: 'insertPlanLinePoint', lineIndex, index: i },
                              {
                                source,
                                focus: (o) =>
                                  o.ok ? pointField(i + 1, 'east') : id(idPrefix, i, 'insert'),
                              },
                            )
                          }
                        >
                          {UI.insert}
                          <Sr>{sr}</Sr>
                        </Button>
                      ) : null}
                      <Button
                        id={id(idPrefix, i, 'remove')}
                        onClick={() =>
                          run(
                            lineIndex === undefined
                              ? { type: 'removeCutPoint', index: i }
                              : { type: 'removePlanLinePoint', lineIndex, index: i },
                            {
                              source,
                              focus: (o) => {
                                if (!o.ok) return id(idPrefix, i, 'remove');
                                return points.length > 1
                                  ? id(idPrefix, Math.min(i, points.length - 2), 'remove')
                                  : emptyFocusId;
                              },
                            },
                          )
                        }
                      >
                        {UI.remove}
                        <Sr>{sr}</Sr>
                      </Button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Form to append a cut point by EPSG:3812 coordinates (metres). */
export function CutPointAddForm({
  editor,
  source,
  idPrefix,
  parcelId,
}: {
  editor: EditorController;
  source: string;
  idPrefix: string;
  /** Target parcel for single-cut mode; omitted inside a split plan. */
  parcelId?: string;
}) {
  const { run, id } = editor;
  const [east, setEast] = useState('');
  const [north, setNorth] = useState('');
  const [errors, setErrors] = useState<{ east?: string; north?: string }>({});
  const eastId = id(idPrefix, 'east');
  const northId = id(idPrefix, 'north');

  const add = (event: FormEvent): void => {
    event.preventDefault();
    const x = parseMetres(east);
    const y = parseMetres(north);
    const next: { east?: string; north?: string } = {};
    if (x === undefined) next.east = UI.coordinateInvalid;
    if (y === undefined) next.north = UI.coordinateInvalid;
    setErrors(next);
    if (x === undefined || y === undefined) {
      editor.say(UI.coordinateInvalid, 'alert');
      return;
    }
    run(
      parcelId === undefined
        ? { type: 'placeCutPoint', point: [x, y] }
        : { type: 'placeCutPoint', parcelId, point: [x, y] },
      {
        source,
        focus: (o) => {
          if (o.ok) {
            setEast('');
            setNorth('');
          }
          return eastId;
        },
      },
    );
  };

  return (
    <form onSubmit={add} noValidate>
      <fieldset className={css.fieldset}>
        <legend className={css.legend}>{UI.addCutPointLegend}</legend>
        <div className={css.row}>
          <Field
            id={eastId}
            label={UI.east}
            value={east}
            onChange={setEast}
            error={errors.east ?? null}
          />
          <Field
            id={northId}
            label={UI.north}
            value={north}
            onChange={setNorth}
            error={errors.north ?? null}
          />
          <Button type="submit">{UI.addPoint}</Button>
        </div>
      </fieldset>
    </form>
  );
}
