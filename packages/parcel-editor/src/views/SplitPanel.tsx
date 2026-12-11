import {
  area2,
  type DivideTarget,
  type GridLine,
  type ValidPolygon,
} from '@kristofsbe/parcel-geom';
import { useState, type FormEvent } from 'react';
import { formatMetres, parseMetres, parseSquareMetres } from '../coordinates.ts';
import { formatArea, REASON_TEXT, type Outcome, type Parcel } from '../state/index.ts';
import { UI } from '../text.ts';
import type { EditorController } from './controller.ts';
import { Button, css, Field, InlineRefusal, Sr } from './fields.tsx';

const pointText = (p: readonly [number, number]): string =>
  UI.point(formatMetres(p[0]), formatMetres(p[1]));

/** Focus the first piece's name after a split, so pieces can be renamed at once. */
const focusFirstPiece =
  (id: EditorController['id'], fallback: string) =>
  (outcome: Outcome): string =>
    outcome.ok && outcome.effect.kind === 'split'
      ? id('name', outcome.effect.pieceIds[0] ?? '')
      : fallback;

function Pieces({ pieces }: { pieces: readonly ValidPolygon[] }) {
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

/** Split plan (several cut lines, one undo step) and divide by area for the selected parcel. */
export function SplitPanel({ editor, parcel }: { editor: EditorController; parcel: Parcel }) {
  const { state, run, id } = editor;
  const draft = state.draft;
  const startId = id('plan', 'start');

  if (draft.kind === 'split-plan' && draft.targetId === parcel.id) {
    return (
      <PlanEditor editor={editor} parcel={parcel} lines={draft.lines} preview={draft.preview} />
    );
  }
  if (draft.kind === 'divide-preview' && draft.targetId === parcel.id) {
    const source = id('divide');
    const command = {
      type: 'divideByArea' as const,
      parcelId: parcel.id,
      target: draft.target,
      ...(draft.angleDeg === null ? {} : { angleDeg: draft.angleDeg }),
    };
    return (
      <section className={css.section} aria-labelledby={id('divide-heading')}>
        <h2 id={id('divide-heading')} tabIndex={-1} className={css.heading}>
          {UI.divideHeading(parcel.name)}
        </h2>
        <h3 className="pe:m-0 pe:text-sm pe:font-semibold">{UI.previewHeading}</h3>
        <Pieces pieces={draft.pieces} />
        <InlineRefusal text={editor.refusalFor(source)} />
        <div className={css.row}>
          <Button
            id={id('divide', 'apply')}
            variant="primary"
            onClick={() =>
              run(command, { source, focus: focusFirstPiece(id, id('divide', 'apply')) })
            }
          >
            {UI.applyDivide}
          </Button>
          <Button
            id={id('divide', 'cancel')}
            aria-keyshortcuts="Escape"
            onClick={() => run({ type: 'cancelDraft' }, { source, focus: () => startId })}
          >
            {UI.cancelDivide}
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section className={css.section} aria-labelledby={id('split-heading')}>
      <h2 id={id('split-heading')} tabIndex={-1} className={css.heading}>
        {UI.splitHeading}
      </h2>
      <InlineRefusal text={editor.refusalFor(startId)} />
      <div>
        <Button
          id={startId}
          onClick={() =>
            run(
              { type: 'startSplitPlan', parcelId: parcel.id },
              { source: startId, focus: (o) => (o.ok ? id('plan-heading') : startId) },
            )
          }
        >
          {UI.startPlan}
        </Button>
      </div>
      <DivideForm editor={editor} parcel={parcel} />
    </section>
  );
}

function PlanEditor({
  editor,
  parcel,
  lines,
  preview,
}: {
  editor: EditorController;
  parcel: Parcel;
  lines: readonly GridLine[];
  preview: Extract<EditorController['state']['draft'], { kind: 'split-plan' }>['preview'];
}) {
  const { run, id } = editor;
  const source = id('plan');
  const fieldIds = ['start-east', 'start-north', 'end-east', 'end-north'] as const;
  const labels = [UI.startEast, UI.startNorth, UI.endEast, UI.endNorth];
  const [texts, setTexts] = useState(['', '', '', '']);
  const [errors, setErrors] = useState<(string | null)[]>([null, null, null, null]);

  const addLine = (event: FormEvent): void => {
    event.preventDefault();
    const values = texts.map(parseMetres);
    setErrors(values.map((v) => (v === undefined ? UI.coordinateInvalid : null)));
    const [ax, ay, bx, by] = values;
    if (ax === undefined || ay === undefined || bx === undefined || by === undefined) {
      editor.say(UI.coordinateInvalid, 'alert');
      return;
    }
    run(
      {
        type: 'addPlanLine',
        line: [
          [ax, ay],
          [bx, by],
        ],
      },
      {
        source,
        focus: (o) => {
          if (o.ok) setTexts(['', '', '', '']);
          return id('plan', fieldIds[0]);
        },
      },
    );
  };

  return (
    <section className={css.section} aria-labelledby={id('plan-heading')}>
      <h2 id={id('plan-heading')} tabIndex={-1} className={css.heading}>
        {UI.planHeading(parcel.name)}
      </h2>
      <p className={`pe:m-0 ${css.hint}`}>{UI.hintPlan}</p>
      <h3 className="pe:m-0 pe:text-sm pe:font-semibold">{UI.planLines}</h3>
      {lines.length === 0 ? (
        <p className={`pe:m-0 ${css.hint}`}>{UI.noLines}</p>
      ) : (
        <ol className="pe:m-0 pe:flex pe:list-none pe:flex-col pe:gap-1 pe:p-0">
          {lines.map((l, i) => (
            <li key={i} className="pe:flex pe:flex-wrap pe:items-center pe:gap-2 pe:text-sm">
              <span className={css.number}>{UI.lineText(i, pointText(l[0]), pointText(l[1]))}</span>
              <Button
                id={id('plan', 'line', i, 'remove')}
                onClick={() =>
                  run(
                    { type: 'removePlanLine', index: i },
                    {
                      source,
                      focus: (o) =>
                        o.ok && lines.length > 1
                          ? id('plan', 'line', Math.min(i, lines.length - 2), 'remove')
                          : id('plan', fieldIds[0]),
                    },
                  )
                }
              >
                {UI.remove}
                <Sr>{UI.lineSr(i)}</Sr>
              </Button>
            </li>
          ))}
        </ol>
      )}
      <form onSubmit={addLine} noValidate>
        <fieldset className={css.fieldset}>
          <legend className={css.legend}>{UI.addLineLegend}</legend>
          <div className={css.row}>
            {fieldIds.map((f, k) => (
              <Field
                key={f}
                id={id('plan', f)}
                label={labels[k] ?? f}
                value={texts[k] ?? ''}
                onChange={(text) => setTexts((t) => t.with(k, text))}
                error={errors[k] ?? null}
              />
            ))}
            <Button type="submit">{UI.addLine}</Button>
          </div>
        </fieldset>
      </form>
      <InlineRefusal text={editor.refusalFor(source)} />
      <h3 className="pe:m-0 pe:text-sm pe:font-semibold">{UI.previewHeading}</h3>
      {preview.ok ? (
        <Pieces pieces={preview.pieces} />
      ) : (
        <p className={`pe:m-0 ${css.hint}`}>{UI.cannotApply(REASON_TEXT[preview.reason])}</p>
      )}
      <div className={css.row}>
        <Button
          id={id('plan', 'apply')}
          variant="primary"
          onClick={() =>
            run(
              { type: 'applySplitPlan' },
              { source, focus: focusFirstPiece(id, id('plan', 'apply')) },
            )
          }
        >
          {UI.applyPlan}
        </Button>
        <Button
          id={id('plan', 'cancel')}
          aria-keyshortcuts="Escape"
          onClick={() => run({ type: 'cancelDraft' }, { source, focus: () => id('plan', 'start') })}
        >
          {UI.cancelPlan}
        </Button>
      </div>
    </section>
  );
}

function DivideForm({ editor, parcel }: { editor: EditorController; parcel: Parcel }) {
  const { run, id } = editor;
  const source = id('divide');
  const [mode, setMode] = useState<DivideTarget['mode']>('equal-parts');
  const [amount, setAmount] = useState('');
  const [angle, setAngle] = useState('');
  const [errors, setErrors] = useState<{ amount?: string; angle?: string }>({});

  const preview = (event: FormEvent): void => {
    event.preventDefault();
    const next: { amount?: string; angle?: string } = {};
    let target: DivideTarget | undefined;
    if (mode === 'split-off') {
      const mm2 = parseSquareMetres(amount);
      if (typeof mm2 === 'number' && mm2 > 0) target = { mode, targetMm2: mm2 };
      else next.amount = UI.divideAreaInvalid;
    } else {
      const parts = /^\s*\d+\s*$/.test(amount) ? Number(amount) : NaN;
      if (Number.isInteger(parts) && parts >= 2 && parts <= 1000) target = { mode, parts };
      else next.amount = UI.dividePartsInvalid;
    }
    let angleDeg: number | undefined;
    if (angle.trim() !== '') {
      const a = Number(angle.trim().replace(',', '.'));
      if (Number.isFinite(a)) angleDeg = a;
      else next.angle = UI.divideAngleInvalid;
    }
    setErrors(next);
    if (target === undefined || next.angle !== undefined) {
      editor.say(next.amount ?? next.angle ?? '', 'alert');
      return;
    }
    run(
      {
        type: 'previewDivide',
        parcelId: parcel.id,
        target,
        ...(angleDeg === undefined ? {} : { angleDeg }),
      },
      { source, focus: (o) => (o.ok ? id('divide-heading') : id('divide', 'preview')) },
    );
  };

  const radio = (value: DivideTarget['mode'], label: string) => (
    <label className="pe:flex pe:items-center pe:gap-1 pe:text-sm pe:text-gray-900">
      <input
        type="radio"
        name={id('divide', 'mode')}
        value={value}
        checked={mode === value}
        onChange={() => setMode(value)}
        className="pe:focus-visible:outline-3 pe:focus-visible:outline-offset-2 pe:focus-visible:outline-blue-700"
      />
      {label}
    </label>
  );

  return (
    <form onSubmit={preview} noValidate>
      <fieldset className={css.fieldset}>
        <legend className={css.legend}>{UI.divideLegend}</legend>
        <fieldset className="pe:m-0 pe:flex pe:flex-wrap pe:gap-4 pe:border-0 pe:p-0">
          <legend className={css.srOnly}>{UI.divideMode}</legend>
          {radio('equal-parts', UI.divideEqual)}
          {radio('split-off', UI.divideSplitOff)}
        </fieldset>
        <div className="pe:flex pe:flex-wrap pe:items-start pe:gap-2">
          <Field
            id={id('divide', 'amount')}
            label={mode === 'split-off' ? UI.divideArea : UI.divideParts}
            inputMode={mode === 'split-off' ? 'decimal' : 'numeric'}
            value={amount}
            onChange={setAmount}
            error={errors.amount ?? null}
          />
          <Field
            id={id('divide', 'angle')}
            label={UI.divideAngle}
            value={angle}
            onChange={setAngle}
            hint={UI.divideAngleHint}
            error={errors.angle ?? null}
          />
        </div>
        <InlineRefusal text={editor.refusalFor(source)} />
        <div>
          <Button id={id('divide', 'preview')} type="submit">
            {UI.previewDivide}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
