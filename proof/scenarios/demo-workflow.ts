// Demo workflow scenario: list -> create a set -> draw a parcel by typed
// corners -> split it -> save -> reload (the saved set comes back exactly) ->
// an unsaved rename survives a reload as a draft and is restored -> save
// again; the list shows the set. A self-crossing corner is refused in the
// editor with its reason; stored parcels that are not valid (written by
// something else) block saving with the reason.
import type { Page } from 'playwright';
import { openDemo, until } from '../browser.ts';
import {
  addPlanLine,
  alertText,
  type Corner,
  cornersOf,
  editorReady,
  parcelNames,
  samplePoint,
  selectedCorners,
  setIdOf,
  settledDraftJson,
  typeAndApply,
  waitForStatus,
} from '../demo.ts';
import { type Assertion, type ScenarioContext, check, mulberry32 } from '../lib.ts';

export const covers = ['apps/demo/**', 'pnpm-lock.yaml'];

const SETS_KEY = 'parcel-editor-demo/v1/sets';
const SET_NAME = 'Workflow proof';

interface StoredSet {
  id: string;
  name: string;
  revision: number;
  value: { features: { geometry: { coordinates: number[][][] } }[] };
}

/** The stored set with this id, straight from localStorage. */
async function storedSet(page: Page, id: string): Promise<StoredSet | null> {
  const raw = await page.evaluate((key) => localStorage.getItem(key), SETS_KEY);
  const doc = JSON.parse(raw ?? 'null') as { sets?: StoredSet[] } | null;
  return doc?.sets?.find((s) => s.id === id) ?? null;
}

/** The text of the demo's own live regions (outside the editor and the place search). */
async function demoMessage(page: Page, role: 'status' | 'alert'): Promise<string> {
  const texts = await page
    .locator(`main [role="${role}"]:not([data-pe-live]):not([role="search"] *)`)
    .evaluateAll((els) => els.map((el) => (el.textContent ?? '').trim()));
  return texts.filter(Boolean).join(' | ');
}

/** The cells of the list row of a set: name, parcels, total area. */
async function listRow(page: Page, name: string): Promise<string[]> {
  const row = page.getByRole('row').filter({ has: page.getByRole('link', { name, exact: true }) });
  const cells = await row.locator('th, td').allTextContents();
  return cells.slice(0, 3).map((c) => c.trim());
}

