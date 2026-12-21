import { describe, expect, test } from 'claude-code/testing';

import {
  concat,
  decodePng,
  isWholePng,
  PngChunk,
  PngColorType,
  PngFilter,
} from '../lib/png.ts';
import { unzlibSync, zlibSync } from '../vendor/fflate/index.js';
import { DRAKE_40_PNG } from './fixtures.ts';

const SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const BIT_DEPTH = 8;
const BYTES_PER_PIXEL = 3;
// Offsets inside a chunk and inside the IHDR data, as the PNG spec lays them
// out; a chunk's overhead is its length, type and CRC fields.
const CHUNK = Object.freeze({ length: 0, type: 4, data: 8, overhead: 12 });
const IHDR = Object.freeze({
  width: 0,
  height: 4,
  bitDepth: 8,
  colorType: 9,
  length: 13,
});

const MEBIBYTE = 1024 ** 2;
// The largest side the decoder takes: an Image's rgba caps there.
const LARGEST_SIDE = 2048;
// Inflated, 64 MiB of zeros; written, about 400 KiB.
const BOMB_BYTES = 64 * MEBIBYTE;
const SMALL_BOMB_MATCHES = 10;
const BITS_PER_BYTE = 8;
// One deflate block of fixed Huffman codes (RFC 1951, 3.2.6), each code with
// its length in bits: a literal zero, then the longest match (length code
// 285, 258 bytes) at distance 1, over and over.
const DEFLATE = Object.freeze({
  // Deflate, 32 KiB window, no dictionary: a header zlib takes.
  zlibHeader: Object.freeze([0x78, 0x01]),
  finalBlock: Object.freeze({ value: 1, bits: 1 }),
  fixedHuffman: Object.freeze({ value: 1, bits: 2 }),
  literalZero: Object.freeze({ code: 0x30, bits: 8 }),
  longestMatch: Object.freeze({ code: 0xc5, bits: 8, bytes: 258 }),
  distanceOne: Object.freeze({ code: 0, bits: 5 }),
  endOfBlock: Object.freeze({ code: 0, bits: 7 }),
  adlerModulo: 65521,
  adlerBytes: 4,
});
const QUICKLY_MS = 1000;
// Too wide, too tall, and no pixels at all.
const BAD_SIZES: readonly (readonly [number, number])[] = [
  [LARGEST_SIDE + 1, 1],
  [1, LARGEST_SIDE + 1],
  [0, 1],
  [1, 0],
];

interface BitWriter {
  // A header field, least significant bit first.
  readonly value: (value: number, bits: number) => void;
  // A Huffman code, most significant bit first.
  readonly code: (code: number, bits: number) => void;
  readonly bytes: () => Uint8Array;
}

// Deflate packs its bits from each byte's least significant end.
const bitWriter = (): BitWriter => {
  const bytes: number[] = [];
  let current = 0;
  let filled = 0;
  const bit = (value: number): void => {
    current |= value << filled;
    filled += 1;
    if (filled === BITS_PER_BYTE) {
      bytes.push(current);
      current = 0;
      filled = 0;
    }
  };
  return {
    value: (value, bits) => {
      for (let index = 0; index < bits; index++) {
        bit((value >> index) & 1);
      }
    },
    code: (code, bits) => {
      for (let index = bits - 1; index >= 0; index--) {
        bit((code >> index) & 1);
      }
    },
    bytes: () => Uint8Array.from(filled ? [...bytes, current] : bytes),
  };
};

// A zlib stream of zeros written by hand, `matches` long matches after the
// first: compressing that many zeros with zlibSync would take seconds.
const zerosBomb = (matches: number): Uint8Array => {
  const { finalBlock, fixedHuffman, literalZero, longestMatch, distanceOne } =
    DEFLATE;
  const writer = bitWriter();
  writer.value(finalBlock.value, finalBlock.bits);
  writer.value(fixedHuffman.value, fixedHuffman.bits);
  writer.code(literalZero.code, literalZero.bits);
  for (let match = 0; match < matches; match++) {
    writer.code(longestMatch.code, longestMatch.bits);
    writer.code(distanceOne.code, distanceOne.bits);
  }
  writer.code(DEFLATE.endOfBlock.code, DEFLATE.endOfBlock.bits);
  // Adler-32 of zeros: its low half stays 1, its high half counts them.
  const adler = new Uint8Array(DEFLATE.adlerBytes);
  new DataView(adler.buffer).setUint32(
    0,
    (((1 + matches * longestMatch.bytes) % DEFLATE.adlerModulo) << 16) | 1,
  );
  return concat([Uint8Array.from(DEFLATE.zlibHeader), writer.bytes(), adler]);
};

const ascii = (text: string): Uint8Array =>
  Uint8Array.from(text, (character) => character.charCodeAt(0));

