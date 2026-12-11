import { area2 } from '@kristofsbe/parcel-geom';
import { formatSquareMetresInput, parseSquareMetres } from '../coordinates.ts';
import { declaredAreaWarning, formatArea } from '../state/index.ts';
import { UI } from '../text.ts';
import type { EditorController } from './controller.ts';
import { Button, CommitInput, css, Sr } from './fields.tsx';

/** Parcel list: name, measured area, declared area with its warning, select. */
export function ParcelTable({ editor }: { editor: EditorController }) {
  const { state, run, id } = editor;
  const parcels = state.document.parcels;
  // Screen readers say "Field" and " field" the same way, so names that only
  // differ in case or spacing count as duplicates too.
  const key = (name: string): string => name.trim().replace(/\s+/g, ' ').toLowerCase();
  const counts = new Map<string, number>();
  for (const p of parcels) counts.set(key(p.name), (counts.get(key(p.name)) ?? 0) + 1);
  return (
    <section className={css.section} aria-labelledby={id('parcels-heading')}>
      <h2 id={id('parcels-heading')} tabIndex={-1} className={css.heading}>
        {UI.parcelsHeading}
      </h2>
      {parcels.length === 0 ? (
        <p className={`pe:m-0 ${css.hint}`}>{UI.noParcels}</p>
      ) : (
        <div className="pe:overflow-x-auto">
          <table className={css.table}>
            <caption className={`${css.caption} ${css.srOnly}`}>{UI.parcelsCaption}</caption>
            <thead>
              <tr>
                <th scope="col" className={css.th}>
                  {UI.colName}
                </th>
                <th scope="col" className={css.th}>
                  {UI.colArea}
                </th>
                <th scope="col" className={css.th}>
                  {UI.colDeclared}
                </th>
                <th scope="col" className={css.th}>
                  {UI.colSelect}
                </th>
              </tr>
            </thead>
            <tbody>
              {parcels.map((p, i) => {
                const ref = UI.parcelRef(p.name, (counts.get(key(p.name)) ?? 0) > 1 ? i + 1 : null);
                const nameId = id('name', p.id);
                const declaredId = id('declared', p.id);
                const warning = declaredAreaWarning(p).trim();
                const selected = state.selection === p.id;
                return (
                  <tr key={p.id} className={selected ? 'pe:bg-amber-50' : undefined}>
                    <td className={css.td}>
                      <CommitInput
                        id={nameId}
                        label={UI.nameOf(ref)}
                        labelHidden
                        value={p.name}
                        error={editor.refusalFor(nameId)}
                        onCommit={(text, how) => {
                          if (text.trim() === '') return UI.nameEmpty;
                          run(
                            { type: 'rename', parcelId: p.id, name: text },
                            { source: nameId, focus: () => (how === 'enter' ? nameId : null) },
                          );
                          return null;
                        }}
                      />
                    </td>
                    <td className={`${css.td} ${css.number} pe:whitespace-nowrap`}>
                      {formatArea(area2(p.polygon))}
                    </td>
                    <td className={css.td}>
                      <CommitInput
                        id={declaredId}
                        label={UI.declaredOf(ref)}
                        labelHidden
                        inputMode="decimal"
                        value={
                          p.declaredAreaMm2 === undefined
                            ? ''
                            : formatSquareMetresInput(p.declaredAreaMm2)
                        }
                        error={editor.refusalFor(declaredId)}
                        {...(warning === '' ? {} : { describedBy: `${declaredId}-warning` })}
                        onCommit={(text, how) => {
                          const mm2 = parseSquareMetres(text);
                          if (mm2 === undefined || (mm2 !== null && mm2 <= 0)) {
                            editor.say(UI.declaredInvalid, 'alert');
                            return UI.declaredInvalid;
                          }
                          run(
                            { type: 'setDeclaredArea', parcelId: p.id, areaMm2: mm2 },
                            {
                              source: declaredId,
                              focus: () => (how === 'enter' ? declaredId : null),
                            },
                          );
                          return null;
                        }}
                      />
                      {warning === '' ? null : (
                        <p id={`${declaredId}-warning`} className={`pe:m-0 ${css.warning}`}>
                          {warning}
                        </p>
                      )}
                    </td>
                    <td className={css.td}>
                      <Button
                        id={id('select', p.id)}
                        aria-pressed={selected}
                        onClick={() =>
                          run(
                            { type: 'select', parcelId: selected ? null : p.id },
                            { focus: () => id('select', p.id) },
                          )
                        }
                      >
                        {UI.select}
                        <Sr>{UI.parcelSr(ref)}</Sr>
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
