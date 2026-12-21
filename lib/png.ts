import { Unzlib } from '../vendor/fflate/index.js';

// A small decoder instead of an image library: memegen only ever serves 8-bit
// non-interlaced RGB. Verified pixel-for-pixel against sips on the 40x62 drake
// in test/fixtures.ts: zero difference per channel.
//
// The hook runtime this runs in has no node zlib and no DecompressionStream,
// and WebAssembly would have to be compiled through $.wasm.compile: a pure-JS
// inflate is simpler, so fflate's is the one thing borrowed.

export interface DecodedImage {
  readonly width: number;
  readonly height: number;
  // Row-major RGB triplets, three bytes per pixel, no padding.
  readonly pixels: Uint8Array;
}

export enum PngFilter {
  None = 0,
  Sub = 1,
  Up = 2,
  Average = 3,
  Paeth = 4,
}

export enum PngChunk {
  Header = 'IHDR',
  Data = 'IDAT',
  End = 'IEND',
}

export enum PngColorType {
  Rgb = 2,
  Rgba = 6,
}

export const BYTES_PER_PIXEL = 3;

// A filtered byte and its left, above and above-left neighbours, as the PNG
// spec names them, to the byte as it was.
type Unfilter = (
  value: number,
  left: number,
  above: number,
  upperLeft: number,
) => number;

