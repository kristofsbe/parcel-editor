// Spike: Guidepup's virtual screen reader against a controlled React input.
// Every transcript here is simulated from the accessibility tree; it is not
// output from a real screen reader.
import { virtual } from '@guidepup/virtual-screen-reader';
import { useState } from 'react';
import { afterEach, describe, expect, test, vi } from 'vite-plus/test';
import { userEvent } from 'vite-plus/test/browser/context';
import { mount, type Mounted } from '../test/render.tsx';

// draft: needs Gemini pass
function ParcelNameField() {
  const [name, setName] = useState('');
  return (
    <form aria-label="Parcel details">
      <label htmlFor="parcel-name">Parcel name</label>
      <input id="parcel-name" value={name} onChange={(event) => setName(event.target.value)} />
      <p aria-live="polite">{name === '' ? '' : `Parcel name set to ${name}`}</p>
    </form>
  );
}

let mounted: Mounted | undefined;
afterEach(async () => {
  await virtual.stop();
  mounted?.unmount();
  mounted = undefined;
});

async function start() {
  mounted = mount(<ParcelNameField />, { width: 400, height: 200 });
  const { host } = mounted;
  await vi.waitFor(() => expect(host.querySelector('input')).not.toBeNull());
  const input = host.querySelector('input');
  if (input === null) throw new Error('no input');
  await virtual.start({ container: host });
  return { input };
}

async function moveTo(name: string) {
  for (let step = 0; step < 10; step += 1) {
    if ((await virtual.lastSpokenPhrase()).includes(name)) return;
    await virtual.next();
  }
  throw new Error(`virtual screen reader did not reach "${name}"`);
}

describe('virtual screen reader (simulated from the accessibility tree)', () => {
  test('typing through the screen reader updates the controlled input and the live region is spoken', async ({
    annotate,
  }) => {
    const { input } = await start();
    await moveTo('Parcel name');
    await virtual.type('North field');

    await vi.waitFor(() => expect(input.value).toBe('North field'));
    await vi.waitFor(async () =>
      expect(await virtual.spokenPhraseLog()).toContain('polite: Parcel name set to North field'),
    );
    await annotate(`Simulated transcript: ${JSON.stringify(await virtual.spokenPhraseLog())}`);
  });

  test('typing with user-event after start() updates the controlled input', async () => {
    const { input } = await start();
    await userEvent.type(input, 'South field');

    await vi.waitFor(() => expect(input.value).toBe('South field'));
    await vi.waitFor(async () =>
      expect(await virtual.spokenPhraseLog()).toContain('polite: Parcel name set to South field'),
    );
  });
});
