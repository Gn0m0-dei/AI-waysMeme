import type {
  HttpInit,
  HttpResponse,
  HttpStreamChunk,
  HttpStreamOptions,
} from 'claude-code';
import { describe, expect, test } from 'claude-code/testing';

import {
  FETCH,
  FetchKind,
  type FetchResult,
  fetchedBytes,
  readBytes,
  remainingMs,
  type StreamBytes,
} from '../hooks/fetch-bytes.ts';
import { IMAGE_LIMIT } from '../hooks/image-limit.ts';
import { DRAKE_40_PNG, drakeBytes, wholePngOf } from './fixtures.ts';

interface StreamCall {
  readonly url: string;
  readonly init?: HttpInit;
  readonly options?: HttpStreamOptions;
}

interface FakeNetwork {
  readonly stream: StreamBytes;
  readonly calls: readonly StreamCall[];
}

interface Route {
  readonly pieces: readonly HttpStreamChunk[];
  readonly response: HttpResponse;
}

// A network whose answers wait until the test opens it: what it is asked for
// stays in flight until then.
interface GatedNetwork extends FakeNetwork {
  readonly open: () => void;
}

interface Gate {
  readonly opened: Promise<void>;
  readonly open: () => void;
}

// A redirect that leaves the origin asked, named, and where it points.
interface Elsewhere {
  readonly name: string;
  readonly key: string;
  readonly location: string;
}

// How a download may end other than with bytes.
interface Ending {
  readonly name: string;
  readonly key: string;
  readonly response: HttpResponse | Error;
}

const OK: HttpResponse = { status: 200, ok: true, headers: {}, text: '' };
const NOT_FOUND: HttpResponse = {
  status: 404,
  ok: false,
  headers: {},
  text: '',
};
const MANUAL: HttpInit['redirect'] = 'manual';
const FOUND = 302;
const redirectTo = (location: string): HttpResponse => ({
  status: FOUND,
  ok: false,
  headers: { location },
  text: '',
});
// The host's own `follow` limit.
const HOST_REDIRECTS = 5;
const NO_HOPS = 0;
const UNROUTED: Route = { pieces: [], response: NOT_FOUND };
const LOOPBACK = 'http://127.0.0.1:8080/admin/reset';
const PIECES = 3;
const SECOND = 1000;
const OPENED: Promise<void> = Promise.resolve();
const BUSY = 'too many downloads at once';
const NOTHING_LEFT = 0;
const STARTED_AT = 5 * SECOND;
const A_FRACTION_MS = 0.25;
const ELSEWHERE: readonly Elsewhere[] = [
  { name: 'another origin', key: 'elsewhere', location: LOOPBACK },
  {
    name: 'plain http on the same host',
    key: 'downgraded',
    location: 'http://api.memegen.link/images/downgraded.png',
  },
  {
    name: 'another host written without its scheme',
    key: 'protocol-relative',
    location: '//127.0.0.1:8080/admin/reset',
  },
];
const ENDINGS: readonly Ending[] = [
  {
    name: 'whose request failed',
    key: 'rejected',
    response: new Error('refused'),
  },
  { name: 'answered other than 2xx', key: 'not-found', response: NOT_FOUND },
];

const PAGE_BYTES = new TextEncoder().encode('<html>Not Found</html>');

// Each test asks for a URL of its own: the cache outlives a test.
const urlOf = (name: string): string =>
  `https://api.memegen.link/images/${name}.png`;

const bytePieces = (bytes: Uint8Array): readonly HttpStreamChunk[] => {
  const size = Math.ceil(bytes.length / PIECES);
  return Array.from({ length: PIECES }, (_, index) => ({
    base64: bytes.subarray(index * size, (index + 1) * size).toBase64(),
  }));
};

const gateOf = (): Gate => {
  let open = (): void => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { opened, open: () => open() };
};

// One answer of $.http.stream as the host gives it, once `opened`: the pieces,
// then the response; or a failure at the first pull, as a refused or timed-out
// call does, with `result` rejecting too and nobody else to catch it.
const answerOf = (
  pieces: readonly HttpStreamChunk[],
  response: HttpResponse | Error,
  opened: Promise<void>,
): ReturnType<StreamBytes> => {
  const body = (async function* () {
    await opened;
    if (response instanceof Error) {
      throw response;
    }
    yield* pieces;
    return response;
  })();
  const result = opened.then(() =>
    response instanceof Error ? Promise.reject(response) : response,
  );
  return Object.assign(body, { result });
};

