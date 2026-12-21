import { describe, expect, test } from 'claude-code/testing';

import { type CellSize, type Cells, fitRaster, type Room } from '../lib/fit.ts';
import { BYTES_PER_PIXEL, type DecodedImage, decodePng } from '../lib/png.ts';
import {
  type AbovePlan,
  type BesidePlan,
  CaptionPlacement,
  canBake,
  displayWidth,
  planRaster,
  type RasterPlan,
  toRasterCells,
  wrapText,
} from '../lib/raster.ts';
import { MEME_TEMPLATES, MemeTemplate } from '../lib/templates.ts';
import { DRAKE_40_PNG } from './fixtures.ts';

const UPPER_HALF_BLOCK = 0x2580;
// U+2580 as RasterProps wants it: low byte first.
const UPPER_HALF_BLOCK_BYTES: readonly number[] = [0x80, 0x25, 0x00, 0x00];
const WORDS_PER_CELL = 3;
const BYTES_PER_WORD = 4;
const LITTLE_ENDIAN = true;
const CHANNEL_SHIFT = Object.freeze({ red: 16, green: 8 });
const COLOR_BITS = 24;
// Half a row: where a one-line caption's middle sits below its top.
const HALF_ROW = 0.5;
const STANDARD_BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

// Pixels sips reads from the 40x62 drake, as test/png.test.ts lists them.
const DRAKE_TOP_LEFT = 0xbba126;
const DRAKE_BOTTOM_RIGHT = 0xa01d0f;

const DRAKE = MEME_TEMPLATES[MemeTemplate.Drake].aspect;
const WIDE = 1.5;

const ROOMY: Room = { columns: 200, rows: 60 };
// Leaves the image beside the captions 20 columns of text.
const SNUG: Room = { columns: 50, rows: 60 };
// Leave the drake beside the captions exactly 20 columns, and one fewer.
const BESIDE_EDGE: Room = { columns: 43, rows: 60 };
const BELOW_BESIDE_EDGE: Room = { columns: 42, rows: 60 };
const NARROW: Room = { columns: 40, rows: 60 };
const NARROW_LOW: Room = { columns: 40, rows: 30 };
const SLIVER: Room = { columns: 20, rows: 60 };
// Gives the drake a 21x20 box with 20 columns of text beside it.
const TWENTY_ROWS: Room = { columns: 44, rows: 60 };
// A wide picture 20 columns by 8 rows beside 20 columns of text.
const CRAMPED: Room = { columns: 43, rows: 12 };

const CELL: CellSize = { width: 10, height: 20 };
const HALF_SHAPE = 0.5;

const SHORT_CAPTIONS: readonly string[] = ['png by hand', 'fifteen chars!!'];
const LONG_CAPTIONS: readonly string[] = [
  'writing my own png decoder',
  'using a library like a normal person',
];
// Four lines each at 20 columns: sixteen lines for an 8-row sidebar.
const CROWDED_CAPTIONS: readonly string[] = [
  'when the build passes on my machine but fails in the pipeline',
  'when the fix for the pipeline breaks every other test we have',
  'when every test passes but nobody can explain why it now works',
  'when the reviewer asks for one tiny change before it can merge',
];
const BLANK_CAPTIONS: readonly string[] = ['', '  \t'];
const GUTTER = 3;
const MIN_CAPTION_WIDTH = 20;
const MIN_PICTURE_COLUMNS = 20;
const RESERVED_ROWS = 4;

interface Cell {
  readonly codePoint: number;
  readonly foreground: number;
  readonly background: number;
}

const DRAKE_IMAGE: DecodedImage = decodePng(
  Uint8Array.fromBase64(DRAKE_40_PNG),
);

