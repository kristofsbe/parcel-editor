import { describe, expect, it, vi } from 'vite-plus/test';
import { nominatim, nominatimUrl, parsePlaces, type FetchLike } from './geocode.ts';

const ITEM = {
  place_id: 42,
  display_name: 'Kerkstraat, Borgloon, Limburg, België',
  lat: '50.80',
  lon: '5.34',
  boundingbox: ['50.79', '50.81', '5.33', '5.35'],
};

const answer =
  (body: unknown, init: ResponseInit = { status: 200 }): FetchLike =>
  async () =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), init);

describe('nominatimUrl', () => {
  it('asks for at most 5 places in Belgium as jsonv2, with the query encoded', () => {
    const url = new URL(nominatimUrl('Kerkstraat 1 & 2, Borgloon'));
    expect(url.origin + url.pathname).toBe('https://nominatim.openstreetmap.org/search');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      q: 'Kerkstraat 1 & 2, Borgloon',
      countrycodes: 'be',
      format: 'jsonv2',
      limit: '5',
    });
  });
});

describe('nominatim', () => {
  it('makes one request per search and reads the places', async () => {
    const fetchFn = vi.fn(answer([ITEM]));
    const result = await nominatim(fetchFn)('Borgloon');
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      ok: true,
      places: [
        {
          id: '42',
          label: 'Kerkstraat, Borgloon, Limburg, België',
          bounds: [5.33, 50.79, 5.35, 50.81],
        },
      ],
    });
  });

  it('reports no places as an empty list', async () => {
    expect(await nominatim(answer([]))('nowhere')).toEqual({ ok: true, places: [] });
  });

  it('reports HTTP errors, network errors and unexpected bodies', async () => {
    expect(await nominatim(answer('busy', { status: 429 }))('x')).toEqual({
      ok: false,
      error: 'http',
    });
    const offline: FetchLike = () => Promise.reject(new TypeError('Failed to fetch'));
    expect(await nominatim(offline)('x')).toEqual({ ok: false, error: 'network' });
    expect(await nominatim(answer('not json'))('x')).toEqual({ ok: false, error: 'format' });
    expect(await nominatim(answer({ error: 'x' }))('x')).toEqual({ ok: false, error: 'format' });
  });

  it('refuses items without a usable bounding box', () => {
    expect(parsePlaces([{ ...ITEM, boundingbox: ['a', 'b', 'c', 'd'] }])).toBeNull();
    expect(parsePlaces([{ display_name: 'x' }])).toBeNull();
    expect(
      parsePlaces(Array.from({ length: 7 }, (_, i) => ({ ...ITEM, place_id: i }))),
    ).toHaveLength(5);
  });
});
