import { always } from '@antithesishq/bombadil';
import { extract } from '@antithesishq/bombadil/browser';
export * from '@antithesishq/bombadil/browser/defaults';

const shownCount = extract((state) =>
  Number(state.document.getElementById('count')?.textContent ?? 'NaN'),
);
const rowCount = extract((state) => state.document.querySelectorAll('#rows tr').length);

// Planted bug in the fixture: "Remove last parcel" on an empty table makes the count negative.
export const count_matches_rows = always(() => shownCount.current === rowCount.current);
