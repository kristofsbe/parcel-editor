// Helpers for driving the parcel editor inside the demo app with Playwright.
// They read only what a user sees (live regions, tables, form fields) and the
// value the editor reported to the app (the demo's unsaved-changes draft).
import type { Locator, Page } from 'playwright';
import { until } from './browser.ts';

/** Text of the editor's polite live region (command results). */
export async function status(page: Page): Promise<string> {
  return ((await page.locator('[data-pe-live="status"]').textContent()) ?? '').trim();
}

/** Text of the editor's alert live region (refusals). */
export async function alertText(page: Page): Promise<string> {
  return ((await page.locator('[data-pe-live="alert"]').textContent()) ?? '').trim();
}

/** Waits until the status matches; returns it. */
export async function waitForStatus(page: Page, expected: string | RegExp): Promise<string> {
  const accept = (s: string) => (typeof expected === 'string' ? s === expected : expected.test(s));
  try {
    return await until(() => status(page), accept, `status ${String(expected)}`);
  } catch (error) {
    const alert = await alertText(page);
    throw alert === '' ? error : new Error(`${(error as Error).message}; alert: ${alert}`);
  }
}

/** Waits until the editor's map is ready for clicks. */
export async function editorReady(page: Page): Promise<Locator> {
  await page.locator('[data-ready="true"]').waitFor({ timeout: 30_000 });
  return page.locator('.pe-map canvas').first();
}

/** Names of all parcels, in table order, from the parcel name fields. */
export async function parcelNames(page: Page): Promise<string[]> {
  const fields = page.getByRole('textbox', { name: /^Name of / });
  return fields.evaluateAll((els) => els.map((el) => (el as unknown as { value: string }).value));
}

export interface Corner {
  east: string;
  north: string;
}

/** Corners of the selected parcel, as shown in its corner table (EPSG:3812 metres). */
export async function selectedCorners(page: Page): Promise<Corner[]> {
  const table = page.getByRole('table', { name: /^Corners of / });
  const read = (name: RegExp) =>
    table
      .getByRole('textbox', { name })
      .evaluateAll((els) => els.map((el) => (el as unknown as { value: string }).value));
  const east = await read(/^East of corner \d+ in metres$/);
  const north = await read(/^North of corner \d+ in metres$/);
  if (east.length !== north.length || east.length < 3) {
    throw new Error(`corner table has ${east.length} east and ${north.length} north fields`);
  }
  return east.map((e, i) => ({ east: e, north: north[i] ?? '' }));
}

/** Metres with 3 decimals ("650123.456") to whole millimetres. */
export function toMm(metres: string): bigint {
  const match = /^(-?\d+)\.(\d{3})$/.exec(metres);
  if (match === null) throw new Error(`not metres with 3 decimals: ${metres}`);
  const whole = BigInt(match[1] ?? '0');
  const frac = BigInt(match[2] ?? '0');
  return whole * 1000n + (whole < 0n ? -frac : frac);
}

/** Doubled area in mm² (shoelace over the grid corners): an exact integer. */
export function area2(corners: readonly Corner[]): bigint {
  const pts = corners.map((c) => [toMm(c.east), toMm(c.north)] as const);
  let sum = 0n;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i] ?? [0n, 0n];
    const [x2, y2] = pts[(i + 1) % pts.length] ?? [0n, 0n];
    sum += x1 * y2 - x2 * y1;
  }
  return sum < 0n ? -sum : sum;
}

/** Perimeter in mm (float), from the grid corners. */
export function perimeterMm(corners: readonly Corner[]): number {
  const pts = corners.map((c) => [Number(toMm(c.east)), Number(toMm(c.north))] as const);
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i] ?? [0, 0];
    const [x2, y2] = pts[(i + 1) % pts.length] ?? [0, 0];
    sum += Math.hypot(x2 - x1, y2 - y1);
  }
  return sum;
}

/**
 * Largest change of the doubled area when a cut or plan inserts snapped
 * vertices into the parcel's edges, at most `perEdge` per edge
 * (fixtures/grid.json, splitConservation.vsOriginalParent): per edge
 * |PQ| * sqrt(2) / 2 for one vertex, |PQ| * sqrt(2) + (k - 1) / 2 for k.
 * An upper bound, in doubled mm².
 */