// The CRC stays at zero: the decoder does not check it, and computing it would
// only test the encoder.
const chunk = (type: PngChunk, data: Uint8Array): Uint8Array => {
  const bytes = new Uint8Array(CHUNK.overhead + data.length);
  new DataView(bytes.buffer).setUint32(CHUNK.length, data.length);
  bytes.set(ascii(type), CHUNK.type);
  bytes.set(data, CHUNK.data);
  return bytes;
};

const header = (
  width: number,
  height: number,
  colorType: PngColorType,
): Uint8Array => {
  const data = new Uint8Array(IHDR.length);
  const view = new DataView(data.buffer);
  view.setUint32(IHDR.width, width);
  view.setUint32(IHDR.height, height);
  data[IHDR.bitDepth] = BIT_DEPTH;
  data[IHDR.colorType] = colorType;
  return data;
};

// One filter byte per row in front of the row's already filtered bytes.
const compressRows = (
  width: number,
  encoded: readonly number[],
  filters: readonly PngFilter[],
): Uint8Array => {
  const stride = width * BYTES_PER_PIXEL;
  const raw = filters.flatMap((filter, row) => [
    filter,
    ...encoded.slice(row * stride, (row + 1) * stride),
  ]);
  return zlibSync(Uint8Array.from(raw));
};

// A minimal PNG the way memegen serves them: 8-bit, no interlacing, the
// compressed rows spread over one IDAT chunk per part.
const assemble = (
  width: number,
  height: number,
  parts: readonly Uint8Array[],
  colorType = PngColorType.Rgb,
): Uint8Array =>
  concat([
    SIGNATURE,
    chunk(PngChunk.Header, header(width, height, colorType)),
    ...parts.map((part) => chunk(PngChunk.Data, part)),
    chunk(PngChunk.End, new Uint8Array(0)),
  ]);

const buildPng = (
  width: number,
  encoded: readonly number[],
  filters: readonly PngFilter[],
  colorType = PngColorType.Rgb,
): Uint8Array =>
  assemble(
    width,
    filters.length,
    [compressRows(width, encoded, filters)],
    colorType,
  );

const paeth = (left: number, above: number, upperLeft: number): number => {
  const estimate = left + above - upperLeft;
  const toLeft = Math.abs(estimate - left);
  const toAbove = Math.abs(estimate - above);
  const toUpperLeft = Math.abs(estimate - upperLeft);
  if (toLeft <= toAbove && toLeft <= toUpperLeft) {
    return left;
  }
  return toAbove <= toUpperLeft ? above : upperLeft;
};

const predict = (
  filter: PngFilter,
  left: number,
  above: number,
  upperLeft: number,
): number => {
  const predictions: Record<PngFilter, number> = {
    [PngFilter.None]: 0,
    [PngFilter.Sub]: left,
    [PngFilter.Up]: above,
    [PngFilter.Average]: (left + above) >> 1,
    [PngFilter.Paeth]: paeth(left, above, upperLeft),
  };
  return predictions[filter];
};

// The inverse of lib/png.ts: encodes each row with the filter it is given, so
// the decoder has to undo all five of them to get the original back.
const encodeRows = (
  pixels: readonly number[],
  width: number,
  filters: readonly PngFilter[],
): number[] => {
  const stride = width * BYTES_PER_PIXEL;
  const at = (index: number): number => pixels[index] ?? 0;
  return filters.flatMap((filter, row) =>
    Array.from({ length: stride }, (_, index) => {
      const here = row * stride + index;
      const left = index >= BYTES_PER_PIXEL ? at(here - BYTES_PER_PIXEL) : 0;
      const above = row ? at(here - stride) : 0;
      const upperLeft =
        row && index >= BYTES_PER_PIXEL
          ? at(here - stride - BYTES_PER_PIXEL)
          : 0;
      return (at(here) - predict(filter, left, above, upperLeft)) & 0xff;
    }),
  );
};

// Two pixels wide, one row per filter.
const ROUND_TRIP = Object.freeze({
  width: 2,
  pixels: Array.from({ length: 30 }, (_, index) => index + 1),
  filters: [
    PngFilter.None,
    PngFilter.Sub,
    PngFilter.Up,
    PngFilter.Average,
    PngFilter.Paeth,
  ],
});

// Taken from sips decoding the same PNG, which matches this decoder on every
// channel. Its rows use Sub, Up and Paeth, and Paeth picks the upper-left
// neighbour 476 times: a branch the monotonic round trip never reaches.
const DRAKE_40 = Object.freeze({
  width: 40,
  height: 62,
  byteSum: 775_881,
  samples: [
    { x: 0, y: 0, rgb: [187, 161, 38] },
    { x: 39, y: 0, rgb: [202, 177, 41] },
    { x: 30, y: 15, rgb: [222, 125, 45] },
    { x: 20, y: 31, rgb: [199, 173, 9] },
    { x: 10, y: 45, rgb: [213, 194, 9] },
    { x: 0, y: 61, rgb: [215, 193, 9] },
    { x: 39, y: 61, rgb: [160, 29, 15] },
  ],
});

