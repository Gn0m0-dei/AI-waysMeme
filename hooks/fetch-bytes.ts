import type {
  EngineInterface,
  HttpInit,
  HttpResponse,
  HttpStreamChunk,
  HttpStreamOptions,
} from 'claude-code';

import { concat, isWholePng } from '../lib/png.ts';
import { reasonOf } from './failure.ts';
import { IMAGE_LIMIT } from './image-limit.ts';

// $.http.stream itself, handed in as a function: claude plugin validate follows
// `$` into another file only through a function declaration, and a function
// is also what a test can stand in for with real PNG bytes.
export type StreamBytes = EngineInterface['http']['stream'];

export const FETCH = Object.freeze({
  // The reply waits on each closed fence, and memegen renders a picture on
  // demand: past this the captions as text serve better than a reply held up.
  timeoutMs: 10_000,
  // A resize redraws every meme on screen: enough to keep those without
  // holding a long conversation's pictures.
  cacheEntries: 16,
  // The host's own `follow` goes wherever a 3xx points, a loopback or LAN
  // address included: a redirect is followed here instead, within the origin
  // asked alone. Enough for memegen to point at its canonical URL.
  redirects: 2,
  // The cache bounds what is kept, not what is in flight: a reply of
  // thousands of fences, such as one a prompt injection asked for, would
  // otherwise hold every download at once in the hook runtime, gigabytes of
  // them.
  inFlight: 4,
});

export enum FetchKind {
  Bytes = 'bytes',
  Failed = 'failed',
}

export interface FetchedBytes {
  readonly kind: FetchKind.Bytes;
  readonly bytes: Uint8Array;
}

export interface FetchFailure {
  readonly kind: FetchKind.Failed;
  readonly reason: string;
}

export type FetchResult = FetchedBytes | FetchFailure;

type BytePiece = Extract<HttpStreamChunk, { readonly base64: string }>;

const BYTES: HttpStreamOptions['as'] = 'bytes';
const MANUAL: HttpInit['redirect'] = 'manual';
const REDIRECT_STATUSES: ReadonlySet<number> = new Set([
  301, 302, 303, 307, 308,
]);

const REASON = Object.freeze({
  status: (status: number): string => `answered ${status}`,
  text: 'answered with text where bytes were asked for',
  timedOut: 'timed out',
  busy: 'too many downloads at once',
});

const NOTHING_LEFT = 0;

// One request of a picture's: the first, or a redirect it follows.
interface Hop {
  readonly startedAt: number;
  readonly timeoutMs: number | undefined;
  readonly redirectsLeft: number;
}

export const fetchedBytes = (bytes: Uint8Array): FetchedBytes => ({
  kind: FetchKind.Bytes,
  bytes,
});

export const fetchFailure = (reason: string): FetchFailure => ({
  kind: FetchKind.Failed,
  reason,
});

// One download per URL, in flight or done: a second ask while the first is
// under way waits on it. A Map iterates in insertion order: its first key is
// the oldest.
const cache = new Map<string, Promise<FetchResult>>();

// Downloads under way, each holding a slot until it settles, however it does.
let downloading = 0;

const takeSlot = (): boolean => {
  if (downloading >= FETCH.inFlight) {
    return false;
  }
  downloading += 1;
  return true;
};

const releaseSlot = (): void => {
  downloading -= 1;
};

const remember = (url: string, pending: Promise<FetchResult>): void => {
  cache.set(url, pending);
  for (const oldest of cache.keys()) {
    if (cache.size <= FETCH.cacheEntries) {
      return;
    }
    cache.delete(oldest);
  }
};

// Only a whole PNG an Image may hold is kept, which bounds the cache to
// cacheEntries times IMAGE_LIMIT.maxBytes: a failed request, bytes that are
// no picture, or one too large to draw is asked for again at the next redraw.
const isPicture = (result: FetchResult): boolean =>
  result.kind === FetchKind.Bytes &&
  result.bytes.length <= IMAGE_LIMIT.maxBytes &&
  isWholePng(result.bytes);

