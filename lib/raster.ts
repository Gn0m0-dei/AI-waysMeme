import {
  type CellSize,
  type Cells,
  fitRaster,
  type MemeBox,
  type Room,
} from './fit.ts';
import { BYTES_PER_PIXEL, type DecodedImage } from './png.ts';

// Half blocks give two pixels of vertical resolution per cell: the upper half
// is painted as foreground, the lower half as background. A Raster draws them
// where the terminal cannot show an Image.

export enum CaptionPlacement {
  Baked = 'baked',
  Beside = 'beside',
  Above = 'above',
}

// memegen writes the captions into the picture.
export interface BakedPlan {
  readonly placement: CaptionPlacement.Baked;
  readonly box: MemeBox;
}

export interface BesidePlan {
  readonly placement: CaptionPlacement.Beside;
  readonly box: MemeBox;
  // Blank columns between the picture and the sidebar.
  readonly gutter: number;
  // One entry per box row, '' where no caption line falls.
  readonly sidebar: readonly string[];
  readonly textColumns: number;
}

export interface AbovePlan {
  readonly placement: CaptionPlacement.Above;
  readonly box: MemeBox;
  readonly header: readonly string[];
}

export type RasterPlan = BakedPlan | BesidePlan | AbovePlan;

type CodePointRange = readonly [first: number, last: number];

interface PlacedCaption {
  readonly top: number;
  readonly lines: readonly string[];
}

const range = (first: number, last = first): CodePointRange => [first, last];

const RASTER = Object.freeze({
  cell: Object.freeze({
    // U+2580 UPPER HALF BLOCK.
    codePoint: 0x2580,
    pixels: 2,
    words: 3,
    bytesPerWord: 4,
  }),
  word: Object.freeze({ codePoint: 0, foreground: 1, background: 2 }),
  channelShift: Object.freeze({ red: 16, green: 8, blue: 0 }),
  // Samples each target pixel at its centre, not its corner.
  pixelCentre: 0.5,
  // Little-endian whatever the platform's byte order, as RasterProps requires.
  littleEndian: true,
  // A caption wider than this is unreadable once memegen rasterises Impact into
  // 85 columns, so it leaves the image and becomes real terminal text instead.
  // The side effect is welcome: short captions make better memes.
  bakeMaxWidth: 15,
  gutter: 3,
  minCaptionWidth: 20,
  // Beside a picture narrower than its sidebar the meme is mostly text: the
  // captions go above it instead and the picture gets the full width.
  minPictureColumns: 20,
  columns: Object.freeze({ zero: 0, narrow: 1, wide: 2 }),
  // What the terminal draws without advancing: accents and the emoji joiner.
  // U+FE0F is left narrow: it turns the text symbol before it into a two-column
  // emoji. ZWJ sequences and flags still count each part: an accepted excess.
  zeroWidth: Object.freeze([range(0x0300, 0x036f), range(0x200d)]),
  // East Asian Wide and Fullwidth, and emoji drawn as emoji by default: the
  // blocks a caption plausibly holds, not the whole Unicode table.
  wide: Object.freeze([
    range(0x1100, 0x115f),
    range(0x231a, 0x231b),
    range(0x23e9, 0x23ec),
    range(0x23f0),
    range(0x23f3),
    range(0x25fd, 0x25fe),
    range(0x2614, 0x2615),
    range(0x2648, 0x2653),
    range(0x267f),
    range(0x2693),
    range(0x26a1),
    range(0x26aa, 0x26ab),
    range(0x26bd, 0x26be),
    range(0x26c4, 0x26c5),
    range(0x26ce),
    range(0x26d4),
    range(0x26ea),
    range(0x26f2, 0x26f3),
    range(0x26f5),
    range(0x26fa),
    range(0x26fd),
    range(0x2705),
    range(0x270a, 0x270b),
    range(0x2728),
    range(0x274c),
    range(0x274e),
    range(0x2753, 0x2755),
    range(0x2757),
    range(0x2795, 0x2797),
    range(0x27b0),
    range(0x27bf),
    range(0x2b1b, 0x2b1c),
    range(0x2b50),
    range(0x2b55),
    range(0x2e80, 0x303e),
    range(0x3041, 0x33ff),
    range(0x3400, 0x4dbf),
    range(0x4e00, 0x9fff),
    range(0xa000, 0xa4cf),
    range(0xa960, 0xa97f),
    range(0xac00, 0xd7a3),
    range(0xf900, 0xfaff),
    range(0xfe10, 0xfe19),
    range(0xfe30, 0xfe6f),
    range(0xff00, 0xff60),
    range(0xffe0, 0xffe6),
    range(0x1f004),
    range(0x1f0cf),
    range(0x1f18e),
    range(0x1f191, 0x1f19a),
    range(0x1f1e6, 0x1f1ff),
    range(0x1f200, 0x1f251),
    range(0x1f300, 0x1f64f),
    range(0x1f680, 0x1f6ff),
    range(0x1f7e0, 0x1f7eb),
    range(0x1f900, 0x1f9ff),
    range(0x1fa70, 0x1faff),
    range(0x20000, 0x3fffd),
  ]),
  whitespace: /\s+/,
});

