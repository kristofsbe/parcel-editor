import type { Parcel } from '@kristofsbe/parcel-editor';
import { useId } from 'react';
import { reviewChanges } from '../store/review.ts';
import { formatArea, type ValueCheck } from '../store/value.ts';
import { TEXT } from '../text.ts';

export function Review({
  current,
  saved,
  dirty,
}: {
  readonly current: ValueCheck;
  readonly saved: ValueCheck;
  readonly dirty: boolean;
}) {
  const id = useId();
  if (!current.ok) return null;
  const savedParcels = saved.ok ? saved.document.parcels : [];
  const changes = reviewChanges(current.document.parcels, savedParcels);
  const names = new Map(
    [...savedParcels, ...current.document.parcels].map((p) => [p.id, p.name] as const),
  );
  const label = (p: Parcel) => {
    const parent = p.parentId === undefined ? undefined : names.get(p.parentId);
    return parent === undefined ? p.name : `${p.name} (${TEXT.edit.pieceOf(parent)})`;
  };
  const groups = [
    { title: TEXT.edit.reviewAdded, parcels: changes.added },
    { title: TEXT.edit.reviewRemoved, parcels: changes.removed },
    { title: TEXT.edit.reviewChanged, parcels: changes.changed },
  ].filter((g) => g.parcels.length > 0);

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-2 rounded border border-slate-300 bg-white p-4"
    >
      <h2 id={`${id}-title`} className="text-lg font-semibold">
        {TEXT.edit.reviewHeading}
      </h2>
      <p className="m-0 text-sm">
        {TEXT.edit.reviewTotals(
          current.parcelCount,
          formatArea(current.doubledAreaMm2),
          saved.ok ? saved.parcelCount : 0,
        )}
      </p>
      {!dirty || groups.length === 0 ? (
        <p className="m-0 text-sm">{TEXT.edit.reviewNone}</p>
      ) : (
        <>
          <p className="m-0 text-sm">{TEXT.edit.reviewIntro}</p>
          {groups.map((g) => (
            <div key={g.title}>
              <h3 className="text-base font-semibold">{`${g.title} (${g.parcels.length})`}</h3>
              <ul className="my-1 pl-6 text-sm">
                {g.parcels.map((p) => (
                  <li key={p.id}>{label(p)}</li>
                ))}
              </ul>
            </div>
          ))}
        </>
      )}
    </section>
  );
}