// Asked for as bytes, every piece is { base64 }, a hook's answer included:
// the UTF-8 of its text, which isWholePng and decodePng turn away. The guard
// is for the type, whose pieces may be { text }.
const isBytes = (piece: HttpStreamChunk): piece is BytePiece =>
  piece.base64 !== undefined;

const joinPieces = (pieces: readonly HttpStreamChunk[]): FetchResult =>
  pieces.every(isBytes)
    ? fetchedBytes(
        concat(pieces.map(({ base64 }) => Uint8Array.fromBase64(base64))),
      )
    : fetchFailure(REASON.text);

const collect = async (
  body: AsyncIterable<HttpStreamChunk>,
): Promise<readonly HttpStreamChunk[]> => {
  const pieces: HttpStreamChunk[] = [];
  for await (const piece of body) {
    pieces.push(piece);
  }
  return pieces;
};

const toResult = (
  pieces: readonly HttpStreamChunk[],
  { ok, status }: HttpResponse,
): FetchResult =>
  ok ? joinPieces(pieces) : fetchFailure(REASON.status(status));

// Where a redirect within the origin of `url` points, or undefined for any
// other answer: a redirect elsewhere stays the 3xx it is.
const sameOriginTarget = (
  url: string,
  { status, headers: { location } }: HttpResponse,
): string | undefined => {
  const target =
    REDIRECT_STATUSES.has(status) && location !== undefined
      ? new URL(location, url)
      : undefined;
  return target?.origin === new URL(url).origin ? target.href : undefined;
};

// What a hop may take of its picture's one deadline, counted from the first
// request, in whole milliseconds; undefined once less than one is left. A
// redirect does not start the timeout over: each would hold the reply up for
// a whole FETCH.timeoutMs of its own.
export const remainingMs = (
  startedAt: number,
  now: number,
): number | undefined => {
  const left = Math.floor(FETCH.timeoutMs - (now - startedAt));
  return left > NOTHING_LEFT ? left : undefined;
};

const firstHop = (): Hop => ({
  startedAt: performance.now(),
  timeoutMs: FETCH.timeoutMs,
  redirectsLeft: FETCH.redirects,
});

const nextHop = ({ startedAt, redirectsLeft }: Hop): Hop => ({
  startedAt,
  timeoutMs: remainingMs(startedAt, performance.now()),
  redirectsLeft: redirectsLeft - 1,
});

// The pieces and `result` are awaited together: a failed request rejects
// both, and neither rejection may go unhandled.
const download = async (
  stream: StreamBytes,
  url: string,
  hop: Hop = firstHop(),
): Promise<FetchResult> => {
  if (hop.timeoutMs === undefined) {
    return fetchFailure(REASON.timedOut);
  }
  const body = stream(
    url,
    { timeoutMs: hop.timeoutMs, redirect: MANUAL },
    { as: BYTES },
  );
  const [pieces, response] = await Promise.all([collect(body), body.result]);
  const target = sameOriginTarget(url, response);
  return target !== undefined && hop.redirectsLeft > 0
    ? download(stream, target, nextHop(hop))
    : toResult(pieces, response);
};

// Never rejects: a refused, failed or timed-out request comes back as why. A
// URL already asked for waits on its download without a slot; one past the
// slots is refused, and never kept, so the next redraw asks again.
export const readBytes = (
  stream: StreamBytes,
  url: string,
): Promise<FetchResult> => {
  const cached = cache.get(url);
  if (cached !== undefined) {
    return cached;
  }
  if (!takeSlot()) {
    return Promise.resolve(fetchFailure(REASON.busy));
  }
  const pending: Promise<FetchResult> = download(stream, url)
    .catch((error: unknown) => fetchFailure(reasonOf(error)))
    .finally(releaseSlot)
    .then((result) => {
      if (!isPicture(result) && cache.get(url) === pending) {
        cache.delete(url);
      }
      return result;
    });
  remember(url, pending);
  return pending;
};
