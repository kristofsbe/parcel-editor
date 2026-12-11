import { fromGrid, vertices, type GridPoint } from '@kristofsbe/parcel-geom';
import { formatLatLon, formatMetres, parseMetres } from '../coordinates.ts';
import type { Outcome, Parcel } from '../state/index.ts';
import { UI } from '../text.ts';
import type { EditorController } from './controller.ts';
import { Button, CommitInput, css, InlineRefusal, Sr } from './fields.tsx';

/**
 * The selected parcel: description, its corners as exact EPSG:3812 metres
 * (typed with up to 3 decimals, stored as integer mm), WGS84 read-only,
 * insert and remove corners, delete the parcel.
 */
export function CornerTable({ editor, parcel }: { editor: EditorController; parcel: Parcel }) {
  const { run, id } = editor;
  const ring = vertices(parcel.polygon);
  const descriptionId = id('description', parcel.id);
  const deleteId = id('delete', parcel.id);
  const cornerField = (i: number, axis: 'east' | 'north'): string => id('corner', i, axis);

  /** Focus the edited corner where the reducer reports it (rings stay canonical). */
  const focusCorner =
    (axis: 'east' | 'north', fallback: string | null) =>
    (outcome: Outcome): string | null => {
      if (!outcome.ok) return fallback;
      const e = outcome.effect;
      return e.kind === 'corner-moved' || e.kind === 'corner-inserted'
        ? cornerField(e.index, axis)
        : fallback;
    };

  const setCoordinate = (
    i: number,
    axis: 'east' | 'north',
    text: string,
    how: 'enter' | 'blur',
  ) => {
    const mm = parseMetres(text);
    if (mm === undefined) {
      editor.say(UI.coordinateInvalid, 'alert');
      return UI.coordinateInvalid;
    }
    const [x, y] = ring[i] as GridPoint;
    const point: GridPoint = axis === 'east' ? [mm, y] : [x, mm];
    const field = cornerField(i, axis);
    run(
      { type: 'setCornerCoordinate', parcelId: parcel.id, index: i, point },
      { source: field, focus: how === 'enter' ? focusCorner(axis, field) : () => null },
    );
    return null;
  };

  return (
    <section className={css.section} aria-labelledby={id('details-heading')}>
      <h2 id={id('details-heading')} tabIndex={-1} className={css.heading}>
        {UI.detailsHeading(parcel.name)}
      </h2>
      <div className="pe:flex pe:flex-col pe:gap-1">
        <label htmlFor={descriptionId} className={css.label}>
          {UI.description}
        </label>
        <DescriptionField editor={editor} parcel={parcel} fieldId={descriptionId} />
      </div>
      <p id={id('corner-hint')} className={`pe:m-0 ${css.hint}`}>
        {UI.cornerHint}
      </p>
      <div className="pe:overflow-x-auto">
        <table className={css.table} aria-describedby={id('corner-hint')}>
          <caption className={css.caption}>{UI.cornersCaption(parcel.name)}</caption>
          <thead>
            <tr>
              <th scope="col" className={css.th}>
                {UI.colCorner}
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
            {ring.map((v, i) => {
              const east = cornerField(i, 'east');
              const north = cornerField(i, 'north');
              const [lon, lat] = fromGrid(v);
              return (
                <tr key={i}>
                  <th scope="row" className={`${css.td} pe:text-left pe:font-normal`}>
                    {i + 1}
                  </th>
                  <td className={`${css.td} pe:min-w-36`}>
                    <CommitInput
                      id={east}
                      label={UI.eastOf(i)}
                      labelHidden
                      inputMode="decimal"
                      value={formatMetres(v[0])}
                      error={editor.refusalFor(east)}
                      onCommit={(text, how) => setCoordinate(i, 'east', text, how)}
                    />
                  </td>
                  <td className={`${css.td} pe:min-w-36`}>
                    <CommitInput
                      id={north}
                      label={UI.northOf(i)}
                      labelHidden
                      inputMode="decimal"
                      value={formatMetres(v[1])}
                      error={editor.refusalFor(north)}
                      onCommit={(text, how) => setCoordinate(i, 'north', text, how)}
                    />
                  </td>
                  <td className={`${css.td} ${css.number} pe:whitespace-nowrap`}>
                    {formatLatLon([lon, lat])}
                  </td>
                  <td className={css.td}>
                    <div className="pe:flex pe:gap-1">
                      <Button
                        id={id('corner', i, 'insert')}
                        onClick={() =>
                          run(
                            { type: 'insertCorner', parcelId: parcel.id, edge: i },
                            {
                              source: id('corners'),
                              focus: focusCorner('east', id('corner', i, 'insert')),
                            },
                          )
                        }
                      >
                        {UI.insert}
                        <Sr>{UI.cornerSr(i)}</Sr>
                      </Button>
                      <Button
                        id={id('corner', i, 'remove')}
                        onClick={() =>
                          run(
                            { type: 'removeCorner', parcelId: parcel.id, index: i },
                            {
                              source: id('corners'),
                              focus: (outcome) =>
                                id(
                                  'corner',
                                  outcome.ok ? Math.min(i, ring.length - 2) : i,
                                  'remove',
                                ),
                            },
                          )
                        }
                      >
                        {UI.remove}
                        <Sr>{UI.cornerSr(i)}</Sr>
                      </Button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <InlineRefusal text={editor.refusalFor(id('corners')) ?? editor.refusalFor(deleteId)} />
      <div>
        <Button
          id={deleteId}
          variant="danger"
          onClick={() =>
            run(
              { type: 'deleteParcel', parcelId: parcel.id },
              { source: deleteId, focus: (o) => (o.ok ? id('parcels-heading') : deleteId) },
            )
          }
        >
          {UI.deleteParcel}
          <Sr>{UI.parcelSr(parcel.name)}</Sr>
        </Button>
      </div>
    </section>
  );
}

function DescriptionField({
  editor,
  parcel,
  fieldId,
}: {
  editor: EditorController;
  parcel: Parcel;
  fieldId: string;
}) {
  return (
    <textarea
      key={`${parcel.id}:${parcel.description}`}
      id={fieldId}
      rows={2}
      className={css.input}
      defaultValue={parcel.description}
      onBlur={(event) => {
        const text = event.target.value;
        if (text !== parcel.description) {
          editor.run({ type: 'setDescription', parcelId: parcel.id, description: text });
        }
      }}
    />
  );
}
