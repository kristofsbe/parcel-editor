import { locatePoint, toGrid, vertices, type GridPoint } from '@kristofsbe/parcel-geom';
import type { Map as MapLibreMap } from 'maplibre-gl';
import {
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
} from 'react';
import type { Basemap } from './map/basemap.ts';
import { mapData, parcelBounds } from './map/mapData.ts';
import { ParcelMap } from './map/ParcelMap.tsx';
import type { DrawMode, LngLat, PlacedPoint } from './map/terraDraw.ts';
import {
  REASON_TEXT,
  toValue,
  type ParcelEditorValue,
  type ParcelEditorValueInput,
} from './state/index.ts';
import { UI } from './text.ts';
import { useParcelEditorStore, type ParcelSplitEvent } from './useParcelEditorStore.ts';
import { useEditorController } from './views/controller.ts';
import { CornerTable } from './views/CornerTable.tsx';
import { CutPanel } from './views/CutPanel.tsx';
import { DrawPanel } from './views/DrawPanel.tsx';
import { Button, css } from './views/fields.tsx';
import { ParcelTable } from './views/ParcelTable.tsx';
import { SplitPanel } from './views/SplitPanel.tsx';

export type Tool = 'select' | 'draw' | 'cut';

/** An area to show on the map, in WGS84. */
export type MapArea =
  | { readonly bounds: readonly [west: number, south: number, east: number, north: number] }
  | { readonly center: readonly [lng: number, lat: number]; readonly zoom?: number };

/** Methods on the editor's `ref`. */
export interface ParcelEditorHandle {
  /** Moves the map to the area (no animation) and gives the map keyboard focus. */
  showArea: (area: MapArea) => void;
}

export type { ParcelSplitEvent };

export interface ParcelEditorProps {
  /** Controlled value: a GeoJSON FeatureCollection in WGS84. Compared by identity. */
  readonly value?: ParcelEditorValueInput;
  /** Uncontrolled initial value; read once. */
  readonly defaultValue?: ParcelEditorValueInput;
  /** Called with the new value after every change made in the editor. */
  readonly onChange?: (value: ParcelEditorValue) => void;
  /** Called when a split commits (single cut, split plan or divide by area). */
  readonly onSplit?: (event: ParcelSplitEvent) => void;
  /** Form field name: adds a hidden input holding the value as GeoJSON text. */
  readonly name?: string;
  /** Initial map centre; without it the map fits the parcels. Read once. */
  readonly center?: [lng: number, lat: number];
  /** Initial zoom; read once. */
  readonly zoom?: number;
  /** Snap distance for map clicks in screen pixels (corners and edges). */
  readonly snapPixels?: number;
  /**
   * Map background: `'none'` (default) is an offline plain background; a
   * raster basemap adds a choice between it and the plain background. Read once.
   */
  readonly basemap?: Basemap;
  /** Accessible name of the editor region. */
  readonly label?: string;
  readonly className?: string;
  /** Receives a `ParcelEditorHandle`. */
  readonly ref?: Ref<ParcelEditorHandle>;
}

const EARTH_CIRCUMFERENCE_M = 40_075_016.686;

/** Ground metres per screen pixel at a latitude (Web Mercator, 512 px tiles). */
function metresPerPixel(map: MapLibreMap | null, lat: number): number {
  if (map === null) return 0;
  return (EARTH_CIRCUMFERENCE_M * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** map.getZoom());
}

/** Moves without animation: no motion to sit through, and the map is ready for keys at once. */
function showOn(map: MapLibreMap, area: MapArea): void {
  if ('bounds' in area) {
    const [w, s, e, n] = area.bounds;
    map.fitBounds(
      [
        [w, s],
        [e, n],
      ],
      { padding: 48, maxZoom: 18, duration: 0 },
    );
  } else {
    map.jumpTo({ center: [area.center[0], area.center[1]], zoom: area.zoom ?? map.getZoom() });
  }
  map.getCanvas().focus();
}

function isDirtyField(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.closest('[data-pe-dirty="true"]') !== null || target.tagName === 'TEXTAREA')
  );
}

function handlesEnter(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    target.closest('input, button, textarea, select, a, summary') !== null
  );
}

/**
 * Parcel editor: map, parcel and corner tables, split plan and divide, all
 * running the same domain commands on one store. Every action needs single
 * clicks only, or the keyboard only.
 */