const colorAt = (
  { width, pixels }: DecodedImage,
  x: number,
  y: number,
): number => {
  const start = (y * width + x) * BYTES_PER_PIXEL;
  const [red = 0, green = 0, blue = 0] = pixels.subarray(
    start,
    start + BYTES_PER_PIXEL,
  );
  return (red << CHANNEL_SHIFT.red) | (green << CHANNEL_SHIFT.green) | blue;
};

const readWords = (cells: string): readonly number[] => {
  const bytes = Uint8Array.fromBase64(cells);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Array.from({ length: bytes.byteLength / BYTES_PER_WORD }, (_, index) =>
    view.getUint32(index * BYTES_PER_WORD, LITTLE_ENDIAN),
  );
};

const cellAt = (
  words: readonly number[],
  grid: Cells,
  column: number,
  row: number,
): Cell => {
  const start = (row * grid.columns + column) * WORDS_PER_CELL;
  const [codePoint = -1, foreground = -1, background = -1] = words.slice(
    start,
    start + WORDS_PER_CELL,
  );
  return { codePoint, foreground, background };
};

// The cell a grid should hold when its upper half shows the source pixel
// (x, upperY) and its lower half (x, lowerY).
const sampled = (x: number, upperY: number, lowerY: number): Cell => ({
  codePoint: UPPER_HALF_BLOCK,
  foreground: colorAt(DRAKE_IMAGE, x, upperY),
  background: colorAt(DRAKE_IMAGE, x, lowerY),
});

// A caption of exactly this many words, each too long to share a 20-column
// line with the next: one sidebar line per word.
const captionOfLines = (name: string, lines: number): string =>
  Array.from(
    { length: lines },
    (_, index) => `${name}-line-${String(index).padStart(2, '0')}`,
  ).join(' ');

const upperWords = (captions: readonly string[]): string =>
  captions.join(' ').toUpperCase();

const besidePlan = (plan: RasterPlan): BesidePlan => {
  if (plan.placement !== CaptionPlacement.Beside) {
    throw new Error(`Expected captions beside, got ${plan.placement}.`);
  }
  return plan;
};

const abovePlan = (plan: RasterPlan): AbovePlan => {
  if (plan.placement !== CaptionPlacement.Above) {
    throw new Error(`Expected captions above, got ${plan.placement}.`);
  }
  return plan;
};

describe('toRasterCells', () => {
  const SAME_SIZE: Cells = { columns: 40, rows: 31 };
  const HALF_SIZE: Cells = { columns: 20, rows: 10 };
  const DOUBLE_SIZE: Cells = { columns: 80, rows: 62 };

  test('packs one upper half block per two pixels, little-endian', () => {
    const cells = toRasterCells(DRAKE_IMAGE, SAME_SIZE);
    const words = readWords(cells);

    expect(STANDARD_BASE64.test(cells)).toBe(true);
    expect([
      ...Uint8Array.fromBase64(cells).subarray(0, BYTES_PER_WORD),
    ]).toEqual(UPPER_HALF_BLOCK_BYTES);
    expect(words.length).toBe(
      SAME_SIZE.columns * SAME_SIZE.rows * WORDS_PER_CELL,
    );
    expect(cellAt(words, SAME_SIZE, 0, 0)).toEqual(sampled(0, 0, 1));
    expect(cellAt(words, SAME_SIZE, 0, 0).foreground).toBe(DRAKE_TOP_LEFT);
    expect(cellAt(words, SAME_SIZE, 39, 30)).toEqual(sampled(39, 60, 61));
    expect(cellAt(words, SAME_SIZE, 39, 30).background).toBe(
      DRAKE_BOTTOM_RIGHT,
    );
  });

  test('fills every cell with a half block in plain RGB', () => {
    const words = readWords(toRasterCells(DRAKE_IMAGE, SAME_SIZE));

    words.forEach((word, index) => {
      if (index % WORDS_PER_CELL === 0) {
        expect(word).toBe(UPPER_HALF_BLOCK);
      } else {
        expect(word >>> COLOR_BITS).toBe(0);
      }
    });
  });

  test('samples each pixel of a smaller grid at its centre', () => {
    const words = readWords(toRasterCells(DRAKE_IMAGE, HALF_SIZE));

    expect(words.length).toBe(
      HALF_SIZE.columns * HALF_SIZE.rows * WORDS_PER_CELL,
    );
    expect(cellAt(words, HALF_SIZE, 0, 0)).toEqual(sampled(1, 1, 4));
    expect(cellAt(words, HALF_SIZE, 10, 5)).toEqual(sampled(21, 32, 35));
    expect(cellAt(words, HALF_SIZE, 19, 9)).toEqual(sampled(39, 57, 60));
  });

  test('repeats source pixels in a larger grid without leaving the image', () => {
    const words = readWords(toRasterCells(DRAKE_IMAGE, DOUBLE_SIZE));

    expect(words.length).toBe(
      DOUBLE_SIZE.columns * DOUBLE_SIZE.rows * WORDS_PER_CELL,
    );
    expect(cellAt(words, DOUBLE_SIZE, 0, 0)).toEqual(sampled(0, 0, 0));
    expect(cellAt(words, DOUBLE_SIZE, 1, 0)).toEqual(sampled(0, 0, 0));
    expect(cellAt(words, DOUBLE_SIZE, 41, 20)).toEqual(sampled(20, 20, 20));
    expect(cellAt(words, DOUBLE_SIZE, 79, 61)).toEqual(sampled(39, 61, 61));
    expect(cellAt(words, DOUBLE_SIZE, 79, 61).background).toBe(
      DRAKE_BOTTOM_RIGHT,
    );
  });
});

