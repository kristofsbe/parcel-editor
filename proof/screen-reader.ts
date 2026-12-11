// Guidepup's virtual screen reader inside a Playwright page. The package's
// self-contained browser build (lib/esm/index.browser.js) is served on the
// demo's origin under a path the app does not use and imported as a module,
// so no bundling step is needed. Everything it records is simulated from the
// accessibility tree; it is not output from a real screen reader.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { Page } from 'playwright';
import { ROOT } from './browser.ts';

const requireFromEditor = createRequire(join(ROOT, 'packages/parcel-editor/package.json'));
const SCRIPT_PATH = '/__proof/virtual-screen-reader.js';

/** Version of @guidepup/virtual-screen-reader the editor package depends on. */
export const VIRTUAL_SR_VERSION = (
  JSON.parse(
    readFileSync(requireFromEditor.resolve('@guidepup/virtual-screen-reader/package.json'), 'utf8'),
  ) as { version: string }
).version;

interface VirtualApi {
  start: (options: { container: unknown; displayCursor?: boolean }) => Promise<void>;
  stop: () => Promise<void>;
  spokenPhraseLog: () => Promise<string[]>;
}

/**
 * Starts the virtual screen reader on the whole page. It follows focus and
 * live regions; real keyboard input still comes from Playwright. Call again
 * after a full page load (the injected module does not survive it).
 */
export async function startScreenReader(page: Page): Promise<void> {
  const source = readFileSync(
    requireFromEditor.resolve('@guidepup/virtual-screen-reader/browser.js'),
    'utf8',
  ).replace(/\n\/\/# sourceMappingURL=.*\s*$/, '\n');
  await page.route(`**${SCRIPT_PATH}`, (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript', body: source }),
  );
  await page.addScriptTag({
    type: 'module',
    content: `import { virtual } from '${SCRIPT_PATH}'; globalThis.__proofVirtual = virtual;`,
  });
  await page.waitForFunction(() => '__proofVirtual' in globalThis);
  await page.evaluate(async () => {
    const g = globalThis as unknown as { __proofVirtual: VirtualApi; document: { body: unknown } };
    await g.__proofVirtual.start({ container: g.document.body, displayCursor: false });
  });
}

/** Every phrase spoken since the start, e.g. "polite: Undone." or "textbox, East (m)". */
export async function spokenPhraseLog(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    (globalThis as unknown as { __proofVirtual: VirtualApi }).__proofVirtual.spokenPhraseLog(),
  );
}

export async function stopScreenReader(page: Page): Promise<void> {
  await page.evaluate(() =>
    (globalThis as unknown as { __proofVirtual: VirtualApi }).__proofVirtual.stop(),
  );
}

/** The transcript file: a header that says what it is, then one phrase per line. */
export function transcriptText(title: string, log: readonly string[]): string {
  return [
    `# ${title}: simulated screen-reader transcript`,
    `# Simulated from the accessibility tree (Guidepup virtual screen reader ${VIRTUAL_SR_VERSION});`,
    '# not output from a real screen reader.',
    '',
    ...log.map((phrase) => phrase.replaceAll('\u00a0', ' ').trimEnd()),
    '',
  ].join('\n');
}
