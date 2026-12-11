/**
 * Place search for the demo: one Nominatim request per search, places in
 * Belgium only. The fetch function is passed in, so tests never use the
 * network. Nominatim's usage policy: no autocomplete, at most one request
 * per second, OpenStreetMap attribution shown with the results.
 */

export interface Place {
  readonly id: string;
  readonly label: string;
  /** `[west, south, east, north]` in WGS84. */
  readonly bounds: readonly [number, number, number, number];
}

export type GeocodeError = 'http' | 'network' | 'format';

export type GeocodeResult =
  | { readonly ok: true; readonly places: readonly Place[] }
  | { readonly ok: false; readonly error: GeocodeError };

export type Geocoder = (query: string) => Promise<GeocodeResult>;

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export const NOMINATIM_SEARCH = 'https://nominatim.openstreetmap.org/search';
export const MAX_PLACES = 5;

/** The search URL for a query. */
export function nominatimUrl(query: string): string {
  const params = new URLSearchParams({
    q: query,
    countrycodes: 'be',
    format: 'jsonv2',
    limit: String(MAX_PLACES),
  });
  return `${NOMINATIM_SEARCH}?${params.toString()}`;
}

function toPlace(item: unknown): Place | null {
  if (typeof item !== 'object' || item === null) return null;
  const { place_id: id, display_name: label, boundingbox: box } = item as Record<string, unknown>;
  if (typeof label !== 'string' || !Array.isArray(box) || box.length !== 4) return null;
  // Nominatim's box is [south, north, west, east], as strings.
  const [south, north, west, east] = box.map((v) => Number(v));
  if (![south, north, west, east].every((v) => Number.isFinite(v))) return null;
  return {
    id: typeof id === 'number' || typeof id === 'string' ? String(id) : label,
    label,
    bounds: [west ?? 0, south ?? 0, east ?? 0, north ?? 0],
  };
}

/** Reads a Nominatim jsonv2 search response. */
export function parsePlaces(body: unknown): readonly Place[] | null {
  if (!Array.isArray(body)) return null;
  const places = body.map(toPlace);
  return places.every((p) => p !== null) ? places.slice(0, MAX_PLACES) : null;
}

export function nominatim(fetchFn: FetchLike = (url, init) => fetch(url, init)): Geocoder {
  return async (query) => {
    let response: Response;
    try {
      response = await fetchFn(nominatimUrl(query), { headers: { Accept: 'application/json' } });
    } catch {
      return { ok: false, error: 'network' };
    }
    if (!response.ok) return { ok: false, error: 'http' };
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return { ok: false, error: 'format' };
    }
    const places = parsePlaces(body);
    return places === null ? { ok: false, error: 'format' } : { ok: true, places };
  };
}
