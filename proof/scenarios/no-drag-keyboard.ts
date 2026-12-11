// Click-only and keyboard-only scenario, in the demo app: the same parcel
// done two ways.
//   (a) Click only: draw with single map clicks, remove a corner with its
//       button, bent cut with clicks, undo and redo with the buttons. No drag.
//   (b) Keyboard only, after a fresh page load: no mouse input at all. Type
//       the corners of the parcel from (a), change a coordinate in the corner
//       table, try a coordinate that would make the outline cross itself
//       (refused and announced), split with a typed cut line, undo and redo
//       with the shortcuts. Focus is checked after every action.
// Guidepup's virtual screen reader runs during (b); its transcript (simulated
// from the accessibility tree) is written to screen-reader-transcript.txt.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openDemo, until } from '../browser.ts';
import {
  alertText,
  area2,
  type Corner,
  cornersOf,
  editorReady,
  escapeRegExp,
  focusedLabel,
  hasFocus,
  m2,
  parcelNames,
  retype,
  selectedCorners,
  settledDraftJson,
  snapBound2,
  tabTo,
  toMm,
  waitForStatus,
} from '../demo.ts';
import { type Assertion, type ScenarioContext, check, mulberry32 } from '../lib.ts';
import {
  spokenPhraseLog,
  startScreenReader,
  stopScreenReader,
  transcriptText,
} from '../screen-reader.ts';

export const covers = ['apps/demo/**', 'pnpm-lock.yaml'];

const PARCEL = 'Parcel 1';

/** Metres with 3 decimals from whole millimetres. */
function metres(mm: bigint): string {
  const sign = mm < 0n ? '-' : '';
  const abs = mm < 0n ? -mm : mm;
  return `${sign}${abs / 1000n}.${(abs % 1000n).toString().padStart(3, '0')}`;
}

/** Geometry and names of the features in an editor value, without ids. */
function shapes(json: string): string {
  const value = JSON.parse(json) as {
    features: { geometry: unknown; properties: { name: string } }[];
  };
  return JSON.stringify(value.features.map((f) => [f.properties.name, f.geometry]));
}

function sameCorners(a: readonly Corner[], b: readonly Corner[]): boolean {
  const key = (list: readonly Corner[]) =>
    list
      .map((c) => `${c.east} ${c.north}`)
      .toSorted()
      .join();
  return key(a) === key(b);
}