describe('displayWidth', () => {
  test('counts a latin letter as one column', () => {
    expect(displayWidth('abc')).toBe(3);
  });

  test('counts CJK, fullwidth forms and emoji as two columns', () => {
    expect(displayWidth('漢字')).toBe(4);
    expect(displayWidth('ＡＢ')).toBe(4);
    expect(displayWidth('✅')).toBe(2);
    expect(displayWidth('🚀')).toBe(2);
  });

  test('counts combining marks and joiners as no column', () => {
    expect(displayWidth('e\u0301')).toBe(1);
    expect(displayWidth('a\u200db')).toBe(2);
  });

  test('widens a text symbol drawn as emoji to two columns', () => {
    expect(displayWidth('\u2764\ufe0f')).toBe(2);
    expect(displayWidth('\u26a0\ufe0f')).toBe(2);
  });
});

describe('wrapText', () => {
  test('fills each line with as many words as fit', () => {
    expect(wrapText('one two three four', 9)).toEqual([
      'one two',
      'three',
      'four',
    ]);
    expect(wrapText('ab cd', 5)).toEqual(['ab cd']);
  });

  test('breaks a word wider than the line at the width', () => {
    expect(wrapText('a supercalifragilistic word', 5)).toEqual([
      'a',
      'super',
      'calif',
      'ragil',
      'istic',
      'word',
    ]);
  });

  test('reads no line from blank text', () => {
    expect(wrapText('', 10)).toEqual([]);
    expect(wrapText(' \t\n ', 10)).toEqual([]);
  });

  test('breaks on any run of spaces, tabs and newlines', () => {
    expect(wrapText('  one  two\tthree\nfour ', 9)).toEqual([
      'one two',
      'three',
      'four',
    ]);
  });

  test('wraps CJK by its two-column width', () => {
    const lines = wrapText('漢'.repeat(24), 27);

    expect(lines).toEqual(['漢'.repeat(13), '漢'.repeat(11)]);
    for (const line of lines) {
      expect(displayWidth(line)).toBeLessThanOrEqual(27);
    }
  });

  test('wraps latin and CJK together by display width', () => {
    expect(wrapText('build 失敗 again', 8)).toEqual(['build', '失敗', 'again']);
    expect(wrapText('build 失敗 again', 10)).toEqual(['build 失敗', 'again']);
  });

  test('counts an emoji as two columns and never splits one', () => {
    expect(wrapText('ok ✅', 4)).toEqual(['ok', '✅']);
    expect(wrapText('ok ✅', 5)).toEqual(['ok ✅']);
    expect(wrapText('🚀🚀🚀', 4)).toEqual(['🚀🚀', '🚀']);
  });

  test('keeps a combining mark on its letter at no width', () => {
    expect(wrapText('cafe\u0301 ok', 7)).toEqual(['cafe\u0301 ok']);
    expect(wrapText('e\u0301e\u0301e\u0301', 2)).toEqual([
      'e\u0301e\u0301',
      'e\u0301',
    ]);
  });
});

