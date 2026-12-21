import {
  type AsymmetricMatcher,
  describe,
  expect,
  test,
} from 'claude-code/testing';

import { fetchedBytes, fetchFailure } from '../hooks/fetch-bytes.ts';
import { IMAGE_LIMIT } from '../hooks/image-limit.ts';
import {
  fallbackScene,
  type ImageScene,
  imageBudget,
  planRequest,
  SceneKind,
  settler,
  textScene,
  toScene,
} from '../hooks/scene.ts';
import type { ValidMeme } from '../lib/fence.ts';
import { type CellSize, fitImage, type Room } from '../lib/fit.ts';
import { MemeDrawing } from '../lib/graphics.ts';
import { buildImageUrl } from '../lib/memegen.ts';
import { decodePng } from '../lib/png.ts';
import { CaptionPlacement, planRaster, toRasterCells } from '../lib/raster.ts';
import { MEME_TEMPLATES, MemeTemplate } from '../lib/templates.ts';
import { DRAKE_40_PNG, drakeBytes, memeOf, wholePngOf } from './fixtures.ts';

const DRAKE = MEME_TEMPLATES[MemeTemplate.Drake];
const SHORT_CAPTIONS: readonly string[] = ['A', 'B'];
const LONG_CAPTIONS: readonly string[] = [
  'writing every type out by hand',
  'letting the compiler infer them for you',
];
const SHORT_ALT = 'Drakeposting: A / B';

// Wide and tall enough for a raster that bakes short captions in.
const ROOMY: Room = { columns: 120, rows: 120 };
const CELL: CellSize = { width: 10, height: 20 };
const SQUARE_CELL_SHAPE = 1;

const UPPER_HALF_BLOCK = 0x2580;
const BYTES_PER_WORD = 4;
const LITTLE_ENDIAN = true;
const CELL_WORD = Object.freeze({ codePoint: 0, foreground: 1 });
// The top-left pixel of the 40x62 drake, as test/png.test.ts reads it.
const DRAKE_TOP_LEFT = 0xbba126;
const NOT_A_PNG = new TextEncoder().encode('<html>Not Found</html>');
const WIDTH_PARAMETER = 'width';
const MEBIBYTE = 1024 ** 2;
// What the debug log blames for bytes that are no whole PNG.
const TEXT_BODY_CAUSE = 'a hook on http.fetch turns binary bodies into text';
const NOT_FOUND_REASON = 'memegen answered 404';
const FIRST_URL = 'https://api.memegen.link/images/first.png';
const SECOND_URL = 'https://api.memegen.link/images/second.png';

const drakeOf = (captions: readonly string[]): ValidMeme =>
  memeOf([DRAKE.id, ...captions].join('\n'));

// A captions scene whose reason a matcher may stand for.
interface ExpectedFallback {
  readonly kind: SceneKind.Fallback;
  readonly alt: string;
  readonly reason: string | AsymmetricMatcher;
}

const captionsBecause = (
  alt: string,
  reason: string | AsymmetricMatcher,
): ExpectedFallback => ({ kind: SceneKind.Fallback, alt, reason });

const requestedWidth = (url: string): string | null =>
  new URL(url).searchParams.get(WIDTH_PARAMETER);

const cellWord = (cells: string, word: number): number =>
  new DataView(Uint8Array.fromBase64(cells).buffer).getUint32(
    word * BYTES_PER_WORD,
    LITTLE_ENDIAN,
  );

const imageOf = (byteLength: number): ImageScene => ({
  kind: SceneKind.Image,
  png: '',
  byteLength,
  columns: 1,
  rows: 1,
  alt: `${byteLength} bytes`,
});