const sourceIndex = (
  target: number,
  targets: number,
  sources: number,
): number => Math.floor(((target + RASTER.pixelCentre) * sources) / targets);

const colorAt = (
  { width, pixels }: DecodedImage,
  x: number,
  y: number,
): number => {
  const offset = (y * width + x) * BYTES_PER_PIXEL;
  return (
    ((pixels[offset] ?? 0) << RASTER.channelShift.red) |
    ((pixels[offset + 1] ?? 0) << RASTER.channelShift.green) |
    ((pixels[offset + 2] ?? 0) << RASTER.channelShift.blue)
  );
};

// memegen is asked for a width only, so the PNG never matches the grid: each
// cell takes its two pixels from the nearest source pixels.
export const toRasterCells = (
  image: DecodedImage,
  { columns, rows }: Cells,
): string => {
  const { cell, word } = RASTER;
  const pixelRows = rows * cell.pixels;
  const cellBytes = cell.words * cell.bytesPerWord;
  const view = new DataView(new ArrayBuffer(columns * rows * cellBytes));
  const sourceY = (pixelRow: number): number =>
    sourceIndex(pixelRow, pixelRows, image.height);
  const write = (index: number, slot: number, value: number): void =>
    view.setUint32(
      index * cellBytes + slot * cell.bytesPerWord,
      value,
      RASTER.littleEndian,
    );

  for (let row = 0; row < rows; row++) {
    const upper = sourceY(row * cell.pixels);
    const lower = sourceY(row * cell.pixels + 1);
    for (let column = 0; column < columns; column++) {
      const x = sourceIndex(column, columns, image.width);
      const index = row * columns + column;
      write(index, word.codePoint, cell.codePoint);
      write(index, word.foreground, colorAt(image, x, upper));
      write(index, word.background, colorAt(image, x, lower));
    }
  }
  return new Uint8Array(view.buffer).toBase64();
};

const inRanges = (
  codePoint: number,
  ranges: readonly CodePointRange[],
): boolean =>
  ranges.some(([first, last]) => codePoint >= first && codePoint <= last);

const characterWidth = (character: string): number => {
  const codePoint = character.codePointAt(0) ?? 0;
  if (inRanges(codePoint, RASTER.zeroWidth)) {
    return RASTER.columns.zero;
  }
  return inRanges(codePoint, RASTER.wide)
    ? RASTER.columns.wide
    : RASTER.columns.narrow;
};

// The columns a terminal gives the text, which `.length` is not: CJK and emoji
// take two, combining marks none, and a surrogate pair is one character.
export const displayWidth = (text: string): number =>
  [...text].reduce((total, character) => total + characterWidth(character), 0);

// Cuts between code points, never inside a surrogate pair, and a piece always
// takes its first character, so a width narrower than one still moves on.
const breakWord = (word: string, width: number): readonly string[] =>
  [...word].reduce<string[]>((pieces, character) => {
    const current = pieces.at(-1);
    if (
      current !== undefined &&
      displayWidth(current) + characterWidth(character) <= width
    ) {
      pieces[pieces.length - 1] = `${current}${character}`;
      return pieces;
    }
    pieces.push(character);
    return pieces;
  }, []);