describe('canBake', () => {
  test('bakes captions of up to 15 characters into a box that can', () => {
    expect(canBake(['x'.repeat(15), 'short'], true)).toBe(true);
  });

  test('keeps a 16-character caption out of the image', () => {
    expect(canBake(['x'.repeat(16), 'short'], true)).toBe(false);
  });

  test('keeps every caption out of a box too narrow to read them', () => {
    expect(canBake(['short'], false)).toBe(false);
  });

  test('measures a caption in display columns', () => {
    expect(canBake(['漢'.repeat(7)], true)).toBe(true);
    expect(canBake(['漢'.repeat(8)], true)).toBe(false);
  });
});

describe('planRaster', () => {
  test('bakes short captions into a wide template', () => {
    expect(planRaster(WIDE, SHORT_CAPTIONS, ROOMY)).toEqual({
      placement: CaptionPlacement.Baked,
      box: {
        columns: 110,
        rows: 44,
        requestWidth: 110,
        canBakeCaptions: true,
      },
    });
  });

  test('bakes captions that are all blank into any box', () => {
    expect(planRaster(DRAKE, BLANK_CAPTIONS, ROOMY)).toEqual({
      placement: CaptionPlacement.Baked,
      box: fitRaster(DRAKE, ROOMY),
    });
    expect(fitRaster(DRAKE, ROOMY).canBakeCaptions).toBe(false);
  });

  test('sizes every box with the cell it is given', () => {
    expect(planRaster(WIDE, SHORT_CAPTIONS, ROOMY, CELL).box).toEqual(
      fitRaster(WIDE, ROOMY, CELL),
    );
    expect(
      planRaster(DRAKE, LONG_CAPTIONS, ROOMY, undefined, HALF_SHAPE).box,
    ).toEqual(
      fitRaster(
        DRAKE,
        { columns: ROOMY.columns - MIN_CAPTION_WIDTH - GUTTER, rows: 60 },
        undefined,
        HALF_SHAPE,
      ),
    );
  });

  test('puts long captions beside the image, each centred on its half', () => {
    const plan = besidePlan(planRaster(DRAKE, LONG_CAPTIONS, ROOMY));
    const band = plan.box.rows / LONG_CAPTIONS.length;

    expect(plan.box).toEqual({
      columns: 60,
      rows: 56,
      requestWidth: 60,
      canBakeCaptions: false,
    });
    expect(plan.gutter).toBe(GUTTER);
    expect(plan.box.columns + plan.gutter + plan.textColumns).toBe(
      ROOMY.columns,
    );
    expect(plan.box.columns + GUTTER + MIN_CAPTION_WIDTH).toBeLessThanOrEqual(
      ROOMY.columns,
    );
    expect(plan.sidebar.length).toBe(plan.box.rows);
    LONG_CAPTIONS.forEach((caption, index) => {
      const top = plan.sidebar.indexOf(caption.toUpperCase());
      const centre = (index + HALF_ROW) * band;

      expect(top).toBeGreaterThanOrEqual(index * band);
      expect(top).toBeLessThan((index + 1) * band);
      expect(Math.abs(top + HALF_ROW - centre)).toBeLessThanOrEqual(1);
    });
    expect(plan.sidebar[14]).toBe('WRITING MY OWN PNG DECODER');
    expect(plan.sidebar[42]).toBe('USING A LIBRARY LIKE A NORMAL PERSON');
    expect(plan.sidebar.filter(Boolean).length).toBe(2);
  });

  test('wraps each caption beside the image to the text columns', () => {
    const plan = besidePlan(planRaster(DRAKE, LONG_CAPTIONS, SNUG));

    expect(plan.box.columns).toBe(27);
    expect(plan.textColumns).toBe(MIN_CAPTION_WIDTH);
    expect(plan.sidebar.length).toBe(plan.box.rows);
    expect(plan.sidebar[5]).toBe('WRITING MY OWN PNG');
    expect(plan.sidebar[6]).toBe('DECODER');
    expect(plan.sidebar[18]).toBe('USING A LIBRARY LIKE');
    expect(plan.sidebar[19]).toBe('A NORMAL PERSON');
    for (const line of plan.sidebar) {
      expect(line.length).toBeLessThanOrEqual(plan.textColumns);
      expect(line).toBe(line.toUpperCase());
    }
  });

  // Drake's lower panel stays the lower panel even when the upper one has
  // nothing to say.
  test('keeps the band of a blank caption empty beside the image', () => {
    const plan = besidePlan(
      planRaster(DRAKE, ['  ', LONG_CAPTIONS[1] ?? ''], ROOMY),
    );

    expect(plan.sidebar.filter(Boolean)).toEqual([
      'USING A LIBRARY LIKE A NORMAL PERSON',
    ]);
    expect(plan.sidebar[42]).toBe('USING A LIBRARY LIKE A NORMAL PERSON');
  });

  test('gives a blank caption no line of the sidebar', () => {
    const captions = [' \t', captionOfLines('bottom', 20)];
    const plan = besidePlan(planRaster(DRAKE, captions, TWENTY_ROWS));

    expect(plan.sidebar).toEqual(upperWords(captions).trim().split(' '));
  });

  test('fills the sidebar to the last row without losing a line', () => {
    const captions = [captionOfLines('top', 12), captionOfLines('bottom', 8)];
    const plan = besidePlan(planRaster(DRAKE, captions, TWENTY_ROWS));

    expect(plan.box.rows).toBe(20);
    expect(plan.textColumns).toBe(MIN_CAPTION_WIDTH);
    expect(plan.sidebar).toEqual(upperWords(captions).split(' '));
  });

  test('pushes a caption down instead of over the one above it', () => {
    const captions = [captionOfLines('top', 14), captionOfLines('bottom', 4)];
    const plan = besidePlan(planRaster(DRAKE, captions, TWENTY_ROWS));

    expect(plan.sidebar).toEqual([...upperWords(captions).split(' '), '', '']);
  });

  test('lifts a caption to leave room for a long one below it', () => {
    const captions = [captionOfLines('top', 1), captionOfLines('bottom', 18)];
    const plan = besidePlan(planRaster(DRAKE, captions, TWENTY_ROWS));

    expect(plan.sidebar).toEqual(['', ...upperWords(captions).split(' ')]);
  });

  test('moves captions above when the sidebar has more lines than rows', () => {
    const captions = [captionOfLines('top', 12), captionOfLines('bottom', 9)];
    const plan = abovePlan(planRaster(DRAKE, captions, TWENTY_ROWS));

    expect(plan.header.join(' ')).toBe(upperWords(captions));
  });

  test('moves crowded captions above rather than overwrite them', () => {
    const beside = fitRaster(WIDE, {
      columns: CRAMPED.columns - MIN_CAPTION_WIDTH - GUTTER,
      rows: CRAMPED.rows,
    });
    const plan = abovePlan(planRaster(WIDE, CROWDED_CAPTIONS, CRAMPED));

    expect(beside.columns).toBe(MIN_PICTURE_COLUMNS);
    expect(beside.rows).toBe(8);
    expect(plan.header.length).toBe(8);
    expect(plan.header.join(' ')).toBe(upperWords(CROWDED_CAPTIONS));
    for (const line of plan.header) {
      expect(displayWidth(line)).toBeLessThanOrEqual(CRAMPED.columns);
    }
  });

  test('keeps captions beside a picture of at least 20 columns', () => {
    const plan = besidePlan(planRaster(DRAKE, LONG_CAPTIONS, BESIDE_EDGE));

    expect(plan.box.columns).toBe(MIN_PICTURE_COLUMNS);
    expect(plan.textColumns).toBe(MIN_CAPTION_WIDTH);
  });

  test('moves captions above a picture that would be 19 columns', () => {
    const beside = fitRaster(DRAKE, {
      columns: BELOW_BESIDE_EDGE.columns - MIN_CAPTION_WIDTH - GUTTER,
      rows: BELOW_BESIDE_EDGE.rows,
    });
    const plan = abovePlan(planRaster(DRAKE, LONG_CAPTIONS, BELOW_BESIDE_EDGE));

    expect(beside.columns).toBe(MIN_PICTURE_COLUMNS - 1);
    expect(plan.box.columns).toBeGreaterThan(MIN_PICTURE_COLUMNS);
  });

  test('puts long captions above the full-width image in a narrow room', () => {
    const plan = abovePlan(planRaster(DRAKE, LONG_CAPTIONS, NARROW));

    expect(plan.header).toEqual([
      'WRITING MY OWN PNG DECODER',
      'USING A LIBRARY LIKE A NORMAL PERSON',
    ]);
    expect(plan.box).toEqual({
      columns: 40,
      rows: 38,
      requestWidth: 40,
      canBakeCaptions: false,
    });
    expect(plan.box.rows).toBeLessThanOrEqual(
      NARROW.rows - plan.header.length - RESERVED_ROWS,
    );
  });

  test('wraps the captions above the image to the room', () => {
    const plan = abovePlan(planRaster(DRAKE, LONG_CAPTIONS, SLIVER));

    expect(plan.header).toEqual([
      'WRITING MY OWN PNG',
      'DECODER',
      'USING A LIBRARY LIKE',
      'A NORMAL PERSON',
    ]);
    for (const line of plan.header) {
      expect(line.length).toBeLessThanOrEqual(SLIVER.columns);
    }
    expect(plan.box.columns).toBeLessThanOrEqual(SLIVER.columns);
    expect(plan.box.rows).toBeLessThanOrEqual(
      SLIVER.rows - plan.header.length - RESERVED_ROWS,
    );
  });

  test('shrinks the image by exactly the rows the captions above take', () => {
    const plan = abovePlan(planRaster(DRAKE, LONG_CAPTIONS, NARROW_LOW));

    expect(plan.header.length).toBe(2);
    expect(plan.box).toEqual({
      columns: 26,
      rows: 24,
      requestWidth: 40,
      canBakeCaptions: false,
    });
    expect(plan.box.rows).toBe(
      NARROW_LOW.rows - plan.header.length - RESERVED_ROWS,
    );
  });

  test('leaves blank captions out of the header', () => {
    const plan = abovePlan(
      planRaster(DRAKE, [LONG_CAPTIONS[0] ?? '', ' \n'], NARROW),
    );

    expect(plan.header).toEqual(['WRITING MY OWN PNG DECODER']);
  });

  test('sizes the image above the captions with the cell it is given', () => {
    const plan = abovePlan(planRaster(DRAKE, LONG_CAPTIONS, NARROW, CELL));

    expect(plan.box).toEqual(
      fitRaster(
        DRAKE,
        { columns: NARROW.columns, rows: NARROW.rows - plan.header.length },
        CELL,
      ),
    );
  });
});
