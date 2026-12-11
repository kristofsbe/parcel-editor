// Network rules for browser proof scenarios: the demo may talk to its own
// host only. The live demo also loads aerial tiles and calls a geocoder;
// here those answers are stubbed (a plain tile and a fixed place), so the
// scenarios stay offline and deterministic. A request to any other host is
// blocked and reported as an error.
import { deflateSync, crc32 } from 'node:zlib';
import type { BrowserContext, Route } from 'playwright';

/** Hosts the live demo uses, each answered by a stub here. */
export const AERIAL_HOST = 'geo.api.vlaanderen.be';
export const GEOCODER_HOST = 'nominatim.openstreetmap.org';

/** The stubbed geocoder's one place: the middle of the sample farm (synthetic label). */
export const STUB_PLACE = {
  place_id: 1,
  display_name: 'Proof stub place, Haspengouw, Belgium',
  lat: '50.7815',
  lon: '5.2455',
  boundingbox: ['50.7790', '50.7840', '5.2410', '5.2500'],
} as const;

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, crc]);
}

/** A plain RGB PNG of `size` x `size` pixels. */
export function plainPng(size: number, rgb: readonly [number, number, number]): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8-bit, truecolour, deflate, no filter, no interlace
  const row = Buffer.alloc(1 + size * 3);
  for (let x = 0; x < size; x++) row.set(rgb, 1 + x * 3);
  const pixels = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Stub aerial tile: a muted field green, so the parcels stay readable. */
const TILE = plainPng(256, [138, 154, 107]);

export interface NetworkLog {
  /** Aerial tile requests answered with the stub tile. */
  tiles: number;
  /** Aerial tile requests the map cancelled itself (the view moved on). */
  tilesCancelled: number;
  /** Geocoder queries answered with the stub place, in order. */
  geocoderQueries: string[];
  /** Requests to any other host: blocked. */
  blocked: string[];
}

export type RequestKind = 'own' | 'tile' | 'geocoder' | 'blocked';

/** What the harness does with a request URL. */
export function classify(url: URL, ownOrigin: string): RequestKind {
  if (url.origin === ownOrigin) return 'own';
  if (url.protocol === 'https:' && url.hostname === AERIAL_HOST) return 'tile';
  if (url.protocol === 'https:' && url.hostname === GEOCODER_HOST && url.pathname === '/search')
    return 'geocoder';
  return 'blocked';
}

/**
 * Routes every request that leaves the demo's own origin: stub answers for
 * the aerial tiles and the geocoder, a block (and an error) for the rest.
 */
export async function guardNetwork(
  context: BrowserContext,
  ownOrigin: string,
  errors: string[],
): Promise<NetworkLog> {
  const log: NetworkLog = { tiles: 0, tilesCancelled: 0, geocoderQueries: [], blocked: [] };
  await context.route(
    (url) => url.origin !== ownOrigin,
    async (route: Route) => {
      const url = new URL(route.request().url());
      const cors = { 'access-control-allow-origin': '*' };
      switch (classify(url, ownOrigin)) {
        case 'tile':
          log.tiles += 1;
          await route.fulfill({ status: 200, contentType: 'image/png', body: TILE, headers: cors });
          return;
        case 'geocoder':
          log.geocoderQueries.push(url.searchParams.get('q') ?? '');
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify([STUB_PLACE]),
            headers: cors,
          });
          return;
        default:
          log.blocked.push(url.href);
          errors.push(`request to another host blocked: ${url.href}`);
          await route.abort('blockedbyclient');
      }
    },
  );
  return log;
}

/**
 * Whether a failed request is a tile the map cancelled itself: MapLibre
 * aborts tile requests it no longer needs when the view changes. Those are
 * counted, not reported as errors.
 */
export function isCancelledTile(url: string, errorText: string, ownOrigin: string): boolean {
  return errorText === 'net::ERR_ABORTED' && classify(new URL(url), ownOrigin) === 'tile';
}

/** One line for assertion details. */
export function describeNetwork(log: NetworkLog): string {
  return `${log.tiles} aerial tile requests (${log.tilesCancelled} cancelled by the map) and ${log.geocoderQueries.length} geocoder requests answered by stubs; ${log.blocked.length} requests to other hosts blocked`;
}
