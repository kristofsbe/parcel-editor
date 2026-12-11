import { always } from '@antithesishq/bombadil';
import { extract } from '@antithesishq/bombadil/browser';
export * from '@antithesishq/bombadil/browser/defaults';

const BAD_TEXT = /\b(?:NaN|undefined)\b/;

const mainRendered = extract((state) => {
  const main = state.document.querySelector('main#main');
  if (main === null) return false;
  if (state.document.getElementById('error-title') !== null) return false;
  return (main.textContent ?? '').trim().length > 0;
});

const badVisibleText = extract((state) => {
  const main = state.document.querySelector('main#main');
  if (main === null) return null;
  for (const el of main.querySelectorAll('td, p, li')) {
    const text = (el.textContent ?? '').trim();
    if (text !== '' && BAD_TEXT.test(text)) {
      return `${el.tagName.toLowerCase()}: ${text.slice(0, 80)}`;
    }
  }
  return null;
});

const invalidParcelRow = extract((state) => {
  const heading = state.document.querySelector('.pe-root h2[id$="-parcels-heading"]');
  const table = heading?.parentElement?.querySelector('table');
  if (table === null || table === undefined) return null;
  const rows = table.querySelectorAll('tbody tr');
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const nameInput = row.cells[0]?.querySelector('input');
    if (nameInput === null || nameInput === undefined) return `row ${i}: missing name input`;
    const isDirty = nameInput.getAttribute('data-pe-dirty') === 'true';
    if (!isDirty && nameInput.value.trim() === '') return `row ${i}: empty committed name`;
    const areaText = (row.cells[1]?.textContent ?? '').trim();
    if (areaText === '') return `row ${i}: empty measured area`;
  }
  return null;
});

const duplicateEditorId = extract((state) => {
  const root = state.document.querySelector('.pe-root');
  if (root === null) return null;
  const seen = new Set();
  for (const el of root.querySelectorAll('[id]')) {
    const id = el.getAttribute('id');
    if (id === null || id === '') continue;
    if (seen.has(id)) return id;
    seen.add(id);
  }
  return null;
});

export const main_stays_rendered = always(() => mainRendered.current === true);
export const no_nan_or_undefined_text = always(() => badVisibleText.current === null);
export const parcel_rows_have_name_and_area = always(() => invalidParcelRow.current === null);
export const no_duplicate_editor_ids = always(() => duplicateEditorId.current === null);