const fakeNetwork = (
  pieces: readonly HttpStreamChunk[],
  response: HttpResponse | Error,
  opened: Promise<void> = OPENED,
): FakeNetwork => {
  const calls: StreamCall[] = [];
  const stream: StreamBytes = (url, init, options) => {
    calls.push({ url, init, options });
    return answerOf(pieces, response, opened);
  };
  return { stream, calls };
};

const gatedNetwork = (
  pieces: readonly HttpStreamChunk[],
  response: HttpResponse | Error,
): GatedNetwork => {
  const { opened, open } = gateOf();
  return { ...fakeNetwork(pieces, response, opened), open };
};

// A network of several URLs, where the host's default `follow` goes on to a
// redirect's location by itself, five times at most: every URL it reaches is a
// call.
const routedNetwork = (
  routes: Readonly<Record<string, Route>>,
): FakeNetwork => {
  const calls: StreamCall[] = [];
  const reach = (
    url: string,
    init: HttpInit | undefined,
    options: HttpStreamOptions | undefined,
    hops: number,
  ): ReturnType<StreamBytes> => {
    calls.push({ url, init, options });
    const { pieces, response } = routes[url] ?? UNROUTED;
    const location = response.headers.location;
    return init?.redirect !== MANUAL &&
      location !== undefined &&
      hops < HOST_REDIRECTS
      ? reach(new URL(location, url).href, init, options, hops + 1)
      : answerOf(pieces, response, OPENED);
  };
  const stream: StreamBytes = (url, init, options) =>
    reach(url, init, options, NO_HOPS);
  return { stream, calls };
};

const bytesOf = (result: FetchResult): string | undefined =>
  result.kind === FetchKind.Bytes ? result.bytes.toBase64() : undefined;

const reasonOf = (result: FetchResult): string | undefined =>
  result.kind === FetchKind.Failed ? result.reason : undefined;

// Every slot taken, each by a URL of its own that `network` answers.
const fillSlots = (
  network: FakeNetwork,
  name: string,
): readonly Promise<FetchResult>[] =>
  Array.from({ length: FETCH.inFlight }, (_, index) =>
    readBytes(network.stream, urlOf(`${name}-${index}`)),
  );