describe('planRequest', () => {
  test('sizes an image by fitImage and asks for its captions at that width', () => {
    const request = planRequest(
      drakeOf(SHORT_CAPTIONS),
      MemeDrawing.Image,
      ROOMY,
      CELL,
    );
    const box = fitImage(DRAKE.aspect, ROOMY, CELL);

    expect(request.box).toEqual(box);
    expect(request.url).toBe(
      buildImageUrl(DRAKE.id, SHORT_CAPTIONS, box.requestWidth),
    );
    expect(requestedWidth(request.url)).toBe(String(box.requestWidth));
    expect(request.alt).toBe(SHORT_ALT);
  });

  test('sizes an image by the fallback cell shape when the terminal gives none', () => {
    const request = planRequest(
      drakeOf(SHORT_CAPTIONS),
      MemeDrawing.Image,
      ROOMY,
      undefined,
      SQUARE_CELL_SHAPE,
    );

    expect(request.box).toEqual(
      fitImage(DRAKE.aspect, ROOMY, undefined, SQUARE_CELL_SHAPE),
    );
  });

  test('bakes short captions into a raster that has the room for them', () => {
    const request = planRequest(
      drakeOf(SHORT_CAPTIONS),
      MemeDrawing.Raster,
      ROOMY,
    );

    expect(request.plan).toEqual(
      planRaster(DRAKE.aspect, SHORT_CAPTIONS, ROOMY),
    );
    expect(request.plan.placement).toBe(CaptionPlacement.Baked);
    expect(request.url).toBe(
      buildImageUrl(DRAKE.id, SHORT_CAPTIONS, request.plan.box.requestWidth),
    );
    expect(requestedWidth(request.url)).toBe(
      String(request.plan.box.requestWidth),
    );
    expect(request.alt).toBe(SHORT_ALT);
  });

  test('asks for the blank template when the captions stay outside the raster', () => {
    const request = planRequest(
      drakeOf(LONG_CAPTIONS),
      MemeDrawing.Raster,
      ROOMY,
    );

    expect(request.plan.placement).not.toBe(CaptionPlacement.Baked);
    expect(request.url).toBe(
      buildImageUrl(DRAKE.id, [], request.plan.box.requestWidth),
    );
  });

  test('plans a raster with the cell it is given', () => {
    const request = planRequest(
      drakeOf(LONG_CAPTIONS),
      MemeDrawing.Raster,
      ROOMY,
      CELL,
    );

    expect(request.plan).toEqual(
      planRaster(DRAKE.aspect, LONG_CAPTIONS, ROOMY, CELL),
    );
  });
});

describe('toScene', () => {
  test('hands an image its PNG as base64 in the box planned for it', () => {
    const request = planRequest(
      drakeOf(SHORT_CAPTIONS),
      MemeDrawing.Image,
      ROOMY,
      CELL,
    );

    expect(toScene(request, fetchedBytes(drakeBytes()))).toEqual({
      kind: SceneKind.Image,
      png: DRAKE_40_PNG,
      byteLength: drakeBytes().length,
      columns: request.box.columns,
      rows: request.box.rows,
      alt: SHORT_ALT,
    });
  });

  test('hands an image a PNG of exactly the bytes an Image may hold', () => {
    const request = planRequest(
      drakeOf(SHORT_CAPTIONS),
      MemeDrawing.Image,
      ROOMY,
    );

    expect(
      toScene(request, fetchedBytes(wholePngOf(IMAGE_LIMIT.maxBytes))),
    ).toMatchObject({
      kind: SceneKind.Image,
      byteLength: IMAGE_LIMIT.maxBytes,
    });
  });

  test('draws the captions for a PNG past the bytes an Image may hold', () => {
    const request = planRequest(
      drakeOf(SHORT_CAPTIONS),
      MemeDrawing.Image,
      ROOMY,
    );
    const length = IMAGE_LIMIT.maxBytes + 1;

    expect(toScene(request, fetchedBytes(wholePngOf(length)))).toEqual(
      captionsBecause(SHORT_ALT, expect.stringContaining(String(length))),
    );
  });

  test('packs a raster from the decoded PNG over its planned box', () => {
    const request = planRequest(
      drakeOf(SHORT_CAPTIONS),
      MemeDrawing.Raster,
      ROOMY,
    );
    const scene = toScene(request, fetchedBytes(drakeBytes()));

    expect(scene).toEqual({
      kind: SceneKind.Raster,
      cells: toRasterCells(decodePng(drakeBytes()), request.plan.box),
      plan: request.plan,
    });
    if (scene.kind !== SceneKind.Raster) {
      throw new Error('expected a raster scene');
    }
    expect(cellWord(scene.cells, CELL_WORD.codePoint)).toBe(UPPER_HALF_BLOCK);
    expect(cellWord(scene.cells, CELL_WORD.foreground)).toBe(DRAKE_TOP_LEFT);
  });

  for (const drawing of Object.values(MemeDrawing)) {
    const request = planRequest(drakeOf(SHORT_CAPTIONS), drawing, ROOMY);

    test(`draws the captions and why when no ${drawing} bytes came`, () => {
      expect(toScene(request, fetchFailure(NOT_FOUND_REASON))).toEqual(
        fallbackScene(SHORT_ALT, NOT_FOUND_REASON),
      );
    });

    test(`blames a hook when the ${drawing} bytes are no PNG`, () => {
      expect(toScene(request, fetchedBytes(NOT_A_PNG))).toEqual(
        captionsBecause(SHORT_ALT, expect.stringContaining(TEXT_BODY_CAUSE)),
      );
    });

    test(`blames a hook when the ${drawing} PNG is cut short`, () => {
      const png = drakeBytes();

      expect(
        toScene(request, fetchedBytes(png.subarray(0, png.length >> 1))),
      ).toEqual(
        captionsBecause(SHORT_ALT, expect.stringContaining(TEXT_BODY_CAUSE)),
      );
    });
  }
});