const piecesOf = (word: string, width: number): readonly string[] =>
  displayWidth(word) > width ? breakWord(word, width) : [word];

export const wrapText = (text: string, width: number): readonly string[] =>
  text
    .trim()
    .split(RASTER.whitespace)
    .filter(Boolean)
    .flatMap((word) => piecesOf(word, width))
    .reduce<string[]>((lines, piece) => {
      const current = lines.at(-1);
      if (
        current !== undefined &&
        displayWidth(`${current} ${piece}`) <= width
      ) {
        lines[lines.length - 1] = `${current} ${piece}`;
        return lines;
      }
      lines.push(piece);
      return lines;
    }, []);

export const canBake = (
  captions: readonly string[],
  boxCanBake: boolean,
): boolean =>
  boxCanBake &&
  captions.every((caption) => displayWidth(caption) <= RASTER.bakeMaxWidth);

const visibleCaptions = (captions: readonly string[]): readonly string[] =>
  captions.map((caption) => caption.trim()).filter(Boolean);

const wrapCaption = (caption: string, width: number): readonly string[] =>
  wrapText(caption.toUpperCase(), width);

const lineCount = (wrapped: readonly (readonly string[])[]): number =>
  wrapped.reduce((total, lines) => total + lines.length, 0);

// One vertical band per caption, each centred on the slice of the image it
// belongs to. With two captions this lines up with Drake's two panels, so a
// blank caption keeps its band, empty, rather than hand it to the others. A
// caption taller than its band pushes the next one down rather than writing
// over it, and leaves room below for every line still to come.
const placeCaptions = (
  wrapped: readonly (readonly string[])[],
  rows: number,
): readonly PlacedCaption[] => {
  const band = rows / wrapped.length;
  let remaining = lineCount(wrapped);
  let bottom = 0;
  return wrapped.map((lines, index) => {
    const centred = Math.round(index * band + (band - lines.length) / 2);
    const top = Math.max(bottom, Math.min(rows - remaining, centred));
    remaining -= lines.length;
    bottom = top + lines.length;
    return { top, lines };
  });
};

const besideImage = (
  wrapped: readonly (readonly string[])[],
  rows: number,
): readonly string[] => {
  const placed = placeCaptions(wrapped, rows);
  return Array.from(
    { length: rows },
    (_, row) =>
      placed
        .map(({ top, lines }) => lines[row - top])
        .find((line) => line !== undefined) ?? '',
  );
};

export const planRaster = (
  aspect: number,
  captions: readonly string[],
  room: Room,
  cell?: CellSize,
  fallbackShape?: number,
): RasterPlan => {
  const fit = (fitted: Room): MemeBox =>
    fitRaster(aspect, fitted, cell, fallbackShape);
  const visible = visibleCaptions(captions);

  // With nothing to read outside the picture it may as well get every column.
  const probe = fit(room);
  if (!visible.length || canBake(visible, probe.canBakeCaptions)) {
    return { placement: CaptionPlacement.Baked, box: probe };
  }

  // Captions that stay outside the image need room of their own: beside it they
  // take columns, above it they take rows. Either way the picture shrinks, and
  // memegen is asked for that smaller width: a smaller PNG to download and
  // decode.
  const beside = fit({
    columns: room.columns - RASTER.minCaptionWidth - RASTER.gutter,
    rows: room.rows,
  });
  const textColumns = room.columns - beside.columns - RASTER.gutter;
  // A blank caption wraps to no line at all: it costs the fit check nothing.
  const wrapped = captions.map((caption) => wrapCaption(caption, textColumns));
  if (
    beside.columns >= RASTER.minPictureColumns &&
    lineCount(wrapped) <= beside.rows
  ) {
    return {
      placement: CaptionPlacement.Beside,
      box: beside,
      gutter: RASTER.gutter,
      sidebar: besideImage(wrapped, beside.rows),
      textColumns,
    };
  }

  // The header sits in the room above the picture, so it wraps to the room and
  // not to the picture; the picture gives up exactly the rows it takes.
  const header = visible.flatMap((caption) =>
    wrapCaption(caption, room.columns),
  );
  return {
    placement: CaptionPlacement.Above,
    box: fit({ columns: room.columns, rows: room.rows - header.length }),
    header,
  };
};