export function ParcelEditor({
  value,
  defaultValue,
  onChange,
  onSplit,
  name,
  center,
  zoom = 16,
  snapPixels = 10,
  basemap = 'none',
  label = UI.editorLabel,
  className,
  ref,
}: ParcelEditorProps) {
  const options: Parameters<typeof useParcelEditorStore>[0] = {};
  if (value !== undefined) Object.assign(options, { value });
  if (defaultValue !== undefined) Object.assign(options, { defaultValue });
  if (onChange !== undefined) Object.assign(options, { onChange });
  if (onSplit !== undefined) Object.assign(options, { onSplit });
  const store = useParcelEditorStore(options);

  const prefix = `pe${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const rootRef = useRef<HTMLElement>(null);
  const editor = useEditorController(store, prefix, rootRef, `${prefix}-parcels-heading`);
  const { state, run, id } = editor;
  const [tool, setTool] = useState<Tool>('select');
  const mapRef = useRef<MapLibreMap | null>(null);
  const [initialCenter] = useState(center);
  const [raster] = useState(basemap === 'none' ? undefined : basemap);
  const [basemapOn, setBasemapOn] = useState(true);

  // Back to selecting once a drawn parcel or a single cut is done.
  const [seenId, setSeenId] = useState(store.announcementId);
  if (store.announcementId !== seenId) {
    setSeenId(store.announcementId);
    const o = store.outcome;
    if (
      o?.ok === true &&
      (o.effect.kind === 'parcel-created' || (o.effect.kind === 'split' && o.effect.via === 'cut'))
    ) {
      setTool('select');
    }
  }

  // A refused host value is announced as an alert; the text also stays visible below.
  const { valueError } = store;
  const { say } = editor;
  const valueErrorText = valueError === null ? null : UI.valueError(REASON_TEXT[valueError.reason]);
  useEffect(() => {
    if (valueErrorText !== null) say(valueErrorText, 'alert');
  }, [valueError, valueErrorText, say]);

  const draft = state.draft;
  const selected = state.document.parcels.find((p) => p.id === state.selection);
  const cuttingParcel =
    draft.kind === 'cutting'
      ? state.document.parcels.find((p) => p.id === draft.targetId)
      : draft.kind !== 'split-plan' && tool === 'cut'
        ? selected
        : undefined;
  const mode: DrawMode =
    draft.kind === 'split-plan'
      ? 'cut'
      : tool === 'draw'
        ? 'polygon'
        : tool === 'cut'
          ? 'cut'
          : 'static';

  const data = useMemo(() => mapData(state), [state]);
  const json = useMemo(() => JSON.stringify(toValue(state)), [state]);

  const toleranceMm = (lat: number): number =>
    Math.round(snapPixels * metresPerPixel(mapRef.current, lat) * 1000);

  const gridOf = (lngLat: LngLat): GridPoint | undefined => {
    const p = toGrid(lngLat);
    if (p === undefined) editor.say(UI.outsideGrid, 'alert');
    return p;
  };

  const onPlace = (point: PlacedPoint): void => {
    const p = gridOf(point.lngLat);
    if (p === undefined) return;
    const tol = toleranceMm(point.lngLat[1]);
    if (point.kind === 'cut-end') {
      const activeCut =
        draft.kind === 'cutting'
          ? draft.points
          : draft.kind === 'split-plan'
            ? draft.pendingLine
            : [];
      const cutSource = draft.kind === 'split-plan' ? id('plan') : id('cut');
      const last = activeCut[activeCut.length - 1];
      if (
        last !== undefined &&
        activeCut.length >= 2 &&
        Math.hypot(p[0] - last[0], p[1] - last[1]) <= tol
      ) {
        run({ type: 'finishCutLine' }, { source: cutSource, focus: () => null });
        return;
      }
      run(
        { type: 'placeCutPoint', point: p, snapMm: tol },
        { source: cutSource, focus: () => null },
      );
      return;
    }
    const first = draft.kind === 'drawing' ? draft.points[0] : undefined;
    if (
      first !== undefined &&
      draft.kind === 'drawing' &&
      draft.points.length >= 3 &&
      Math.hypot(p[0] - first[0], p[1] - first[1]) <= tol
    ) {
      run({ type: 'closeDraft' }, { source: id('draw'), focus: () => null });
      return;
    }
    run({ type: 'placeCorner', point: p, snapMm: tol }, { source: id('draw') });
  };

  const onSelectAt = (lngLat: LngLat): void => {
    const p = toGrid(lngLat);
    if (p === undefined) return;
    const hit = state.document.parcels.find(
      (q) => locatePoint(p, vertices(q.polygon)) !== 'outside',
    );
    const next = hit?.id ?? null;
    if (next !== state.selection) run({ type: 'select', parcelId: next });
  };

  const fit = useCallback((map: MapLibreMap | null, bounds: ReturnType<typeof parcelBounds>) => {
    if (map !== null && bounds !== null)
      map.fitBounds(bounds, { padding: 48, duration: 0, maxZoom: 19 });
  }, []);

  const boundsRef = useRef(parcelBounds(state));
  boundsRef.current = parcelBounds(state);
  // An area asked for before the map is ready is shown once it is.
  const pendingArea = useRef<MapArea | null>(null);
  const onMap = useCallback(
    (map: MapLibreMap | null) => {
      mapRef.current = map;
      if (map === null) return;
      const area = pendingArea.current;
      pendingArea.current = null;
      if (area !== null) showOn(map, area);
      else if (initialCenter === undefined) fit(map, boundsRef.current);
    },
    [fit, initialCenter],
  );
  useImperativeHandle(
    ref,
    () => ({
      showArea: (area) => {
        if (mapRef.current === null) pendingArea.current = area;
        else showOn(mapRef.current, area);
      },
    }),
    [],
  );

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (isDirtyField(event.target)) return;
    const key = event.key.toLowerCase();
    const activeCutLength =
      draft.kind === 'cutting'
        ? draft.points.length
        : draft.kind === 'split-plan'
          ? draft.pendingLine.length
          : 0;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && key === 'z') {
      event.preventDefault();
      run({ type: event.shiftKey ? 'redo' : 'undo' }, { focus: () => null });
    } else if (
      event.key === 'Enter' &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      activeCutLength >= 2 &&
      !handlesEnter(event.target)
    ) {
      event.preventDefault();
      run(
        { type: 'finishCutLine' },
        { source: draft.kind === 'split-plan' ? id('plan') : id('cut'), focus: () => null },
      );
    } else if (event.key === 'Escape' && draft.kind !== 'none') {
      event.preventDefault();
      if (draft.kind === 'split-plan' && draft.pendingLine.length > 0) {
        run({ type: 'cancelCutLine' }, { source: id('plan'), focus: () => null });
      } else {
        run({ type: 'cancelDraft' }, { focus: () => null });
      }
    }
  };

  const hint =
    draft.kind === 'split-plan'
      ? UI.hintPlan
      : tool === 'draw'
        ? UI.hintDraw
        : tool === 'cut'
          ? cuttingParcel === undefined
            ? UI.hintCutNoSelection
            : UI.hintCut
          : UI.hintSelect;

  const tools: [Tool, string][] = [
    ['select', UI.toolSelect],
    ['draw', UI.toolDraw],
    ['cut', UI.toolCut],
  ];
  const { message } = editor;
  // A trailing no-break space toggles so the same text is announced again.
  const spoken = message.text === '' ? '' : `${message.text}${message.seq % 2 === 1 ? ' ' : ''}`;

  return (
    <section
      ref={rootRef}
      aria-label={label}
      className={['pe-root pe:flex pe:flex-col pe:gap-3 pe:font-sans pe:text-gray-900', className]
        .filter(Boolean)
        .join(' ')}
      onKeyDown={onKeyDown}
    >
      <div className="pe:flex pe:flex-wrap pe:items-end pe:gap-3">
        <fieldset className={css.fieldsetRow}>
          <legend className={css.legend}>{UI.toolsLegend}</legend>
          {tools.map(([value, text]) => (
            <label key={value} className="pe:flex pe:items-center pe:gap-1 pe:text-sm">
              <input
                type="radio"
                name={id('tool')}
                value={value}
                checked={tool === value}
                onChange={() => setTool(value)}
                className="pe:focus-visible:outline-3 pe:focus-visible:outline-offset-2 pe:focus-visible:outline-blue-700"
              />
              {text}
            </label>
          ))}
        </fieldset>
        <div className="pe:flex pe:gap-2">
          <Button
            id={id('undo')}
            aria-keyshortcuts="Control+Z Meta+Z"
            disabled={state.history.past.length === 0}
            onClick={() => run({ type: 'undo' }, { focus: () => id('undo') })}
          >
            {UI.undo}
          </Button>
          <Button
            id={id('redo')}
            aria-keyshortcuts="Shift+Control+Z Shift+Meta+Z"
            disabled={state.history.future.length === 0}
            onClick={() => run({ type: 'redo' }, { focus: () => id('redo') })}
          >
            {UI.redo}
          </Button>
          <Button onClick={() => fit(mapRef.current, parcelBounds(state))}>
            {UI.zoomToParcels}
          </Button>
        </div>
        {raster === undefined ? null : (
          <fieldset className={css.fieldsetRow}>
            <legend className={css.legend}>{UI.backgroundLegend}</legend>
            {(
              [
                [true, raster.label],
                [false, UI.backgroundNone],
              ] as const
            ).map(([on, text]) => (
              <label key={text} className="pe:flex pe:items-center pe:gap-1 pe:text-sm">
                <input
                  type="radio"
                  name={id('background')}
                  value={on ? 'basemap' : 'none'}
                  checked={basemapOn === on}
                  onChange={() => setBasemapOn(on)}
                  className="pe:focus-visible:outline-3 pe:focus-visible:outline-offset-2 pe:focus-visible:outline-blue-700"
                />
                {text}
              </label>
            ))}
          </fieldset>
        )}
      </div>
      <p id={id('hint')} className={`pe:m-0 ${css.hint}`}>
        {hint}
      </p>
      <div className="pe-map pe:relative pe:h-[var(--pe-map-height,24rem)] pe:overflow-hidden pe:rounded pe:border pe:border-solid pe:border-gray-400">
        <ParcelMap
          mode={mode}
          {...(initialCenter === undefined ? {} : { center: initialCenter })}
          zoom={zoom}
          label={UI.mapLabel}
          data={data}
          onPlace={onPlace}
          onSelectAt={onSelectAt}
          resetAfterPlace
          {...(raster === undefined ? {} : { basemap: raster, basemapVisible: basemapOn })}
          onMap={onMap}
        />
        {raster !== undefined && basemapOn ? (
          <p
            className="pe:absolute pe:right-0 pe:bottom-0 pe:m-0 pe:bg-white/90 pe:px-1.5 pe:py-0.5 pe:text-xs pe:text-gray-900"
            data-pe-attribution=""
          >
            {raster.attribution}
          </p>
        ) : null}
      </div>
      <div className="pe:min-h-6 pe:text-sm">
        <p
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="pe:m-0 pe:text-gray-900"
          data-pe-live="status"
        >
          {message.kind === 'status' ? spoken : ''}
        </p>
        <p
          role="alert"
          aria-atomic="true"
          className="pe:m-0 pe:font-medium pe:text-red-700"
          data-pe-live="alert"
        >
          {message.kind === 'alert' ? spoken : ''}
        </p>
        {valueErrorText === null ? null : (
          <p className="pe:m-0 pe:text-red-700" data-pe-value-error="">
            {valueErrorText}
          </p>
        )}
      </div>
      {(tool === 'draw' && draft.kind !== 'split-plan') || draft.kind === 'drawing' ? (
        <DrawPanel editor={editor} />
      ) : null}
      {cuttingParcel === undefined ? null : <CutPanel editor={editor} parcel={cuttingParcel} />}
      <ParcelTable editor={editor} />
      {selected === undefined ? (
        <p className={`pe:m-0 ${css.hint}`}>{UI.splitNeedsSelection}</p>
      ) : (
        <>
          <CornerTable key={selected.id} editor={editor} parcel={selected} />
          <SplitPanel editor={editor} parcel={selected} />
        </>
      )}
      <section className={css.section} aria-labelledby={id('shortcuts-heading')}>
        <h2 id={id('shortcuts-heading')} className={css.heading}>
          {UI.shortcutsHeading}
        </h2>
        <dl className="pe:m-0 pe:grid pe:grid-cols-[max-content_1fr] pe:gap-x-4 pe:gap-y-1 pe:text-sm">
          {UI.shortcuts.map(([keys, action]) => (
            <div key={keys} className="pe:contents">
              <dt className="pe:font-mono pe:font-semibold">{keys}</dt>
              <dd className="pe:m-0">{action}</dd>
            </div>
          ))}
        </dl>
      </section>
      {name === undefined ? null : <input type="hidden" name={name} value={json} />}
    </section>
  );
}