describe('imageBudget', () => {
  test('holds the 2 MiB that the Images of one drawing may hold together', () => {
    expect(IMAGE_LIMIT.maxBytes).toBe(2 * MEBIBYTE);
  });

  test('turns an Image that would pass the budget into its captions, in order', () => {
    const quarter = IMAGE_LIMIT.maxBytes / 4;
    const first = imageOf(3 * quarter);
    const tooMuch = imageOf(2 * quarter);
    const last = imageOf(quarter);

    expect([first, tooMuch, last].map(imageBudget())).toEqual([
      first,
      captionsBecause(tooMuch.alt, expect.any(String)),
      last,
    ]);
  });

  test('spends nothing on scenes without a picture', () => {
    const captions = textScene(SHORT_ALT);
    const missing = fallbackScene(SHORT_ALT, NOT_FOUND_REASON);
    const whole = imageOf(IMAGE_LIMIT.maxBytes);

    expect([captions, missing, whole].map(imageBudget())).toEqual([
      captions,
      missing,
      whole,
    ]);
  });

  test('starts each message with the whole budget', () => {
    const whole = imageOf(IMAGE_LIMIT.maxBytes);

    expect([whole].map(imageBudget())).toEqual([whole]);
    expect([whole].map(imageBudget())).toEqual([whole]);
  });
});

describe('settler', () => {
  test('logs why each meme drawn as its captions failed, under its subject', () => {
    const lines: string[] = [];
    const settle = settler((line) => {
      lines.push(line);
    });
    const image = imageOf(1);
    const missing = fallbackScene(SHORT_ALT, NOT_FOUND_REASON);
    const captions = textScene(SHORT_ALT);

    expect([
      settle({ subject: FIRST_URL, scene: image }),
      settle({ subject: SECOND_URL, scene: missing }),
      settle({ subject: FIRST_URL, scene: captions }),
    ]).toEqual([image, missing, captions]);
    expect(lines).toEqual([`${SECOND_URL}: ${NOT_FOUND_REASON}`]);
  });

  test('spends one Image budget across the memes it settles, in order', () => {
    const lines: string[] = [];
    const settle = settler((line) => {
      lines.push(line);
    });
    const quarter = IMAGE_LIMIT.maxBytes / 4;
    const first = imageOf(3 * quarter);
    const tooMuch = imageOf(2 * quarter);

    expect(settle({ subject: FIRST_URL, scene: first })).toEqual(first);
    expect(settle({ subject: SECOND_URL, scene: tooMuch })).toEqual(
      captionsBecause(tooMuch.alt, expect.any(String)),
    );
    expect(lines).toEqual([expect.stringContaining(SECOND_URL)]);
  });
});

describe('textScene', () => {
  test('carries the captions as text', () => {
    expect(textScene(SHORT_ALT)).toEqual({
      kind: SceneKind.Text,
      alt: SHORT_ALT,
    });
  });
});