describe('readBytes', () => {
  test('joins the pieces of a PNG back into its bytes', async () => {
    const network = fakeNetwork(bytePieces(drakeBytes()), OK);

    expect(await readBytes(network.stream, urlOf('joins'))).toEqual(
      fetchedBytes(drakeBytes()),
    );
  });

  test('asks the host for bytes, within its timeout', async () => {
    const network = fakeNetwork(bytePieces(drakeBytes()), OK);

    await readBytes(network.stream, urlOf('asks'));

    expect(network.calls).toEqual([
      {
        url: urlOf('asks'),
        init: { timeoutMs: FETCH.timeoutMs, redirect: MANUAL },
        options: { as: 'bytes' },
      },
    ]);
  });

  for (const { name, key, location } of ELSEWHERE) {
    test(`does not follow a redirect to ${name}`, async () => {
      const network = routedNetwork({
        [urlOf(key)]: { pieces: [], response: redirectTo(location) },
        [new URL(location, urlOf(key)).href]: {
          pieces: bytePieces(drakeBytes()),
          response: OK,
        },
      });

      expect(await readBytes(network.stream, urlOf(key))).toEqual({
        kind: FetchKind.Failed,
        reason: expect.stringContaining(String(FOUND)),
      });
      expect(network.calls.map(({ url }) => url)).toEqual([urlOf(key)]);
    });
  }

  test('follows a redirect within the origin asked', async () => {
    const network = routedNetwork({
      [urlOf('moved')]: {
        pieces: [],
        response: redirectTo('/images/moved-here.png'),
      },
      [urlOf('moved-here')]: { pieces: bytePieces(drakeBytes()), response: OK },
    });

    const result = await readBytes(network.stream, urlOf('moved'));

    expect(bytesOf(result)).toBe(DRAKE_40_PNG);
    expect(network.calls.map(({ url }) => url)).toEqual([
      urlOf('moved'),
      urlOf('moved-here'),
    ]);
  });

  test('stops following redirects within the origin past its limit', async () => {
    const network = routedNetwork({
      [urlOf('loop')]: { pieces: [], response: redirectTo(urlOf('loop')) },
    });

    expect(await readBytes(network.stream, urlOf('loop'))).toEqual({
      kind: FetchKind.Failed,
      reason: expect.stringContaining(String(FOUND)),
    });
    expect(network.calls).toHaveLength(FETCH.redirects + 1);
  });

  test('gives a redirect no more than what is left of the timeout', async () => {
    const network = routedNetwork({
      [urlOf('hop')]: {
        pieces: [],
        response: redirectTo('/images/hop-to.png'),
      },
      [urlOf('hop-to')]: { pieces: bytePieces(drakeBytes()), response: OK },
    });

    await readBytes(network.stream, urlOf('hop'));
    const [first, second] = network.calls.map(({ init }) => init?.timeoutMs);

    expect(first).toBe(FETCH.timeoutMs);
    expect(second).toBeGreaterThan(NOTHING_LEFT);
    expect(second).toBeLessThanOrEqual(FETCH.timeoutMs);
  });

  test('waits ten seconds at most for a picture', () => {
    expect(FETCH.timeoutMs).toBe(10 * SECOND);
  });

  test('says which status answered other than 2xx', async () => {
    const network = fakeNetwork(bytePieces(drakeBytes()), NOT_FOUND);

    expect(await readBytes(network.stream, urlOf('missing'))).toEqual({
      kind: FetchKind.Failed,
      reason: expect.stringContaining('404'),
    });
  });

  test('says why when a piece comes as text', async () => {
    const network = fakeNetwork([{ text: '<html>Not Found</html>' }], OK);

    expect(await readBytes(network.stream, urlOf('text'))).toEqual({
      kind: FetchKind.Failed,
      reason: expect.any(String),
    });
  });

  test('says why the request failed', async () => {
    const network = fakeNetwork([], new Error('refused'));

    expect(await readBytes(network.stream, urlOf('refused'))).toEqual({
      kind: FetchKind.Failed,
      reason: expect.stringContaining('refused'),
    });
  });

  test('hands on bytes that are no PNG for the scene to judge', async () => {
    const network = fakeNetwork(bytePieces(PAGE_BYTES), OK);

    expect(await readBytes(network.stream, urlOf('page'))).toEqual(
      fetchedBytes(PAGE_BYTES),
    );
  });

  test('answers a URL it already read without asking again', async () => {
    const network = fakeNetwork(bytePieces(drakeBytes()), OK);

    await readBytes(network.stream, urlOf('cached'));
    const again = await readBytes(network.stream, urlOf('cached'));

    expect(bytesOf(again)).toBe(DRAKE_40_PNG);
    expect(network.calls).toHaveLength(1);
  });

  test('asks once for a URL asked for again while it downloads', async () => {
    const network = fakeNetwork(bytePieces(drakeBytes()), OK);

    const both = await Promise.all([
      readBytes(network.stream, urlOf('in-flight')),
      readBytes(network.stream, urlOf('in-flight')),
    ]);

    expect(both.map(bytesOf)).toEqual([DRAKE_40_PNG, DRAKE_40_PNG]);
    expect(network.calls).toHaveLength(1);
  });

  test('refuses a download past those in flight, asking for nothing', async () => {
    const network = gatedNetwork(bytePieces(drakeBytes()), OK);
    const inFlight = fillSlots(network, 'full');
    const past = readBytes(network.stream, urlOf('past-full'));

    network.open();
    await Promise.all(inFlight);

    expect(reasonOf(await past)).toBe(BUSY);
    expect(network.calls).toHaveLength(FETCH.inFlight);
  });

  test('downloads again once those in flight are done, a URL refused too', async () => {
    const network = gatedNetwork(bytePieces(drakeBytes()), OK);
    const inFlight = fillSlots(network, 'done');
    const refused = readBytes(network.stream, urlOf('refused-once'));

    network.open();
    await Promise.all([...inFlight, refused]);
    const again = await readBytes(network.stream, urlOf('refused-once'));
    const fresh = await readBytes(network.stream, urlOf('after-done'));

    expect(bytesOf(again)).toBe(DRAKE_40_PNG);
    expect(bytesOf(fresh)).toBe(DRAKE_40_PNG);
  });

  test('shares a download in flight for its URL, without a slot of its own', async () => {
    const network = gatedNetwork(bytePieces(drakeBytes()), OK);
    const inFlight = fillSlots(network, 'shared');
    const again = readBytes(network.stream, urlOf('shared-0'));

    network.open();
    const results = await Promise.all([...inFlight, again]);

    expect(results.map(bytesOf)).toEqual(
      Array.from({ length: FETCH.inFlight + 1 }, () => DRAKE_40_PNG),
    );
    expect(network.calls).toHaveLength(FETCH.inFlight);
  });

  for (const { name, key, response } of ENDINGS) {
    test(`frees the slot of a download ${name}`, async () => {
      const failing = fakeNetwork([], response);
      const working = fakeNetwork(bytePieces(drakeBytes()), OK);

      await Promise.all(fillSlots(failing, `freed-${key}`));
      const after = await readBytes(working.stream, urlOf(`after-${key}`));

      expect(bytesOf(after)).toBe(DRAKE_40_PNG);
    });
  }

  test('asks again for a URL whose request failed', async () => {
    const failing = fakeNetwork([], new Error('timed out'));
    const working = fakeNetwork(bytePieces(drakeBytes()), OK);

    await readBytes(failing.stream, urlOf('retried'));
    const again = await readBytes(working.stream, urlOf('retried'));

    expect(bytesOf(again)).toBe(DRAKE_40_PNG);
    expect(working.calls).toHaveLength(1);
  });

  test('asks again for a URL whose bytes were no whole PNG', async () => {
    const network = fakeNetwork(bytePieces(PAGE_BYTES), OK);

    await readBytes(network.stream, urlOf('no-png'));
    await readBytes(network.stream, urlOf('no-png'));

    expect(network.calls).toHaveLength(2);
  });

  test('asks again for a URL whose PNG is past what an Image may hold', async () => {
    const network = fakeNetwork(
      bytePieces(wholePngOf(IMAGE_LIMIT.maxBytes + 1)),
      OK,
    );

    await readBytes(network.stream, urlOf('too-large'));
    await readBytes(network.stream, urlOf('too-large'));

    expect(network.calls).toHaveLength(2);
  });

  test('keeps a PNG of exactly what an Image may hold', async () => {
    const network = fakeNetwork(
      bytePieces(wholePngOf(IMAGE_LIMIT.maxBytes)),
      OK,
    );

    await readBytes(network.stream, urlOf('largest'));
    await readBytes(network.stream, urlOf('largest'));

    expect(network.calls).toHaveLength(1);
  });

  test('forgets the oldest URL once the cache is full', async () => {
    const network = fakeNetwork(bytePieces(drakeBytes()), OK);
    const oldest = urlOf('full-oldest');
    const newest = urlOf('full-newest');
    const between = Array.from({ length: FETCH.cacheEntries - 1 }, (_, index) =>
      urlOf(`full-${index}`),
    );

    for (const url of [oldest, ...between, newest]) {
      await readBytes(network.stream, url);
    }
    await readBytes(network.stream, newest);
    await readBytes(network.stream, oldest);

    expect(network.calls.map(({ url }) => url)).toEqual([
      oldest,
      ...between,
      newest,
      oldest,
    ]);
  });
});

describe('remainingMs', () => {
  test('gives the first request the whole timeout', () => {
    expect(remainingMs(STARTED_AT, STARTED_AT)).toBe(FETCH.timeoutMs);
  });

  test('gives a redirect what is left since the first request', () => {
    expect(remainingMs(STARTED_AT, STARTED_AT + 3 * SECOND)).toBe(
      FETCH.timeoutMs - 3 * SECOND,
    );
  });

  test('counts what is left in whole milliseconds, rounded down', () => {
    expect(remainingMs(STARTED_AT, STARTED_AT + A_FRACTION_MS)).toBe(
      FETCH.timeoutMs - 1,
    );
  });

  test('leaves nothing once less than a millisecond is left', () => {
    expect(
      remainingMs(STARTED_AT, STARTED_AT + FETCH.timeoutMs - A_FRACTION_MS),
    ).toBeUndefined();
    expect(
      remainingMs(STARTED_AT, STARTED_AT + FETCH.timeoutMs),
    ).toBeUndefined();
    expect(
      remainingMs(STARTED_AT, STARTED_AT + FETCH.timeoutMs + SECOND),
    ).toBeUndefined();
  });
});