describe('decodePng', () => {
  test('reconstructs pixels through every filter', () => {
    const { width, pixels, filters } = ROUND_TRIP;
    const decoded = decodePng(
      buildPng(width, encodeRows(pixels, width, filters), filters),
    );

    expect(decoded.width).toBe(width);
    expect(decoded.height).toBe(filters.length);
    expect([...decoded.pixels]).toEqual(pixels);
  });

  test('joins pixel data split across several IDAT chunks', () => {
    const { width, pixels, filters } = ROUND_TRIP;
    const stream = compressRows(
      width,
      encodeRows(pixels, width, filters),
      filters,
    );
    const middle = stream.length >> 1;
    const decoded = decodePng(
      assemble(width, filters.length, [
        stream.subarray(0, middle),
        stream.subarray(middle),
      ]),
    );

    expect([...decoded.pixels]).toEqual(pixels);
  });

  test('decodes a PNG exactly as memegen serves it', () => {
    const decoded = decodePng(Uint8Array.fromBase64(DRAKE_40_PNG));
    const pixelAt = (x: number, y: number): number[] => {
      const start = (y * decoded.width + x) * BYTES_PER_PIXEL;
      return [...decoded.pixels.subarray(start, start + BYTES_PER_PIXEL)];
    };

    expect(decoded.width).toBe(DRAKE_40.width);
    expect(decoded.height).toBe(DRAKE_40.height);
    expect(decoded.pixels.reduce((sum, value) => sum + value, 0)).toBe(
      DRAKE_40.byteSum,
    );
    for (const { x, y, rgb } of DRAKE_40.samples) {
      expect(pixelAt(x, y)).toEqual(rgb);
    }
  });

  test('rejects pixel data shorter than the header promises', () => {
    const png = buildPng(
      2,
      [1, 2, 3, 4, 5, 6, 7, 8, 9],
      [PngFilter.None, PngFilter.None],
    );
    expect(() => decodePng(png)).toThrow('Truncated PNG');
  });

  test('rejects formats memegen never serves', () => {
    const png = buildPng(1, [0, 0, 0], [PngFilter.None], PngColorType.Rgba);
    expect(() => decodePng(png)).toThrow('Unsupported PNG');
  });

  for (const [width, height] of BAD_SIZES) {
    test(`rejects a ${width}x${height} header before inflating anything`, () => {
      // Not zlib at all: inflating it would throw another error.
      const png = assemble(width, height, [ascii('not zlib')]);

      expect(() => decodePng(png)).toThrow(`${width}x${height}`);
    });
  }

  test('writes a zlib bomb that inflates to the zeros it stands for', () => {
    expect([...unzlibSync(zerosBomb(SMALL_BOMB_MATCHES))]).toEqual(
      Array.from(
        { length: 1 + SMALL_BOMB_MATCHES * DEFLATE.longestMatch.bytes },
        () => 0,
      ),
    );
  });

  test('stops inflating once the pixel data passes what the header declares', () => {
    const bomb = assemble(DRAKE_40.width, DRAKE_40.height, [
      zerosBomb(Math.ceil(BOMB_BYTES / DEFLATE.longestMatch.bytes)),
    ]);
    const started = performance.now();

    expect(() => decodePng(bomb)).toThrow('inflates past');
    expect(performance.now() - started).toBeLessThan(QUICKLY_MS);
  });

  test('rejects a response that is not a PNG at all', () => {
    expect(() => decodePng(new Uint8Array(64))).toThrow(
      'Response is not a PNG image.',
    );
  });
});

describe('isWholePng', () => {
  const drake = (): Uint8Array => Uint8Array.fromBase64(DRAKE_40_PNG);

  test('takes a PNG exactly as memegen serves it', () => {
    expect(isWholePng(drake())).toBe(true);
  });

  test('takes a PNG whose end chunk carries no CRC', () => {
    const { width, pixels, filters } = ROUND_TRIP;
    expect(
      isWholePng(buildPng(width, encodeRows(pixels, width, filters), filters)),
    ).toBe(true);
  });

  test('refuses a PNG cut short before its end chunk', () => {
    const png = drake();
    expect(isWholePng(png.subarray(0, png.length >> 1))).toBe(false);
  });

  test('refuses text where a PNG was asked for', () => {
    expect(isWholePng(ascii('<html>Not Found</html>'))).toBe(false);
  });

  test('refuses a PNG whose signature was mangled as UTF-8 text', () => {
    const png = drake();
    // What a text body does to 0x89: U+FFFD's UTF-8 in its place.
    const mangled = concat([Uint8Array.of(0xef, 0xbf, 0xbd), png.subarray(1)]);
    expect(isWholePng(mangled)).toBe(false);
  });

  test('refuses nothing at all', () => {
    expect(isWholePng(new Uint8Array(0))).toBe(false);
  });
});
