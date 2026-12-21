import { describe, expect, test } from 'claude-code/testing';

import {
  type CellSize,
  fitImage,
  fitRaster,
  type MemeBox,
  type Room,
  readCellShape,
} from '../lib/fit.ts';
import { MEME_TEMPLATES, MemeTemplate } from '../lib/templates.ts';

type Fit = typeof fitImage;

interface FitCase {
  readonly name: string;
  readonly fit: Fit;
  readonly maxColumns: number;
  readonly maxRows: number;
}

const DRAKE = MEME_TEMPLATES[MemeTemplate.Drake].aspect;
const WIDE = 1.5;
const TALL = 0.05;
const VERY_WIDE = 20;

const ROOMY: Room = { columns: 200, rows: 60 };
const NARROW: Room = { columns: 30, rows: 60 };
const SHORT: Room = { columns: 200, rows: 10 };
const LOW: Room = { columns: 200, rows: 20 };
const TINY: Room = { columns: 10, rows: 5 };
const NONE: Room = { columns: 0, rows: 0 };
const GIANT: Room = { columns: 1000, rows: 1000 };
const BAKE_EDGE: Room = { columns: 85, rows: 60 };
const BELOW_BAKE_EDGE: Room = { columns: 84, rows: 60 };

// A cell half as wide as it is tall, and one big enough to push the request
// past its cap.
const CELL: CellSize = { width: 10, height: 20 };
const HUGE_CELL: CellSize = { width: 30, height: 60 };
const FRACTIONAL_CELL: CellSize = { width: 7.5, height: 16.3 };
// cellPixels is external input: none of these says what a cell looks like.
const UNKNOWN_CELLS: readonly CellSize[] = [
  { width: 0, height: 0 },
  { width: 0, height: 20 },
  { width: 10, height: 0 },
  { width: -10, height: 20 },
  { width: Number.NaN, height: 20 },
  { width: 10, height: Number.POSITIVE_INFINITY },
];

// The shape of CELL, given as AIWAYSMEME_CELL would give it.
const HALF_SHAPE = 0.5;
const OTHER_SHAPE = 0.9;
const UNUSABLE_SHAPES: readonly number[] = [0, -1, Number.NaN];

const HALF_CELL = 0.5;

const FITS: readonly FitCase[] = [
  { name: 'Image', fit: fitImage, maxColumns: 60, maxRows: 30 },
  { name: 'Raster', fit: fitRaster, maxColumns: 110, maxRows: 256 },
];

// The columns the picture needs at the box's height, with this cell's shape.
const neededColumns = (box: MemeBox, aspect: number, cell: CellSize): number =>
  (box.rows * aspect * cell.height) / cell.width;

// Rounding moves a box by half a cell: half a column, or half a row, which the
// picture's aspect turns into this many columns.
const roundingSlack = (aspect: number, cell: CellSize): number =>
  Math.max(HALF_CELL, (HALF_CELL * aspect * cell.height) / cell.width);

const expectAspectKept = (
  box: MemeBox,
  aspect: number,
  cell: CellSize,
): void => {
  expect(
    Math.abs(box.columns - neededColumns(box, aspect, cell)),
  ).toBeLessThanOrEqual(roundingSlack(aspect, cell));
};

describe('readCellShape', () => {
  test('reads a positive number', () => {
    expect(readCellShape('0.5')).toBe(0.5);
  });

  test('ignores anything that is not a finite positive number', () => {
    for (const value of ['0', '-1', 'abc', '', 'Infinity', undefined]) {
      expect(readCellShape(value)).toBeUndefined();
    }
  });
});