export function snapBound2(corners: readonly Corner[], perEdge = 1): number {
  const edges = corners.length;
  const perimeter = perimeterMm(corners);
  return perEdge <= 1
    ? Math.ceil((perimeter * Math.SQRT2) / 2)
    : Math.ceil(perimeter * Math.SQRT2 + (edges * (perEdge - 1)) / 2);
}

/** Divide tolerance in mm² (fixtures/grid.json divideTolerance): max(0.5 m², perimeter * 1 mm). */
export function divideToleranceMm2(corners: readonly Corner[]): number {
  return Math.max(500_000, Math.ceil(perimeterMm(corners)));
}

/** "4,000 m²" or "2.41 ha" as shown by the editor, in m². */
export function parseArea(text: string): number {
  const match = /^([\d,]+(?:\.\d+)?) (m²|ha)$/.exec(text.trim());
  if (match === null) throw new Error(`not an area: ${text}`);
  const value = Number((match[1] ?? '').replaceAll(',', ''));
  return match[2] === 'ha' ? value * 10_000 : value;
}

/** Doubled mm² as m² with 3 decimals, for details. */
export function m2(doubledMm2: bigint): string {
  const mm2 = Number(doubledMm2) / 2;
  return (mm2 / 1_000_000).toFixed(3);
}

/** Selects a parcel with its Select button in the parcel table. */
export async function selectParcel(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: `Select ${name}`, exact: true }).click();
  await waitForStatus(page, new RegExp(`^${escapeRegExp(name)} selected, `));
}

/** Corners of the parcel `name`: selects it, then reads its corner table. */
export async function cornersOf(page: Page, name: string): Promise<Corner[]> {
  await selectParcel(page, name);
  return selectedCorners(page);
}

