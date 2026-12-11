import { REASON_TEXT, type Outcome, type Parcel } from '../state/index.ts';
import { UI } from '../text.ts';
import type { EditorController } from './controller.ts';
import { CutLinePointsTable, CutPointAddForm, Pieces } from './CutLineTable.tsx';
import { Button, css, InlineRefusal } from './fields.tsx';

const focusFirstPiece =
  (id: EditorController['id'], fallback: string) =>
  (outcome: Outcome): string =>
    outcome.ok && outcome.effect.kind === 'split'
      ? id('name', outcome.effect.pieceIds[0] ?? '')
      : fallback;

/** Single cut line panel: point table, add-point form, live preview, finish/undo/cancel. */
export function CutPanel({ editor, parcel }: { editor: EditorController; parcel: Parcel }) {
  const { state, run, id } = editor;
  const active =
    state.draft.kind === 'cutting' && state.draft.targetId === parcel.id ? state.draft : null;
  const points = active?.points ?? [];
  const preview = active?.preview ?? null;
  const source = id('cut');
  const eastId = id('cut-add', 'east');

  return (
    <section className={css.section} aria-labelledby={id('cut-heading')}>
      <h2 id={id('cut-heading')} tabIndex={-1} className={css.heading}>
        {UI.cutHeading(parcel.name)}
      </h2>
      <p className={`pe:m-0 ${css.hint}`}>{UI.cutPointsPlaced(points.length)}</p>
      {points.length === 0 ? null : (
        <CutLinePointsTable
          editor={editor}
          points={points}
          source={source}
          idPrefix="cut-pt"
          emptyFocusId={eastId}
        />
      )}
      <CutPointAddForm editor={editor} source={source} idPrefix="cut-add" parcelId={parcel.id} />
      {points.length >= 2 && preview !== null ? (
        <>
          <h3 className="pe:m-0 pe:text-sm pe:font-semibold">{UI.previewHeading}</h3>
          {preview.ok ? (
            <Pieces pieces={preview.pieces} />
          ) : (
            <p className={`pe:m-0 ${css.hint}`}>
              {UI.cannotFinishCut(REASON_TEXT[preview.reason])}
            </p>
          )}
        </>
      ) : null}
      <InlineRefusal text={editor.refusalFor(source)} />
      <div className={css.row}>
        <Button
          id={id('cut', 'finish')}
          variant="primary"
          aria-keyshortcuts="Enter"
          onClick={() =>
            run(
              { type: 'finishCutLine' },
              { source, focus: focusFirstPiece(id, id('cut', 'finish')) },
            )
          }
        >
          {UI.finishLine}
        </Button>
        <Button
          id={id('cut', 'undo-point')}
          onClick={() =>
            run({ type: 'removeLastCutPoint' }, { source, focus: () => id('cut', 'undo-point') })
          }
        >
          {UI.removeLastPoint}
        </Button>
        <Button
          id={id('cut', 'cancel')}
          aria-keyshortcuts="Escape"
          onClick={() =>
            run({ type: 'cancelCutLine' }, { source, focus: () => id('cut', 'cancel') })
          }
        >
          {UI.cancelCut}
        </Button>
      </div>
    </section>
  );
}