describe('fitImage', () => {
  test('keeps the picture aspect on screen within the Image maximum', () => {
    const box = fitImage(DRAKE, ROOMY, CELL);

    expect(box.columns).toBeLessThanOrEqual(60);
    expect(box.rows).toBeLessThanOrEqual(30);
    expectAspectKept(box, DRAKE, CELL);
    expect(box.requestWidth).toBe(Math.min(800, box.columns * CELL.width));
    expect(box).toEqual({
      columns: 38,
      rows: 30,
      requestWidth: 380,
      canBakeCaptions: true,
    });
  });

  test('assumes a 0.6 cell and asks for 800 pixels without a cell size', () => {
    expect(fitImage(DRAKE, ROOMY)).toEqual({
      columns: 32,
      rows: 30,
      requestWidth: 800,
      canBakeCaptions: true,
    });
  });

  test('shapes the box by the fallback but still asks for 800 pixels', () => {
    expect(fitImage(DRAKE, ROOMY, undefined, HALF_SHAPE)).toEqual({
      columns: 38,
      rows: 30,
      requestWidth: 800,
      canBakeCaptions: true,
    });
  });

  test('stays inside a narrow room', () => {
    const box = fitImage(DRAKE, NARROW);

    expect(box.columns).toBeLessThanOrEqual(NARROW.columns);
    expect(box).toEqual({
      columns: 30,
      rows: 28,
      requestWidth: 800,
      canBakeCaptions: true,
    });
  });

  test('leaves four rows of a short room free', () => {
    const box = fitImage(DRAKE, SHORT);

    expect(box.rows).toBeLessThanOrEqual(6);
    expect(box).toEqual({
      columns: 6,
      rows: 6,
      requestWidth: 800,
      canBakeCaptions: true,
    });
  });

  test('caps the request at 800 pixels', () => {
    const box = fitImage(DRAKE, ROOMY, HUGE_CELL);

    expect(box.columns * HUGE_CELL.width).toBeGreaterThan(800);
    expect(box.requestWidth).toBe(800);
  });

  test('never asks memegen for less than 40 pixels', () => {
    expect(fitImage(DRAKE, TINY, CELL)).toEqual({
      columns: 1,
      rows: 1,
      requestWidth: 40,
      canBakeCaptions: true,
    });
  });
});

describe('fitRaster', () => {
  test('fills the Raster maximum width with a wide template', () => {
    const box = fitRaster(WIDE, ROOMY);

    expect(box.columns).toBeLessThanOrEqual(110);
    expect(box.rows).toBeLessThanOrEqual(ROOMY.rows - 4);
    expect(box.canBakeCaptions).toBe(box.columns >= 85);
    expect(box.requestWidth).toBe(Math.max(box.columns, 40));
    expect(box).toEqual({
      columns: 110,
      rows: 44,
      requestWidth: 110,
      canBakeCaptions: true,
    });
  });

  test('keeps captions out of a Raster narrower than 85 columns', () => {
    expect(fitRaster(DRAKE, ROOMY)).toEqual({
      columns: 60,
      rows: 56,
      requestWidth: 60,
      canBakeCaptions: false,
    });
  });

  test('bakes captions in from exactly 85 columns', () => {
    expect(fitRaster(WIDE, BAKE_EDGE)).toEqual({
      columns: 85,
      rows: 34,
      requestWidth: 85,
      canBakeCaptions: true,
    });
    expect(fitRaster(WIDE, BELOW_BAKE_EDGE)).toEqual({
      columns: 84,
      rows: 34,
      requestWidth: 84,
      canBakeCaptions: false,
    });
  });

  test('derives the columns from the rows a low room leaves', () => {
    const box = fitRaster(DRAKE, LOW);

    expect(box.rows).toBe(16);
    expect(box.columns).toBe(Math.round((16 * DRAKE) / 0.6));
    expect(box.requestWidth).toBe(40);
  });

  test('stops at the 256 rows a Raster can have', () => {
    expect(fitRaster(TALL, GIANT)).toEqual({
      columns: 21,
      rows: 256,
      requestWidth: 40,
      canBakeCaptions: false,
    });
  });

  test('keeps the on-screen aspect with a known cell size', () => {
    const box = fitRaster(DRAKE, ROOMY, CELL);

    expectAspectKept(box, DRAKE, CELL);
    expect(box.requestWidth).toBe(box.columns);
  });

  test('shapes the box by the fallback when the cell is unknown', () => {
    const box = fitRaster(DRAKE, ROOMY, undefined, HALF_SHAPE);

    expect(box).toEqual(fitRaster(DRAKE, ROOMY, CELL));
    expect(box).toEqual({
      columns: 72,
      rows: 56,
      requestWidth: 72,
      canBakeCaptions: false,
    });
  });

  test('still yields one cell in a tiny room', () => {
    expect(fitRaster(DRAKE, TINY)).toEqual({
      columns: 1,
      rows: 1,
      requestWidth: 40,
      canBakeCaptions: false,
    });
  });
});