const PNG = Object.freeze({
  signature: Object.freeze([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  // Offsets inside the file: the IHDR chunk's fields, and the first chunk.
  header: Object.freeze({
    width: 16,
    height: 20,
    bitDepth: 24,
    colorType: 25,
    interlace: 28,
    firstChunk: 8,
  }),
  supported: Object.freeze({
    bitDepth: 8,
    colorType: PngColorType.Rgb,
    interlace: 0,
  }),
  // Offsets inside a chunk; overhead is its length, type and CRC fields.
  chunk: Object.freeze({ length: 0, type: 4, data: 8, overhead: 12 }),
  emptyChunkLength: 0,
  // The largest picture memegen is asked for is 800 wide and about 1410 tall,
  // and an Image's rgba caps each side at 2048: nothing larger is drawn, so
  // nothing larger is inflated.
  sides: Object.freeze({ min: 1, max: 2048 }),
  // A push may inflate to about 1032 times its size, deflate's ratio limit:
  // 4 KiB keeps fflate's own window near 4 MiB before the count stops a
  // stream that runs past its header.
  inflateChunkBytes: 4 * 1024,
  // Each row starts with its filter type.
  filterBytes: 1,
});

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

// A Uint8Array keeps each sum modulo 256, as the PNG spec asks.
const UNFILTERS: Readonly<Record<PngFilter, Unfilter>> = Object.freeze({
  [PngFilter.None]: (value: number): number => value,
  [PngFilter.Sub]: (value: number, left: number): number => value + left,
  [PngFilter.Up]: (value: number, _: number, above: number): number =>
    value + above,
  [PngFilter.Average]: (value: number, left: number, above: number): number =>
    value + ((left + above) >> 1),
  [PngFilter.Paeth]: (
    value: number,
    left: number,
    above: number,
    upperLeft: number,
  ): number => value + paeth(left, above, upperLeft),
});

export const concat = (parts: readonly Uint8Array[]): Uint8Array => {
  const joined = new Uint8Array(
    parts.reduce((total, part) => total + part.length, 0),
  );
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }
  return joined;
};

const chunkTypeAt = (source: Uint8Array, offset: number): string =>
  String.fromCharCode(
    ...source.subarray(offset + PNG.chunk.type, offset + PNG.chunk.data),
  );

const hasSignature = (source: Uint8Array): boolean =>
  PNG.signature.every((byte, index) => source[index] === byte);

const isPngFilter = (value: number | undefined): value is PngFilter =>
  value !== undefined && value in UNFILTERS;

const unfilterOf = (filter: number | undefined, row: number): Unfilter => {
  if (!isPngFilter(filter)) {
    throw new Error(`Unknown PNG filter type ${filter} on row ${row}.`);
  }
  return UNFILTERS[filter];
};

const dataChunks = (
  source: Uint8Array,
  view: DataView,
): readonly Uint8Array[] => {
  const chunks: Uint8Array[] = [];
  let offset = PNG.header.firstChunk;
  while (offset + PNG.chunk.data <= source.length) {
    const length = view.getUint32(offset + PNG.chunk.length);
    const type = chunkTypeAt(source, offset);
    if (type === PngChunk.End) {
      break;
    }
    if (type === PngChunk.Data) {
      const data = offset + PNG.chunk.data;
      chunks.push(source.subarray(data, data + length));
    }
    offset += PNG.chunk.overhead + length;
  }
  return chunks;
};

// The IDAT chunks cut into pushes of inflateChunkBytes, without a copy.
const pushesOf = (chunks: readonly Uint8Array[]): readonly Uint8Array[] =>
  chunks.flatMap((chunk) =>
    Array.from(
      { length: Math.ceil(chunk.length / PNG.inflateChunkBytes) },
      (_, index) =>
        chunk.subarray(
          index * PNG.inflateChunkBytes,
          (index + 1) * PNG.inflateChunkBytes,
        ),
    ),
  );

// Inflates into exactly the bytes the header declares and stops the moment
// the stream runs past them: a small file cannot make the decoder hold more.
const inflatePixelData = (
  chunks: readonly Uint8Array[],
  expected: number,
): Uint8Array => {
  const raw = new Uint8Array(expected);
  let written = 0;
  const stream = new Unzlib((data) => {
    if (written + data.length > expected) {
      throw new Error(
        `PNG pixel data inflates past the ${expected} bytes its header declares.`,
      );
    }
    raw.set(data, written);
    written += data.length;
  });
  const pushes = pushesOf(chunks);
  const last = pushes.length - 1;
  // With no IDAT at all, the end of an empty stream: fflate refuses it.
  if (!pushes.length) {
    stream.push(new Uint8Array(0), true);
  }
  for (const [index, push] of pushes.entries()) {
    stream.push(push, index === last);
  }
  // Without it a short stream decodes silently, its missing bytes as black.
  if (written < expected) {
    throw new Error(
      `Truncated PNG: expected ${expected} bytes of pixel data, got ${written}.`,
    );
  }
  return raw;
};

const unfilter = (
  raw: Uint8Array,
  width: number,
  height: number,
): Uint8Array => {
  const stride = width * BYTES_PER_PIXEL;
  const rowBytes = stride + PNG.filterBytes;
  const pixels = new Uint8Array(height * stride);
  for (let row = 0; row < height; row++) {
    const undo = unfilterOf(raw[row * rowBytes], row);
    const source = row * rowBytes + PNG.filterBytes;
    const target = row * stride;
    const previous = target - stride;
    for (let index = 0; index < stride; index++) {
      const left =
        index >= BYTES_PER_PIXEL
          ? (pixels[target + index - BYTES_PER_PIXEL] ?? 0)
          : 0;
      const above = row ? (pixels[previous + index] ?? 0) : 0;
      const upperLeft =
        row && index >= BYTES_PER_PIXEL
          ? (pixels[previous + index - BYTES_PER_PIXEL] ?? 0)
          : 0;
      pixels[target + index] = undo(
        raw[source + index] ?? 0,
        left,
        above,
        upperLeft,
      );
    }
  }
  return pixels;
};

// The CRC is left unread, as the decoder leaves every other one.
const endsWithEndChunk = (source: Uint8Array): boolean => {
  const offset = source.length - PNG.chunk.overhead;
  return (
    offset >= PNG.signature.length &&
    new DataView(source.buffer, source.byteOffset, source.byteLength).getUint32(
      offset + PNG.chunk.length,
    ) === PNG.emptyChunkLength &&
    chunkTypeAt(source, offset) === PngChunk.End
  );
};

// Cheap enough for bytes that are never decoded: a body cut short, or one a
// hook turned into text on the way, fails it, so it never reaches an Image.
export const isWholePng = (source: Uint8Array): boolean =>
  hasSignature(source) && endsWithEndChunk(source);

const isDrawnSide = (side: number): boolean =>
  side >= PNG.sides.min && side <= PNG.sides.max;

export const decodePng = (source: Uint8Array): DecodedImage => {
  const view = new DataView(
    source.buffer,
    source.byteOffset,
    source.byteLength,
  );
  if (!hasSignature(source)) {
    throw new Error('Response is not a PNG image.');
  }

  const bitDepth = source[PNG.header.bitDepth];
  const colorType = source[PNG.header.colorType];
  const interlace = source[PNG.header.interlace];
  if (
    bitDepth !== PNG.supported.bitDepth ||
    colorType !== PNG.supported.colorType ||
    interlace !== PNG.supported.interlace
  ) {
    throw new Error(
      `Unsupported PNG: depth=${bitDepth} colorType=${colorType} interlace=${interlace}.`,
    );
  }

  const width = view.getUint32(PNG.header.width);
  const height = view.getUint32(PNG.header.height);
  if (!isDrawnSide(width) || !isDrawnSide(height)) {
    throw new Error(
      `Unsupported PNG size ${width}x${height}: each side must be ${PNG.sides.min} to ${PNG.sides.max}.`,
    );
  }
  const expected = height * (width * BYTES_PER_PIXEL + PNG.filterBytes);
  return {
    width,
    height,
    pixels: unfilter(
      inflatePixelData(dataChunks(source, view), expected),
      width,
      height,
    ),
  };
};
