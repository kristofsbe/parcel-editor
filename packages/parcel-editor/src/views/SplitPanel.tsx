import { type CutLine, type DivideTarget } from '@kristofsbe/parcel-geom';
import { useState, type FormEvent } from 'react';
import { formatMetres, parseSquareMetres } from '../coordinates.ts';
import { REASON_TEXT, type Outcome, type Parcel } from '../state/index.ts';
import { UI } from '../text.ts';
import type { EditorController } from './controller.ts';
import { CutLinePointsTable, CutPointAddForm, Pieces } from './CutLineTable.tsx';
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

/** Split plan (several cut lines, one undo step) and divide by area for the selected parcel. */
export function SplitPanel({ editor, parcel }: { editor: EditorController; parcel: Parcel }) {
  const { state, run, id } = editor;
  const draft = state.draft;
  const startId = id('plan', 'start');

  if (draft.kind === 'split-plan' && draft.targetId === parcel.id) {
    return (
      <PlanEditor
        editor={editor}
        parcel={parcel}
        lines={draft.lines}
        preview={draft.preview}
        pendingLine={draft.pendingLine}
        pendingPreview={draft.pendingPreview}
      />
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
  pendingLine,
  pendingPreview,
}: {
  editor: EditorController;
  parcel: Parcel;
  lines: readonly CutLine[];
  preview: Extract<EditorController['state']['draft'], { kind: 'split-plan' }>['preview'];
  pendingLine: Extract<EditorController['state']['draft'], { kind: 'split-plan' }>['pendingLine'];
  pendingPreview: Extract<
    EditorController['state']['draft'],
    { kind: 'split-plan' }
  >['pendingPreview'];
}) {
  const { run, id } = editor;
  const source = id('plan');
  const eastId = id('plan-add', 'east');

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
        <ol className="pe:m-0 pe:flex pe:list-none pe:flex-col pe:gap-2 pe:p-0">
          {lines.map((l, i) => (
            <li key={i} className="pe:flex pe:flex-col pe:gap-1 pe:text-sm">
              <div className="pe:flex pe:flex-wrap pe:items-center pe:gap-2">
                <span className={css.number}>
                  {UI.lineText(i, l.length, l.map(pointText).join(' → '))}
                </span>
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
                            : eastId,
                      },
                    )
                  }
                >
                  {UI.remove}
                  <Sr>{UI.lineSr(i)}</Sr>
                </Button>
              </div>
              <details className="pe:pl-2">
                <summary className="pe:cursor-pointer pe:text-sm pe:font-medium pe:text-blue-800 pe:focus-visible:outline-3 pe:focus-visible:outline-offset-2 pe:focus-visible:outline-blue-700">
                  {UI.editPoints}
                  <Sr>{UI.editPointsSr(i)}</Sr>
                </summary>
                <div className="pe:mt-2 pe:flex pe:flex-col pe:gap-2">
                  <CutLinePointsTable
                    editor={editor}
                    points={l}
                    source={source}
                    idPrefix={`plan-line-${i}-pt`}
                    lineIndex={i}
                    emptyFocusId={id('plan', 'line', i, 'remove')}
                  />
                </div>
              </details>
            </li>
          ))}
        </ol>
      )}
      <h3 className="pe:m-0 pe:text-sm pe:font-semibold">{UI.newCutLineHeading}</h3>
      <p className={`pe:m-0 ${css.hint}`}>{UI.cutPointsPlaced(pendingLine.length)}</p>
      {pendingLine.length === 0 ? null : (
        <CutLinePointsTable
          editor={editor}
          points={pendingLine}
          source={source}
          idPrefix="plan-pt"
          emptyFocusId={eastId}
        />
      )}
      <CutPointAddForm editor={editor} source={source} idPrefix="plan-add" />
      <div className={css.row}>
        <Button
          id={id('plan', 'finish-line')}
          aria-keyshortcuts="Enter"
          onClick={() =>
            run(
              { type: 'finishCutLine' },
              { source, focus: (o) => (o.ok ? eastId : id('plan', 'finish-line')) },
            )
          }
        >
          {UI.finishLine}
        </Button>
        <Button
          id={id('plan', 'undo-point')}
          onClick={() =>
            run({ type: 'removeLastCutPoint' }, { source, focus: () => id('plan', 'undo-point') })
          }
        >
          {UI.removeLastPoint}
        </Button>
        <Button
          id={id('plan', 'clear-line')}
          onClick={() => run({ type: 'cancelCutLine' }, { source, focus: () => eastId })}
        >
          {UI.clearLine}
        </Button>
      </div>
      <InlineRefusal text={editor.refusalFor(source)} />
      <h3 className="pe:m-0 pe:text-sm pe:font-semibold">{UI.previewHeading}</h3>
      {pendingLine.length >= 2 && pendingPreview !== null ? (
        pendingPreview.ok ? (
          <Pieces pieces={pendingPreview.pieces} />
        ) : (
          <>
            <p className={`pe:m-0 ${css.hint}`}>
              {UI.cannotFinishCut(REASON_TEXT[pendingPreview.reason])}
            </p>
            {preview.ok ? <Pieces pieces={preview.pieces} /> : null}
          </>
        )
      ) : preview.ok ? (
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