describe('every box', () => {
  const ASPECTS: readonly number[] = [TALL, DRAKE, 1, WIDE, VERY_WIDE];
  const ROOMS: readonly Room[] = [ROOMY, NARROW, SHORT, LOW, TINY, NONE, GIANT];
  const CELLS: readonly (CellSize | undefined)[] = [
    undefined,
    CELL,
    HUGE_CELL,
    FRACTIONAL_CELL,
    { width: 0, height: 0 },
    { width: 0, height: 20 },
  ];
  const FALLBACKS: readonly (number | undefined)[] = [
    undefined,
    HALF_SHAPE,
    ...UNUSABLE_SHAPES,
  ];

  const fitEverywhere = (fit: Fit): readonly (readonly [Room, MemeBox])[] =>
    ASPECTS.flatMap((aspect) =>
      ROOMS.flatMap((room) =>
        CELLS.flatMap((cell) =>
          FALLBACKS.map((fallback): readonly [Room, MemeBox] => [
            room,
            fit(aspect, room, cell, fallback),
          ]),
        ),
      ),
    );

  for (const { name, fit, maxColumns, maxRows } of FITS) {
    const everywhere = fitEverywhere(fit);

    test(`${name} answers whole numbers of at least one`, () => {
      for (const [, box] of everywhere) {
        for (const value of [box.columns, box.rows, box.requestWidth]) {
          expect(Number.isInteger(value)).toBe(true);
          expect(value).toBeGreaterThanOrEqual(1);
        }
      }
    });

    test(`${name} never leaves the room unless it has no cell to spare`, () => {
      for (const [room, box] of everywhere) {
        expect(box.columns).toBeLessThanOrEqual(Math.max(1, room.columns));
        expect(box.rows).toBeLessThanOrEqual(Math.max(1, room.rows - 4));
      }
    });

    test(`${name} never grows past ${maxColumns} × ${maxRows}`, () => {
      for (const [, box] of everywhere) {
        expect(box.columns).toBeLessThanOrEqual(maxColumns);
        expect(box.rows).toBeLessThanOrEqual(maxRows);
      }
    });

    test(`${name} treats a cell it cannot measure as no cell at all`, () => {
      for (const cell of UNKNOWN_CELLS) {
        expect(fit(DRAKE, ROOMY, cell)).toEqual(fit(DRAKE, ROOMY));
        expect(fit(DRAKE, ROOMY, cell, HALF_SHAPE)).toEqual(
          fit(DRAKE, ROOMY, undefined, HALF_SHAPE),
        );
      }
    });

    test(`${name} ignores the fallback when the cell is known`, () => {
      expect(fit(DRAKE, ROOMY, CELL, OTHER_SHAPE)).toEqual(
        fit(DRAKE, ROOMY, CELL),
      );
    });

    test(`${name} treats an unusable fallback as no fallback`, () => {
      for (const shape of UNUSABLE_SHAPES) {
        expect(fit(DRAKE, ROOMY, undefined, shape)).toEqual(fit(DRAKE, ROOMY));
      }
    });
  }
});