export default async function noDragKeyboard(ctx: ScenarioContext): Promise<Assertion[]> {
  const out: Assertion[] = [];
  const random = mulberry32(ctx.seed);
  const jitter = (): number => Math.round((random() - 0.5) * 40);

  const demo = await openDemo(ctx);
  const { page } = demo;
  out.push(demo.setup);

  // ---- (a) Click only ----------------------------------------------------
  await page.goto(demo.url('/'));
  await page.getByRole('textbox', { name: 'Name of the new set' }).fill('Click only');
  await page.getByRole('button', { name: 'Create set' }).click();
  const canvas = await editorReady(page);
  await page.getByRole('radio', { name: 'Draw a parcel' }).click();
  // Four corners of a field and a fifth on its west side, then a click on the first corner.
  const clicks: [number, number][] = [
    [300 + jitter(), 90 + jitter()],
    [720 + jitter(), 100 + jitter()],
    [700 + jitter(), 300 + jitter()],
    [320 + jitter(), 310 + jitter()],
    [230 + jitter(), 200 + jitter()],
  ];
  for (const [i, [x, y]] of clicks.entries()) {
    await canvas.click({ position: { x, y } });
    await waitForStatus(page, `Corner ${i + 1} placed.`);
  }
  await canvas.click({ position: { x: clicks[0]?.[0] ?? 0, y: clicks[0]?.[1] ?? 0 } });
  const created = await waitForStatus(page, new RegExp(`^${PARCEL} created, .+\\.$`));
  const drawn = await selectedCorners(page);
  const drawnValue = await settledDraftJson(page, (json) => json.includes(PARCEL));

  // Edit with one click: remove the westernmost corner (the fifth click).
  const west = drawn.reduce(
    (best, c, i) => (toMm(c.east) < toMm(drawn[best]?.east ?? c.east) ? i : best),
    0,
  );
  await page.getByRole('button', { name: `Remove corner ${west + 1}`, exact: true }).click();
  const removed = await waitForStatus(
    page,
    new RegExp(`^Corner removed from ${PARCEL}\\. Area .+\\.$`),
  );
  const parent = await selectedCorners(page);
  const removeFocus = page.getByRole('button', {
    name: `Remove corner ${Math.min(west, parent.length - 1) + 1}`,
    exact: true,
  });
  out.push(
    check(
      'click only: draw with 5 clicks plus a closing click, remove a corner with one click',
      drawn.length === 5 &&
        parent.length === 4 &&
        sameCorners(
          parent,
          drawn.filter((_, i) => i !== west),
        ) &&
        (await hasFocus(removeFocus)),
      `${created} ${removed} Focus after removing: ${await focusedLabel(page)}.`,
    ),
  );
  const clickParentValue = await settledDraftJson(page, (json) => json !== drawnValue);

  // Bent cut with three clicks (above, interior bend, below), then click the last point again to finish.
  await page.getByRole('radio', { name: 'Cut line' }).click();
  const cutX = Math.round(((clicks[0]?.[0] ?? 0) + (clicks[1]?.[0] ?? 0)) / 2 + jitter());
  await canvas.click({ position: { x: cutX, y: 20 } });
  await waitForStatus(page, 'Cut point 1 placed.');
  await canvas.click({ position: { x: cutX + 25, y: 200 } });
  await waitForStatus(page, /^Cut point 2 placed\./);
  await canvas.click({ position: { x: cutX, y: 370 } });
  await waitForStatus(page, /^Cut point 3 placed\. Preview: 2 pieces \(/);
  await canvas.click({ position: { x: cutX, y: 370 } });
  const split = await waitForStatus(page, new RegExp(`^${PARCEL} split into 2 pieces: `));
  const clickPieces = [await cornersOf(page, `${PARCEL}.1`), await cornersOf(page, `${PARCEL}.2`)];
  out.push(
    conservation(
      'click only: one cut gives two pieces that add up to the parent',
      split,
      parent,
      clickPieces,
    ),
  );

  // Undo and redo with the buttons: focus stays on the button.
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  const redo = page.getByRole('button', { name: 'Redo', exact: true });
  await undo.click();
  await waitForStatus(page, 'Undone.');
  const undoneNames = await parcelNames(page);
  const undoFocus = await hasFocus(undo);
  await redo.click();
  await waitForStatus(page, 'Redone.');
  out.push(
    check(
      'click only: undo and redo buttons, focus stays on the button',
      undoneNames.join() === PARCEL &&
        undoFocus &&
        (await hasFocus(redo)) &&
        (await parcelNames(page)).join() === `${PARCEL}.1,${PARCEL}.2`,
      `after undo: ${undoneNames.join(', ')}; after redo: ${(await parcelNames(page)).join(', ')}; focus ${await focusedLabel(page)}`,
    ),
  );
  // Save with one click, so leaving the page asks nothing.
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Saved 2 parcels.' }).waitFor();
  out.push(await demo.noDrags());

  // ---- (b) Keyboard only, after a fresh page load ------------------------
  await page.goto(demo.url('/'));
  await page.getByRole('heading', { name: 'Parcel sets', level: 1 }).waitFor();
  await startScreenReader(page);
  const steps: string[] = [];
  const step = async (what: string) => steps.push(`${what} -> ${await focusedLabel(page)}`);

  await tabTo(page, page.getByRole('textbox', { name: 'Name of the new set' }));
  await page.keyboard.type('Keyboard only');
  await page.keyboard.press('Enter');
  await editorReady(page);
  await page.getByRole('heading', { name: 'Keyboard only', level: 1 }).waitFor();

  // Draw tool: Tab to the tool radios, arrow to "Draw a parcel".
  const drawRadio = page.getByRole('radio', { name: 'Draw a parcel' });
  await tabTo(page, page.getByRole('radio', { name: 'Select a parcel' }));
  await page.keyboard.press('ArrowRight');
  const drawChosen = (await drawRadio.isChecked()) && (await hasFocus(drawRadio));

  // Type the four corners of the parcel from (a).
  const eastField = page.getByRole('textbox', { name: 'East (m)', exact: true });
  const northField = page.getByRole('textbox', { name: 'North (m)', exact: true });
  let focusAfterAdd = true;
  for (const [i, c] of parent.entries()) {
    await tabTo(page, eastField);
    await retype(page, c.east);
    await page.keyboard.press('Tab');
    if (!(await hasFocus(northField))) throw new Error('Tab from East did not reach North');
    await retype(page, c.north);
    await page.keyboard.press('Enter');
    await waitForStatus(page, `Corner ${i + 1} placed.`);
    focusAfterAdd &&= await hasFocus(eastField);
  }
  await step('Add corner (Enter)');
  await tabTo(page, page.getByRole('button', { name: 'Finish parcel', exact: true }));
  await page.keyboard.press('Enter');
  const kbCreated = await waitForStatus(page, new RegExp(`^${PARCEL} created, .+\\.$`));
  const nameField = page.getByRole('textbox', { name: `Name of ${PARCEL}`, exact: true });
  const focusOnName = await hasFocus(nameField);
  await step('Finish parcel');
  const kbParentValue = await settledDraftJson(page, (json) => json.includes(PARCEL));
  const kbParent = await selectedCorners(page);
  out.push(
    check(
      'keyboard only: the corners of the clicked parcel typed in give the same parcel',
      drawChosen &&
        focusAfterAdd &&
        focusOnName &&
        sameCorners(kbParent, parent) &&
        shapes(kbParentValue) === shapes(clickParentValue),
      `${kbCreated} Draw tool chosen with the arrow keys: ${drawChosen}. Focus back on East (m) after each corner: ${focusAfterAdd}; on the name field after Finish: ${focusOnName}. Value ${shapes(kbParentValue) === shapes(clickParentValue) ? 'identical to' : 'differs from'} the clicked parcel.`,
    ),
  );

  // Change a coordinate in the corner table: the value and the map follow.
  const ne = kbParent.reduce((best, c, i) => {
    const b = kbParent[best] ?? c;
    return toMm(c.east) + toMm(c.north) > toMm(b.east) + toMm(b.north) ? i : best;
  }, 0);
  const nw = kbParent.reduce((best, c, i) => {
    const b = kbParent[best] ?? c;
    return toMm(c.north) - toMm(c.east) > toMm(b.north) - toMm(b.east) ? i : best;
  }, 0);
  const neCorner = kbParent[ne];
  const nwCorner = kbParent[nw];
  if (neCorner === undefined || nwCorner === undefined) throw new Error('no corners');
  const newNorth = metres(toMm(neCorner.north) + 5000n);
  const mapBefore = await canvas.screenshot();
  await tabTo(page, page.getByRole('textbox', { name: `North of corner ${ne + 1} in metres` }));
  await retype(page, newNorth);
  await page.keyboard.press('Enter');
  const moved = await waitForStatus(
    page,
    new RegExp(`^Corner (\\d) of ${PARCEL} moved\\. Area .+\\.$`),
  );
  const movedIndex = Number(/^Corner (\d)/.exec(moved)?.[1] ?? '0');
  const movedField = page.getByRole('textbox', { name: `North of corner ${movedIndex} in metres` });
  const focusOnMoved = (await hasFocus(movedField)) && (await movedField.inputValue()) === newNorth;
  await step('corner coordinate (Enter)');
  const movedValue = await settledDraftJson(page, (json) => json !== kbParentValue);
  const movedCorners = await selectedCorners(page);
  const mapAfter = await canvas.screenshot();
  out.push(
    check(
      'keyboard only: a typed coordinate moves the corner, the value and the map follow, focus stays on the field',
      focusOnMoved &&
        movedCorners.some((c) => c.east === neCorner.east && c.north === newNorth) &&
        movedValue !== kbParentValue &&
        !mapBefore.equals(mapAfter),
      `${moved} North ${neCorner.north} -> ${newNorth}. Value changed: ${movedValue !== kbParentValue}; map pixels changed: ${!mapBefore.equals(mapAfter)}; focus on North of corner ${movedIndex}: ${focusOnMoved}.`,
    ),
  );

  // A coordinate that would make the outline cross itself is refused and announced.
  const crossEast = metres(toMm(nwCorner.east) - 20_000n);
  const eastOfNe = page.getByRole('textbox', { name: `East of corner ${ne + 1} in metres` });
  await tabTo(page, eastOfNe);
  await retype(page, crossEast);
  await page.keyboard.press('Enter');
  const refusal = await until(
    () => alertText(page),
    (t) => t !== '',
    'the refusal alert',
  );
  const invalidShown = (await eastOfNe.getAttribute('aria-invalid')) === 'true';
  const focusKept = await hasFocus(eastOfNe);
  await step('refused coordinate (Enter)');
  const refusedValue = await settledDraftJson(page, (json) => json !== movedValue, 500);
  await page.keyboard.press('Escape');
  const restored = (await eastOfNe.inputValue()) === neCorner.east;
  const invalidCleared = (await eastOfNe.getAttribute('aria-invalid')) === null;
  out.push(
    check(
      'keyboard only: a self-crossing outline is refused, announced as an alert, the value is unchanged; Escape restores the field',
      /^Coordinate not changed: the outline would cross itself\.\s?$/.test(refusal) &&
        invalidShown &&
        focusKept &&
        refusedValue === movedValue &&
        restored &&
        invalidCleared,
      `alert: "${refusal.trim()}"; east ${neCorner.east} -> ${crossEast} refused; field marked invalid: ${invalidShown}; focus kept: ${focusKept}; value unchanged: ${refusedValue === movedValue}; Escape restored ${neCorner.east}: ${restored}.`,
    ),
  );

  // Split with a typed bent cut line: three points through the middle with an interior bend.
  const easts = movedCorners.map((c) => toMm(c.east));
  const norths = movedCorners.map((c) => toMm(c.north));
  const minE = easts.reduce((a, b) => (a < b ? a : b));
  const maxE = easts.reduce((a, b) => (a > b ? a : b));
  const minN = norths.reduce((a, b) => (a < b ? a : b));
  const maxN = norths.reduce((a, b) => (a > b ? a : b));
  const span = maxE - minE;
  const cutEastMm = minE + (span * BigInt(40 + Math.floor(random() * 21))) / 100n;
  const cutEast = metres(cutEastMm);
  const bendEast = metres(cutEastMm + 4_000n);
  const midNorth = metres((minN + maxN) / 2n);
  const cutPoints: [string, string][] = [
    [cutEast, metres(maxN + 10_000n)],
    [bendEast, midNorth],
    [cutEast, metres(minN - 10_000n)],
  ];
  await tabTo(page, page.getByRole('button', { name: 'Start split plan', exact: true }));
  await page.keyboard.press('Enter');
  await waitForStatus(page, `Split plan for ${PARCEL}. Add cut lines.`);
  const planHeading = page.getByRole('heading', { name: `Split plan for ${PARCEL}` });
  const focusOnPlan = await hasFocus(planHeading);
  await step('Start split plan');
  const planEast = page.getByRole('textbox', { name: 'East (m)', exact: true });
  const planNorth = page.getByRole('textbox', { name: 'North (m)', exact: true });
  for (const [i, [e, n]] of cutPoints.entries()) {
    await tabTo(page, planEast);
    await retype(page, e);
    await page.keyboard.press('Tab');
    if (!(await hasFocus(planNorth))) throw new Error('Tab from East did not reach North');
    await retype(page, n);
    await page.keyboard.press('Enter');
    await waitForStatus(page, new RegExp(`^Cut point ${i + 1} placed\\.`));
  }
  await tabTo(page, page.getByRole('button', { name: 'Finish line', exact: true }));
  await page.keyboard.press('Enter');
  const planned = await waitForStatus(page, /^Split plan: 1 line, 2 pieces: .+\.$/);
  const focusOnLineForm = await hasFocus(planEast);
  await step('Finish line (Enter)');
  await tabTo(page, page.getByRole('button', { name: 'Apply split plan', exact: true }));
  await page.keyboard.press('Enter');
  const kbSplit = await waitForStatus(page, new RegExp(`^${PARCEL} split into 2 pieces: `));
  const focusOnPiece = await hasFocus(
    page.getByRole('textbox', { name: `Name of ${PARCEL}.1`, exact: true }),
  );
  await step('Apply split plan');
  const splitValue = await settledDraftJson(page, (json) => json !== movedValue);
  out.push(
    check(
      'keyboard only: focus goes to the plan, back to the point form, then to the first piece',
      focusOnPlan && focusOnLineForm && focusOnPiece,
      `plan heading: ${focusOnPlan}; East (m) after Finish line: ${focusOnLineForm}; Name of ${PARCEL}.1 after Apply: ${focusOnPiece}`,
    ),
  );
  out.push(await demo.axe('keyboard only, after the split'));

  // Undo and redo with the shortcuts. The focused piece goes away on undo:
  // focus moves to the Parcels heading, inside the editor.
  await page.keyboard.press('Control+z');
  await waitForStatus(page, 'Undone.');
  const undoneValue = await settledDraftJson(page, (json) => json === movedValue);
  const focusAfterUndo = await hasFocus(
    page.getByRole('heading', { name: 'Parcels', exact: true }),
  );
  await step('Ctrl+Z');
  await page.keyboard.press('Shift+Control+z');
  await waitForStatus(page, 'Redone.');
  const redoneValue = await settledDraftJson(page, (json) => json === splitValue);
  await step('Shift+Ctrl+Z');
  out.push(
    check(
      'keyboard only: Ctrl+Z restores the parcel before the split exactly, Shift+Ctrl+Z the pieces; focus stays in the editor',
      undoneValue === movedValue && redoneValue === splitValue && focusAfterUndo,
      `undo: value ${undoneValue === movedValue ? 'identical' : 'differs'}; redo: value ${redoneValue === splitValue ? 'identical' : 'differs'}; focus after undo on the Parcels heading: ${focusAfterUndo}`,
    ),
  );

  // Read the pieces' corner tables, selecting each piece with Tab and Enter.
  const kbPieces: Corner[][] = [];
  for (const name of [`${PARCEL}.1`, `${PARCEL}.2`]) {
    await tabTo(page, page.getByRole('button', { name: `Select ${name}`, exact: true }));
    await page.keyboard.press('Enter');
    await waitForStatus(page, new RegExp(`^${escapeRegExp(name)} selected, `));
    kbPieces.push(await selectedCorners(page));
  }
  out.push(
    conservation(
      'keyboard only: a typed cut line splits the parcel in two; the pieces add up to the parent',
      `${planned} ${kbSplit}`,
      movedCorners,
      kbPieces,
    ),
  );
  out.push(await demo.noMouse());
  out.push(await demo.noDrags());

  // Simulated screen-reader transcript.
  const log = await spokenPhraseLog(page);
  await stopScreenReader(page);
  const transcript = transcriptText('Keyboard-only flow in the demo app', log);
  writeFileSync(join(ctx.outDir, 'screen-reader-transcript.txt'), transcript);
  writeFileSync(join(ctx.outDir, 'focus-steps.txt'), `${steps.join('\n')}\n`);
  const phrases = transcript.split('\n');
  const expected: [string, RegExp][] = [
    ['parcel created', new RegExp(`^polite: ${PARCEL} created, .+\\.$`)],
    ['corner moved', new RegExp(`^polite: Corner \\d of ${PARCEL} moved\\. Area .+\\.$`)],
    ['refusal', /^assertive: Coordinate not changed: the outline would cross itself\.$/],
    ['cut point preview', /^polite: Cut point 3 placed\. Preview: 2 pieces /],
    ['plan preview', /^polite: Split plan: 1 line, 2 pieces: /],
    ['split', new RegExp(`^polite: ${PARCEL} split into 2 pieces: `)],
    ['undo', /^polite: Undone\.$/],
    ['redo', /^polite: Redone\.$/],
    ['focused name field', new RegExp(`^textbox, Name of ${PARCEL}`)],
  ];
  const missing = expected.filter(([, re]) => !phrases.some((p) => re.test(p))).map(([w]) => w);
  out.push(
    check(
      'simulated screen-reader transcript (from the accessibility tree) has the announcements',
      missing.length === 0 && transcript.startsWith('# Keyboard-only flow') && log.length > 0,
      missing.length === 0
        ? `${log.length} phrases; screen-reader-transcript.txt`
        : `missing: ${missing.join(', ')}; ${log.length} phrases`,
    ),
  );
  out.push(demo.noErrors());
  out.push(...(await demo.finish()));
  return out;
}

function conservation(
  name: string,
  said: string,
  parent: readonly Corner[],
  pieces: readonly Corner[][],
): Assertion {
  const parent2 = area2(parent);
  const sum2 = pieces.reduce((s, p) => s + area2(p), 0n);
  const delta2 = sum2 > parent2 ? sum2 - parent2 : parent2 - sum2;
  const bound2 = snapBound2(parent);
  return check(
    name,
    pieces.length === 2 && Number(delta2) <= bound2,
    `${said} Pieces ${pieces.map((p) => m2(area2(p))).join(' + ')} = ${m2(sum2)} m²; parent ${m2(parent2)} m²; difference ${Number(delta2) / 2} mm² (bound ${bound2 / 2} mm²).`,
  );
}
