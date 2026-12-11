/**
 * Address search: a labelled field and a Search button, no autocomplete. One
 * request per search; the results are buttons that show the place on the map.
 */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { Geocoder, Place } from '../geocode.ts';
import { TEXT } from '../text.ts';
import { Alert, Button } from './ui.tsx';

export function PlaceSearch({
  geocode,
  onChoose,
}: {
  readonly geocode: Geocoder;
  readonly onChoose: (place: Place) => void;
}) {
  const ids = useId();
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState(false);
  const [places, setPlaces] = useState<readonly Place[] | null>(null);
  const [status, setStatus] = useState('');
  const [problem, setProblem] = useState('');
  const last = useRef<{ query: string; places: readonly Place[] } | null>(null);
  const firstResult = useRef<HTMLButtonElement>(null);
  const busy = useRef(false);
  // Bumped when a search found places: the first one then takes focus.
  const [focusTick, setFocusTick] = useState(0);
  useEffect(() => {
    if (focusTick > 0) firstResult.current?.focus();
  }, [focusTick]);

  const show = (found: readonly Place[], text: string) => {
    setPlaces(found);
    setStatus(found.length === 0 ? TEXT.search.none(text) : TEXT.search.found(found.length));
    // Results first: focus the first one, so Enter shows it on the map.
    if (found.length > 0) setFocusTick((n) => n + 1);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const text = query.trim();
    if (busy.current) return;
    setProblem('');
    if (text === '') {
      setStatus('');
      setProblem(TEXT.search.empty);
      return;
    }
    // The same query again reuses the answer: no second request.
    if (last.current?.query === text) {
      show(last.current.places, text);
      return;
    }
    busy.current = true;
    setPending(true);
    setStatus(TEXT.search.searching);
    const result = await geocode(text);
    busy.current = false;
    setPending(false);
    if (!result.ok) {
      setStatus('');
      setPlaces(null);
      setProblem(TEXT.search.failed);
      return;
    }
    last.current = { query: text, places: result.places };
    show(result.places, text);
  };

  return (
    <section aria-labelledby={`${ids}-heading`} className="flex flex-col gap-2">
      <h2 id={`${ids}-heading`} className="sr-only">
        {TEXT.search.heading}
      </h2>
      <form
        role="search"
        aria-labelledby={`${ids}-heading`}
        onSubmit={(e) => void submit(e)}
        className="flex flex-wrap items-end gap-2"
      >
        <div className="flex flex-col gap-1">
          <label htmlFor={`${ids}-query`} className="text-sm font-medium">
            {TEXT.search.label}
          </label>
          <input
            id={`${ids}-query`}
            type="search"
            autoComplete="off"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-80 max-w-full rounded border border-slate-500 bg-white px-2 py-1.5 text-sm"
          />
        </div>
        <Button type="submit" aria-disabled={pending ? true : undefined}>
          {pending ? TEXT.search.searching : TEXT.search.button}
        </Button>
        <p role="status" className="m-0 self-center text-sm text-slate-700">
          {status}
        </p>
      </form>
      <Alert>{problem}</Alert>
      {places !== null && places.length > 0 && (
        <div className="flex flex-col gap-1">
          <h3 id={`${ids}-results`} className="sr-only">
            {TEXT.search.resultsHeading}
          </h3>
          <ul aria-labelledby={`${ids}-results`} className="m-0 flex list-none flex-col gap-1 p-0">
            {places.map((place, i) => (
              <li key={place.id}>
                <button
                  ref={i === 0 ? firstResult : undefined}
                  type="button"
                  onClick={() => {
                    setStatus(TEXT.search.moved(place.label));
                    onChoose(place);
                  }}
                  className="w-full cursor-pointer rounded border border-slate-400 bg-white px-2 py-1 text-left text-sm hover:bg-slate-100"
                >
                  {place.label}
                </button>
              </li>
            ))}
          </ul>
          <p className="m-0 text-xs text-slate-700">
            {TEXT.search.attribution}{' '}
            <a href={TEXT.search.attributionLink}>{TEXT.search.attributionName}</a>
          </p>
        </div>
      )}
    </section>
  );
}