export default async function demoWorkflow(ctx: ScenarioContext): Promise<Assertion[]> {
  const out: Assertion[] = [];
  const random = mulberry32(ctx.seed);
  const jitter = (max: number): number => Math.floor(random() * (max + 1));

  // Leaving with unsaved changes raises beforeunload: accept it and count it.
  const demo = await openDemo(ctx, { handleDialogs: true });
  const { page } = demo;
  let beforeUnload = 0;
  page.on('dialog', (dialog) => {
    if (dialog.type() === 'beforeunload') {
      beforeUnload += 1;
      void dialog.accept();
    } else {
      demo.errors.push(`unexpected dialog: ${dialog.type()} ${dialog.message()}`);
      void dialog.dismiss();
    }
  });
  out.push(demo.setup);

  // List: empty, then the sample set.
  await page.goto(demo.url('/'));
  await page.getByRole('heading', { name: 'Parcel sets', level: 1 }).waitFor();
  // The server renders the heading; the list loads in the browser after it.
  await page.getByRole('button', { name: 'Add the sample set' }).waitFor();
  const emptyShown = await page
    .getByText('No parcel sets are saved in this browser yet.')
    .isVisible();
  await page.getByRole('button', { name: 'Add the sample set' }).click();
  await page.getByRole('link', { name: 'Sample farm', exact: true }).waitFor();
  const sampleRow = await listRow(page, 'Sample farm');
  out.push(
    check(
      'list: empty at first, then the sample set with 5 parcels',
      emptyShown && sampleRow[1] === '5' && /^[\d,.]+ (?:m²|ha)$/.test(sampleRow[2] ?? ''),
      `empty message shown: ${emptyShown}; row: ${sampleRow.join(' | ')}`,
    ),
  );
  out.push(await demo.axe('list page'));

  // Create a set: it opens in the editor.
  await page.getByRole('textbox', { name: 'Name of the new set' }).fill(SET_NAME);
  await page.getByRole('button', { name: 'Create set' }).click();
  await editorReady(page);
  await page.getByRole('heading', { name: SET_NAME, level: 1 }).waitFor();
  const setId = setIdOf(page);

  // Find a place: one geocoder request (stubbed by the harness), focus on the
  // result, Enter moves the map there and gives it focus; the aerial photo is
  // on with its attribution.
  const search = page.getByRole('searchbox', { name: 'Address or place in Belgium' });
  await search.fill('Kerkstraat 1, Borgloon');
  await search.press('Enter');
  const place = page.getByRole('button', { name: 'Proof stub place, Haspengouw, Belgium' });
  await until(
    () =>
      place.evaluate(
        (el) =>
          el ===
          (globalThis as unknown as { document: { activeElement: unknown } }).document
            .activeElement,
      ),
    (focused) => focused,
    'focus on the first place found',
  );
  const foundText = (await page.getByRole('search').getByRole('status').textContent()) ?? '';
  await page.keyboard.press('Enter');
  await page
    .getByRole('search')
    .getByRole('status')
    .getByText(/^Map moved to /)
    .waitFor();
  const mapFocused = await page.evaluate(
    () =>
      (globalThis as unknown as { document: { activeElement: { tagName: string } | null } })
        .document.activeElement?.tagName === 'CANVAS',
  );
  const aerialOn = await page.getByRole('radio', { name: 'Aerial photo' }).isChecked();
  const attribution = await page.getByText('Aerial photo © Digitaal Vlaanderen').isVisible();
  out.push(
    check(
      'place search: one request, the place is focused, Enter moves the map and focuses it; aerial photo on with attribution',
      demo.network.geocoderQueries.length === 1 &&
        foundText.startsWith('1 place found.') &&
        mapFocused &&
        aerialOn &&
        attribution &&
        demo.network.tiles > 0,
      `queries ${JSON.stringify(demo.network.geocoderQueries)}; "${foundText}"; map focused: ${mapFocused}; aerial photo on: ${aerialOn}; attribution shown: ${attribution}; stub tiles: ${demo.network.tiles}`,
    ),
  );

  // Draw a parcel by typed corners (seeded size and place, near the sample origin).
  const x0 = 20 + jitter(30);
  const y0 = 20 + jitter(30);
  const x1 = x0 + 140 + jitter(40);
  const y1 = y0 + 80 + jitter(30);
  const corners = [
    samplePoint(x0, y0),
    samplePoint(x1, y0),
    samplePoint(x1, y1),
    samplePoint(x0, y1),
  ];
  await page.getByRole('radio', { name: 'Draw a parcel' }).click();
  for (const [i, [east, north]] of corners.entries()) {
    await page.getByRole('textbox', { name: 'East (m)', exact: true }).fill(east);
    await page.getByRole('textbox', { name: 'North (m)', exact: true }).fill(north);
    await page.getByRole('button', { name: 'Add corner', exact: true }).click();
    await waitForStatus(page, `Corner ${i + 1} placed.`);
  }
  await page.getByRole('button', { name: 'Finish parcel', exact: true }).click();
  const created = await waitForStatus(page, /^Parcel 1 created, .+\.$/);
  const drawn = await selectedCorners(page);
  const drawnValue = await settledDraftJson(page, (json) => json.includes('Parcel 1'));

  // A self-crossing outline is refused in the editor, with the reason.
  const ne = corners[2];
  const neIndex = drawn.findIndex((c) => c.east === ne?.[0] && c.north === ne[1]);
  const crossEast = samplePoint(x0 - 20, 0)[0];
  await typeAndApply(
    page.getByRole('textbox', { name: `East of corner ${neIndex + 1} in metres`, exact: true }),
    crossEast,
  );
  const refusal = await waitForAlert(page);
  const afterRefusal = await settledDraftJson(page, (json) => json !== drawnValue, 500);
  await page.keyboard.press('Escape');
  out.push(
    check(
      'editor: a typed corner that makes the outline cross itself is refused with the reason; the value is unchanged',
      refusal === 'Coordinate not changed: the outline would cross itself.' &&
        afterRefusal === drawnValue,
      `${created} Corner ${neIndex + 1} east -> ${crossEast}: "${refusal}". Value unchanged: ${afterRefusal === drawnValue}.`,
    ),
  );

  // Split with one typed bent line through the middle (e.g. along a ditch).
  const cutX = x0 + Math.round((x1 - x0) * (0.35 + random() * 0.3));
  const midY = Math.round((y0 + y1) / 2);
  await page.getByRole('button', { name: 'Start split plan' }).click();
  await waitForStatus(page, 'Split plan for Parcel 1. Add cut lines.');
  await addPlanLine(page, 1, [
    samplePoint(cutX, y0 - 10),
    samplePoint(cutX + 8, midY),
    samplePoint(cutX, y1 + 10),
  ]);
  await page.getByRole('button', { name: 'Apply split plan' }).click();
  const split = await waitForStatus(page, /^Parcel 1 split into 2 pieces: /);
  const editedValue = await settledDraftJson(page, (json) => json.includes('Parcel 1.2'));
  const addedHeading = await page.getByRole('heading', { name: 'Added (2)' }).isVisible();
  const unsavedShown = await page.getByText('Unsaved changes.', { exact: true }).isVisible();
  out.push(
    check(
      'editor: one typed cut line splits the parcel; the page shows unsaved changes and the review lists 2 added parcels',
      (await parcelNames(page)).join() === 'Parcel 1.1,Parcel 1.2' && addedHeading && unsavedShown,
      `${split} Review "Added (2)": ${addedHeading}; "Unsaved changes.": ${unsavedShown}.`,
    ),
  );
  out.push(await demo.axe('editor with two pieces, unsaved'));

  // Save: the stored value is the editor value.
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('All changes saved.', { exact: true }).waitFor();
  const savedMessage = await demoMessage(page, 'status');
  const stored = await storedSet(page, setId);
  const storedJson = JSON.stringify(stored?.value ?? null);
  out.push(
    check(
      'save: "Saved 2 parcels." and the stored value equals the editor value',
      savedMessage === 'Saved 2 parcels.' && storedJson === editedValue && stored?.revision === 2,
      `status "${savedMessage}"; revision ${String(stored?.revision)}; stored value ${storedJson === editedValue ? 'identical to' : 'differs from'} the editor value`,
    ),
  );
  const piecesBefore = [await cornersOf(page, 'Parcel 1.1'), await cornersOf(page, 'Parcel 1.2')];

  // Reload: the saved set comes back exactly, nothing is pending.
  await page.reload();
  await editorReady(page);
  const piecesAfter = [await cornersOf(page, 'Parcel 1.1'), await cornersOf(page, 'Parcel 1.2')];
  const storedAfter = JSON.stringify((await storedSet(page, setId))?.value ?? null);
  const draftOffered = await page.getByRole('button', { name: 'Restore changes' }).count();
  out.push(
    check(
      'reload after saving: the same two pieces, corner for corner; no draft offered',
      sameLists(piecesBefore, piecesAfter) &&
        storedAfter === editedValue &&
        draftOffered === 0 &&
        (await page.getByText('All changes saved.', { exact: true }).isVisible()),
      `names ${(await parcelNames(page)).join(', ')}; corners ${sameLists(piecesBefore, piecesAfter) ? 'identical' : 'differ'}; ${beforeUnload} leave prompts so far`,
    ),
  );

  // An unsaved rename survives a reload as a draft and can be restored.
  const newName = `Barley ${1 + jitter(8)}`;
  await typeAndApply(
    page.getByRole('textbox', { name: 'Name of Parcel 1.1', exact: true }),
    newName,
  );
  await waitForStatus(page, `Renamed to ${newName}.`);
  const draftJson = await settledDraftJson(page, (json) => json.includes(newName));
  await page.reload();
  await page
    .getByRole('heading', { name: /^Unsaved changes from .+ were found in this browser\.$/ })
    .waitFor();
  await editorReady(page);
  const offeredWithSaved = (await parcelNames(page)).join();
  out.push(await demo.axe('editor with a draft on offer'));
  await page.getByRole('button', { name: 'Restore changes' }).click();
  await page.getByRole('textbox', { name: `Name of ${newName}`, exact: true }).waitFor();
  const restoredMessage = await demoMessage(page, 'status');
  const headingFocused = await page
    .getByRole('heading', { name: SET_NAME, level: 1 })
    .evaluate((el) => el === el.ownerDocument.activeElement);
  const restoredJson = await settledDraftJson(page, (json) => json === draftJson);
  out.push(
    check(
      'reload with unsaved changes: the leave prompt appears, the draft is offered and restored exactly',
      beforeUnload === 1 &&
        offeredWithSaved === 'Parcel 1.1,Parcel 1.2' &&
        restoredMessage === 'Unsaved changes restored.' &&
        restoredJson === draftJson &&
        headingFocused,
      `leave prompts: ${beforeUnload}; while offered the editor shows the saved names (${offeredWithSaved}); status "${restoredMessage}"; value ${restoredJson === draftJson ? 'identical to' : 'differs from'} the draft; focus on the heading: ${headingFocused}`,
    ),
  );
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('All changes saved.', { exact: true }).waitFor();
  const stored3 = await storedSet(page, setId);
  const draftLeft = await page.evaluate(
    (key) => localStorage.getItem(key),
    `parcel-editor-demo/v1/draft/${encodeURIComponent(setId)}`,
  );
  out.push(
    check(
      'save the restored draft: stored, draft cleared',
      JSON.stringify(stored3?.value ?? null) === draftJson &&
        stored3?.revision === 3 &&
        draftLeft === null,
      `revision ${String(stored3?.revision)}; draft ${draftLeft === null ? 'cleared' : 'still there'}`,
    ),
  );

  // Back to the list: the set is listed with its two parcels.
  await page.getByRole('link', { name: 'All parcel sets' }).click();
  await page.getByRole('link', { name: SET_NAME, exact: true }).waitFor();
  const row = await listRow(page, SET_NAME);
  out.push(
    check(
      'list: the saved set has 2 parcels with the area of the drawn parcel',
      row[1] === '2' && created.endsWith(`, ${row[2] ?? ''}.`),
      `${row.join(' | ')}; drawn: ${created}`,
    ),
  );

  // Stored parcels that are not valid (a bow tie, as if written by another
  // tool) are reported and block saving with the reason.
  const sampleId = await page.evaluate((key) => {
    const doc = JSON.parse(localStorage.getItem(key) ?? '{}') as {
      sets: {
        id: string;
        name: string;
        value: { features: { geometry: { coordinates: number[][][] } }[] };
      }[];
    };
    const sample = doc.sets.find((s) => s.name === 'Sample farm');
    const ring = sample?.value.features[0]?.geometry.coordinates[0];
    if (sample === undefined || ring === undefined || ring.length < 5) return null;
    const [a, b] = [ring[1], ring[2]];
    if (a === undefined || b === undefined) return null;
    ring[1] = b;
    ring[2] = a;
    localStorage.setItem(key, JSON.stringify(doc));
    return sample.id;
  }, SETS_KEY);
  if (sampleId === null) throw new Error('could not prepare the invalid sample set');
  await page.reload();
  await page.getByRole('link', { name: 'Sample farm', exact: true }).waitFor();
  const invalidRow = await listRow(page, 'Sample farm');
  await page.getByRole('link', { name: 'Sample farm', exact: true }).click();
  const storedAlert = page.getByText(/^The saved parcels of this set are not valid: /);
  await storedAlert.waitFor();
  const save = page.getByRole('button', { name: 'Save', exact: true });
  const disabled = await save.getAttribute('aria-disabled');
  const describedBy = (await save.getAttribute('aria-describedby')) ?? '';
  const description = ((await page.locator(`[id="${describedBy}"]`).textContent()) ?? '').trim();
  const revisionBefore = (await storedSet(page, sampleId))?.revision;
  // aria-disabled keeps the button focusable and pressable; it explains instead.
  await save.click({ force: true });
  await until(
    () => demoMessage(page, 'alert'),
    (t) => t.includes('Saving is blocked: '),
    'the blocked-save alert',
  );
  const blockedMessage = await demoMessage(page, 'alert');
  const revisionAfter = (await storedSet(page, sampleId))?.revision;
  out.push(
    check(
      'stored parcels that are not valid: listed as not valid, reported in the editor, saving blocked with the reason',
      invalidRow[2] === 'Not valid' &&
        disabled === 'true' &&
        /^Saving is blocked: The parcels are not valid: the outline would cross itself\.$/.test(
          description,
        ) &&
        blockedMessage.includes('Saving is blocked: The parcels are not valid: ') &&
        revisionBefore === revisionAfter,
      `list area cell "${invalidRow[2]}"; "${(await storedAlert.textContent())?.trim()}"; Save aria-disabled=${String(disabled)}, described as "${description}"; after pressing Save: "${blockedMessage}"; revision ${String(revisionBefore)} -> ${String(revisionAfter)}`,
    ),
  );
  out.push(await demo.axe('editor with stored parcels that are not valid'));
  out.push(await demo.noDrags());
  out.push(demo.noErrors());
  out.push(...(await demo.finish()));
  return out;
}

function sameLists(a: readonly Corner[][], b: readonly Corner[][]): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

async function waitForAlert(page: Page): Promise<string> {
  return (
    await until(
      () => alertText(page),
      (t) => t !== '',
      'the editor alert',
    )
  ).trim();
}