export function escapeRegExp(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface DraftValue {
  name: string;
  value: {
    type: string;
    features: {
      id?: string | number;
      geometry: { type: string; coordinates: number[][][] };
      properties: { name: string; parentId: string | null };
    }[];
  };
}

/** The set id of the open edit page, from the URL. */
export function setIdOf(page: Page): string {
  const match = /\/edit\/([^/?#]+)/.exec(page.url());
  if (match === null) throw new Error(`not an edit page: ${page.url()}`);
  return decodeURIComponent(match[1] ?? '');
}

/**
 * The editor value as the demo last received it from onChange: the demo
 * keeps it as an unsaved-changes draft in localStorage. null when there are
 * no unsaved changes.
 */
export async function draftValue(page: Page): Promise<DraftValue | null> {
  const key = `parcel-editor-demo/v1/draft/${encodeURIComponent(setIdOf(page))}`;
  const raw = await page.evaluate((k) => localStorage.getItem(k), key);
  return raw === null ? null : (JSON.parse(raw) as { draft: DraftValue }).draft;
}

/**
 * The draft value as JSON, once `accept` holds for it or after `ms` (the demo
 * writes the draft in an effect after the editor's change has rendered).
 */
export async function settledDraftJson(
  page: Page,
  accept: (json: string) => boolean,
  ms = 3_000,
): Promise<string> {
  const read = async () => JSON.stringify((await draftValue(page))?.value ?? null);
  const deadline = Date.now() + ms;
  let json = await read();
  while (!accept(json) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 50));
    json = await read();
  }
  return json;
}

/** Opens the list page, adds the sample set and opens it in the editor. */
export async function openSampleSet(page: Page, url: string): Promise<Locator> {
  await page.goto(url);
  await page.getByRole('button', { name: 'Add the sample set' }).click();
  await page.getByRole('link', { name: 'Sample farm' }).click();
  return editorReady(page);
}

/** Sample origin in EPSG:3812 metres (apps/demo/src/store/sample.ts, SAMPLE_ORIGIN_MM). */
export const SAMPLE_ORIGIN_M = { east: 711_500, north: 663_500 } as const;

/** A point in the sample area as EPSG:3812 metres with 3 decimals. */
export function samplePoint(east: number, north: number): [string, string] {
  return [(SAMPLE_ORIGIN_M.east + east).toFixed(3), (SAMPLE_ORIGIN_M.north + north).toFixed(3)];
}

/**
 * A point of a four-corner parcel by bilinear interpolation of its corners
 * in table order: u runs from corner 1 to corner 2, v from corner 1 to
 * corner 4. Values below 0 or above 1 lie outside the parcel. Rounded to
 * whole millimetres, as EPSG:3812 metres with 3 decimals.
 */
export function quadPoint(corners: readonly Corner[], u: number, v: number): [string, string] {
  if (corners.length !== 4) throw new Error(`expected 4 corners, got ${corners.length}`);
  const [c0, c1, c2, c3] = corners.map((c) => [Number(toMm(c.east)), Number(toMm(c.north))]);
  const at = (i: number): number =>
    (1 - v) * ((1 - u) * (c0?.[i] ?? 0) + u * (c1?.[i] ?? 0)) +
    v * ((1 - u) * (c3?.[i] ?? 0) + u * (c2?.[i] ?? 0));
  const metres = (mm: number): string => (Math.round(mm) / 1000).toFixed(3);
  return [metres(at(0)), metres(at(1))];
}

/**
 * Types cut line `count` (1-based) into the split plan form, adds it and
 * waits for the plan to report `count` lines (the form clears after that).
 */
export async function addPlanLine(
  page: Page,
  count: number,
  start: readonly [string, string],
  end: readonly [string, string],
): Promise<string> {
  const values = [start[0], start[1], end[0], end[1]];
  const labels = ['Start east (m)', 'Start north (m)', 'End east (m)', 'End north (m)'];
  for (const [i, label] of labels.entries()) {
    await page.getByLabel(label, { exact: true }).fill(values[i] ?? '');
  }
  await page.getByRole('button', { name: 'Add line', exact: true }).click();
  const said = await waitForStatus(page, new RegExp(`^Split plan: ${count} lines?[,.]`));
  // The form clears itself after the line is added; typing before that is lost.
  await until(
    async () => {
      const texts = await Promise.all(
        labels.map((label) => page.getByLabel(label, { exact: true }).inputValue()),
      );
      return texts.join('');
    },
    (joined) => joined === '',
    'the line form to clear',
  );
  return said;
}

/** The saved value of the first set in the demo's storage (what the editor loaded). */
export async function savedValueJson(page: Page): Promise<string> {
  const raw = await page.evaluate(() => localStorage.getItem('parcel-editor-demo/v1/sets'));
  const doc = JSON.parse(raw ?? 'null') as { sets?: { value?: unknown }[] } | null;
  return JSON.stringify(doc?.sets?.[0]?.value ?? null);
}

/** Fills a field and presses Enter, as a user applies a typed value. */
export async function typeAndApply(field: Locator, text: string): Promise<void> {
  await field.click();
  await field.fill(text);
  await field.press('Enter');
}

/** True when `locator` is the focused element. */
export async function hasFocus(locator: Locator): Promise<boolean> {
  return locator.evaluate((el) => el === el.ownerDocument.activeElement);
}

/** Tag and label of the focused element, for details ("input: Name of Parcel 1"). */
export async function focusedLabel(page: Page): Promise<string> {
  return page.evaluate(() => {
    const doc = (globalThis as unknown as { document: { activeElement: unknown } }).document;
    const el = doc.activeElement as {
      tagName: string;
      getAttribute: (name: string) => string | null;
      labels?: { textContent: string | null }[] | null;
      textContent: string | null;
    } | null;
    if (el === null) return 'nothing';
    const label =
      el.getAttribute('aria-label') ?? el.labels?.[0]?.textContent ?? el.textContent ?? '';
    return `${el.tagName.toLowerCase()}: ${label.trim().replaceAll(/\s+/g, ' ')}`;
  });
}

/** Presses Tab until `target` has focus; returns the number of presses. */
export async function tabTo(page: Page, target: Locator, max = 150): Promise<number> {
  await target.waitFor({ state: 'attached' });
  for (let presses = 0; presses <= max; presses++) {
    if (await hasFocus(target)) return presses;
    await page.keyboard.press('Tab');
  }
  throw new Error(
    `Tab did not reach the target in ${max} presses; focus on ${await focusedLabel(page)}`,
  );
}

/** Replaces the text of the focused field by typing, as a keyboard user does. */
export async function retype(page: Page, text: string): Promise<void> {
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type(text);
}
