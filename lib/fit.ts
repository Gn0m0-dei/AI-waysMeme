// A meme is drawn over a box of whole terminal cells: as an Image the terminal
// scales the PNG to fill the box, as a Raster each cell shows one pixel wide and
// two tall. Either way a box whose on-screen shape is not the picture's
// stretches the meme, so both boxes come from the same aspect fit.

// lib/ stays free of the engine: Room mirrors RenderViewport's columns and
// rows, and CellSize the engine's cellPixels, instead of importing them.
export interface Room {
  readonly columns: number;
  readonly rows: number;
}

export interface CellSize {
  readonly width: number;
  readonly height: number;
}

export interface MemeBox {
  readonly columns: number;
  readonly rows: number;
  // The width to ask memegen for; it keeps the template's aspect on its own.
  readonly requestWidth: number;
  // False when the box is too narrow for rasterised captions to be legible.
  readonly canBakeCaptions: boolean;
}

interface BoxKind {
  readonly maxColumns: number;
  readonly maxRows: number;
  readonly minBakeColumns: number;
}

export type Cells = Pick<MemeBox, 'columns' | 'rows'>;

type FittedBox = Omit<MemeBox, 'requestWidth'>;

const LAYOUT = Object.freeze({
  // Width over height of a Menlo, SF Mono or JetBrains Mono cell: the guess
  // when neither the terminal nor AIWAYSMEME_CELL says, as under tmux.
  defaultCellShape: 0.6,
  // Left free for Claude Code's prompt, so the meme's top never scrolls away.
  reservedRows: 4,
  // Even a room smaller than one cell gets a box to draw in.
  minCells: 1,
  // memegen answers 422 for tiny images (issue #10).
  minRequestWidth: 40,
  // Keeps the PNG well under Claude Code's 2 MiB Image limit.
  maxRequestWidth: 800,
  image: Object.freeze({
    // Big enough to read, small enough to leave the conversation on screen.
    maxColumns: 60,
    maxRows: 30,
    // The terminal shows the PNG at full resolution: captions read at any size.
    minBakeColumns: 0,
  }),
  raster: Object.freeze({
    // Leaves a wide template room past minBakeColumns to bake its captions in.
    maxColumns: 110,
    // RasterProps.rows takes 1 to 256.
    maxRows: 256,
    // Below this memegen's rasterised Impact is unreadable in half blocks.
    minBakeColumns: 85,
    // A half block is one pixel wide.
    pixelsPerColumn: 1,
  }),
});

const isPositive = (value: number | undefined): value is number =>
  value !== undefined && Number.isFinite(value) && value > 0;

// cellPixels comes from the terminal: a zero or missing side measures nothing.
const isKnownCell = (cell?: CellSize): cell is CellSize =>
  cell !== undefined && isPositive(cell.width) && isPositive(cell.height);

export const readCellShape = (
  value: string | undefined,
): number | undefined => {
  const shape = Number(value);
  return isPositive(shape) ? shape : undefined;
};

const fallbackCellShape = (fallbackShape?: number): number =>
  isPositive(fallbackShape) ? fallbackShape : LAYOUT.defaultCellShape;

const cellShape = (cell?: CellSize, fallbackShape?: number): number =>
  isKnownCell(cell)
    ? cell.width / cell.height
    : fallbackCellShape(fallbackShape);

const wholeCells = (count: number): number =>
  Math.max(LAYOUT.minCells, Math.round(count));

// Floored, so a ceiling never rounds up past the room.
const ceilingCells = (limit: number): number =>
  Math.max(LAYOUT.minCells, Math.floor(limit));

const ceilingOf = (kind: BoxKind, room: Room): Cells => ({
  columns: ceilingCells(Math.min(kind.maxColumns, room.columns)),
  rows: ceilingCells(Math.min(kind.maxRows, room.rows - LAYOUT.reservedRows)),
});

// As wide as allowed and as tall as the picture needs; when that is too tall,
// as tall as allowed and as wide as the picture needs.
const shapeCells = (aspect: number, ceiling: Cells, shape: number): Cells => {
  const rows = wholeCells((ceiling.columns * shape) / aspect);
  return rows <= ceiling.rows
    ? { columns: ceiling.columns, rows }
    : {
        columns: wholeCells((ceiling.rows * aspect) / shape),
        rows: ceiling.rows,
      };
};

const fitBox = (
  aspect: number,
  room: Room,
  shape: number,
  kind: BoxKind,
): FittedBox => {
  const cells = shapeCells(aspect, ceilingOf(kind, room), shape);
  return { ...cells, canBakeCaptions: cells.columns >= kind.minBakeColumns };
};

const boundRequest = (width: number): number =>
  Math.min(
    LAYOUT.maxRequestWidth,
    Math.max(LAYOUT.minRequestWidth, Math.round(width)),
  );

// Without a known cell the box's pixels are unknown, whatever shape the box
// was given: the largest picture leaves the terminal only to scale it down.
export const fitImage = (
  aspect: number,
  room: Room,
  cell?: CellSize,
  fallbackShape?: number,
): MemeBox => {
  const box = fitBox(
    aspect,
    room,
    cellShape(cell, fallbackShape),
    LAYOUT.image,
  );
  return {
    ...box,
    requestWidth: isKnownCell(cell)
      ? boundRequest(box.columns * cell.width)
      : LAYOUT.maxRequestWidth,
  };
};

export const fitRaster = (
  aspect: number,
  room: Room,
  cell?: CellSize,
  fallbackShape?: number,
): MemeBox => {
  const box = fitBox(
    aspect,
    room,
    cellShape(cell, fallbackShape),
    LAYOUT.raster,
  );
  return {
    ...box,
    requestWidth: boundRequest(box.columns * LAYOUT.raster.pixelsPerColumn),
  };
};
