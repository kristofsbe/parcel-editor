import { useState } from 'react';
import { afterEach, describe, expect, test, vi } from 'vite-plus/test';
import { toValue, type ParcelEditorValue } from './state/index.ts';
import { line, m, parcel, rect } from './state/test/fixtures.ts';
import { mount, type Mounted } from './test/render.tsx';
import { useParcelEditorStore, type ParcelEditorStore } from './useParcelEditorStore.ts';

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const field: ParcelEditorValue = toValue({
  document: { parcels: [parcel('f', rect(0, 0, 100, 40), 'Field')] },
});
const other: ParcelEditorValue = toValue({
  document: { parcels: [parcel('g', rect(0, 0, 30, 30), 'Other')] },
});

type Props = {
  value?: ParcelEditorValue;
  defaultValue?: ParcelEditorValue;
  onChange?: (v: ParcelEditorValue) => void;
  capture: { store?: ParcelEditorStore };
};

function Harness({ capture, ...options }: Props) {
  const store = useParcelEditorStore(options);
  capture.store = store;
  return <p aria-live="polite">{store.announcement}</p>;
}

function Controlled({
  initial,
  onChange,
  capture,
}: {
  initial: ParcelEditorValue;
  onChange: (v: ParcelEditorValue) => void;
  capture: { store?: ParcelEditorStore; setValue?: (v: ParcelEditorValue) => void };
}) {
  const [value, setValue] = useState(initial);
  capture.setValue = setValue;
  return (
    <Harness
      value={value}
      onChange={(v) => {
        onChange(v);
        setValue(v);
      }}
      capture={capture}
    />
  );
}

describe('useParcelEditorStore', () => {
  test('uncontrolled: commands update the state, the live region and onChange', async () => {
    const capture: Props['capture'] = {};
    const onChange = vi.fn();
    mounted = mount(<Harness defaultValue={field} onChange={onChange} capture={capture} />);
    await vi.waitFor(() => expect(capture.store?.state.document.parcels).toHaveLength(1));
    capture.store?.dispatch({ type: 'rename', parcelId: 'f', name: 'North field' });
    await vi.waitFor(() => expect(mounted?.host.textContent).toBe('Renamed to North field.'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0].features[0].properties.name).toBe('North field');
    capture.store?.dispatch({ type: 'undo' });
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(2));
    expect(onChange.mock.calls[1]?.[0]).toEqual(field);
  });

  test('controlled: the echoed value keeps history; a new value replaces the document', async () => {
    const capture: { store?: ParcelEditorStore; setValue?: (v: ParcelEditorValue) => void } = {};
    const onChange = vi.fn();
    mounted = mount(<Controlled initial={field} onChange={onChange} capture={capture} />);
    await vi.waitFor(() => expect(capture.store?.state.document.parcels).toHaveLength(1));
    capture.store?.dispatch({ type: 'cut', parcelId: 'f', line: line(m(50, -1), m(50, 41)) });
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(capture.store?.state.document.parcels).toHaveLength(2));
    expect(capture.store?.state.history.past).toHaveLength(1);

    capture.setValue?.(other);
    await vi.waitFor(() =>
      expect(capture.store?.state.document.parcels.map((p) => p.id)).toEqual(['g']),
    );
    expect(capture.store?.state.history.past).toHaveLength(0);
    expect(onChange).toHaveBeenCalledTimes(1);

    capture.setValue?.({ type: 'FeatureCollection', features: [{} as never] });
    await vi.waitFor(() => expect(capture.store?.valueError?.reason).toBe('value-invalid'));
    expect(capture.store?.state.document.parcels.map((p) => p.id)).toEqual(['g']);
  });
});
