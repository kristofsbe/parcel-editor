import type { Parcel } from '@kristofsbe/parcel-editor';

export interface ReviewChanges {
  readonly added: readonly Parcel[];
  readonly removed: readonly Parcel[];
  readonly changed: readonly Parcel[];
}

function sameParcel(a: Parcel, b: Parcel): boolean {
  return (
    a.name === b.name &&
    a.description === b.description &&
    a.parentId === b.parentId &&
    a.declaredAreaMm2 === b.declaredAreaMm2 &&
    JSON.stringify(a.polygon.ring) === JSON.stringify(b.polygon.ring)
  );
}

/** Parcels added, removed and changed since the last save, matched by id. */
export function reviewChanges(current: readonly Parcel[], saved: readonly Parcel[]): ReviewChanges {
  const before = new Map(saved.map((p) => [p.id, p]));
  const now = new Set(current.map((p) => p.id));
  return {
    added: current.filter((p) => !before.has(p.id)),
    removed: saved.filter((p) => !now.has(p.id)),
    changed: current.filter((p) => {
      const old = before.get(p.id);
      return old !== undefined && !sameParcel(p, old);
    }),
  };
}
