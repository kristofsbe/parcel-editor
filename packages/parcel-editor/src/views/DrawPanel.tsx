import { useState, type FormEvent } from 'react';
import { formatMetres, parseMetres } from '../coordinates.ts';
import { UI } from '../text.ts';
import type { EditorController } from './controller.ts';
import { Button, css, Field, InlineRefusal } from './fields.tsx';

/** The parcel being drawn: corners so far, a typed corner, finish, undo a corner, cancel. */
export function DrawPanel({ editor }: { editor: EditorController }) {
  const { state, run, id } = editor;
  const points = state.draft.kind === 'drawing' ? state.draft.points : [];
  const [east, setEast] = useState('');
  const [north, setNorth] = useState('');
  const [errors, setErrors] = useState<{ east?: string; north?: string }>({});
  const source = id('draw');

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
    run({ type: 'placeCorner', point: [x, y] }, { source, focus: () => id('draw', 'east') });
  };

  return (
    <section className={css.section} aria-labelledby={id('draw-heading')}>
      <h2 id={id('draw-heading')} tabIndex={-1} className={css.heading}>
        {UI.drawHeading}
      </h2>
      <p className={`pe:m-0 ${css.hint}`}>{UI.cornersPlaced(points.length)}</p>
      {points.length === 0 ? null : (
        <ol className="pe:m-0 pe:pl-6 pe:text-sm pe:text-gray-900">
          {points.map((p, i) => (
            <li key={i} className={css.number}>
              {UI.placedCorner(i, formatMetres(p[0]), formatMetres(p[1]))}
            </li>
          ))}
        </ol>
      )}
      <form onSubmit={add} noValidate>
        <fieldset className={css.fieldset}>
          <legend className={css.legend}>{UI.addCornerLegend}</legend>
          <div className={css.row}>
            <Field
              id={id('draw', 'east')}
              label={UI.east}
              value={east}
              onChange={setEast}
              error={errors.east ?? null}
            />
            <Field
              id={id('draw', 'north')}
              label={UI.north}
              value={north}
              onChange={setNorth}
              error={errors.north ?? null}
            />
            <Button type="submit">{UI.addCorner}</Button>
          </div>
        </fieldset>
      </form>
      <InlineRefusal text={editor.refusalFor(source)} />
      <div className={css.row}>
        <Button
          id={id('draw', 'finish')}
          variant="primary"
          onClick={() =>
            run(
              { type: 'closeDraft' },
              {
                source,
                focus: (o) =>
                  o.ok && o.effect.kind === 'parcel-created'
                    ? id('name', o.effect.parcelId)
                    : id('draw', 'finish'),
              },
            )
          }
        >
          {UI.finishParcel}
        </Button>
        <Button
          id={id('draw', 'undo-corner')}
          onClick={() =>
            run({ type: 'removeLastCorner' }, { source, focus: () => id('draw', 'undo-corner') })
          }
        >
          {UI.removeLastCorner}
        </Button>
        <Button
          id={id('draw', 'cancel')}
          aria-keyshortcuts="Escape"
          onClick={() =>
            run({ type: 'cancelDraft' }, { source, focus: () => id('draw', 'cancel') })
          }
        >
          {UI.cancelDrawing}
        </Button>
      </div>
    </section>
  );
}
