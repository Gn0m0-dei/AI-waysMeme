import { memeAlt, type ValidMeme } from '../lib/fence.ts';
import {
  type CellSize,
  fitImage,
  type MemeBox,
  type Room,
} from '../lib/fit.ts';
import { MemeDrawing } from '../lib/graphics.ts';
import { buildImageUrl } from '../lib/memegen.ts';
import { decodePng, isWholePng } from '../lib/png.ts';
import {
  CaptionPlacement,
  planRaster,
  type RasterPlan,
  toRasterCells,
} from '../lib/raster.ts';
import { reasonOf } from './failure.ts';
import { FetchKind, type FetchResult } from './fetch-bytes.ts';
import { IMAGE_LIMIT } from './image-limit.ts';

// What a meme fence becomes once its bytes are in, kept apart from the hooks
// so every outcome can be checked without the engine: the hooks only fetch
// what planRequest asks for and draw what toScene answers.

export enum SceneKind {
  Waiting = 'waiting',
  Invalid = 'invalid',
  Image = 'image',
  Raster = 'raster',
  Text = 'text',
  Fallback = 'fallback',
}

export interface WaitingScene {
  readonly kind: SceneKind.Waiting;
}

export interface InvalidScene {
  readonly kind: SceneKind.Invalid;
  readonly reason: string;
}

export interface ImageScene {
  readonly kind: SceneKind.Image;
  // The whole PNG, base64.
  readonly png: string;
  // What IMAGE_LIMIT counts: the PNG's own bytes, not its base64.
  readonly byteLength: number;
  readonly columns: number;
  readonly rows: number;
  readonly alt: string;
}

export interface RasterScene {
  readonly kind: SceneKind.Raster;
  // RasterProps.cells for plan.box.
  readonly cells: string;
  readonly plan: RasterPlan;
}

// The captions alone, on a surface that draws no picture.
export interface TextScene {
  readonly kind: SceneKind.Text;
  readonly alt: string;
}

// The captions alone, where the picture failed: the reply shows them as a
// TextScene, and the reason goes to the debug log.
export interface FallbackScene {
  readonly kind: SceneKind.Fallback;
  readonly alt: string;
  readonly reason: string;
}

export type MemeScene =
  | WaitingScene
  | InvalidScene
  | ImageScene
  | RasterScene
  | TextScene
  | FallbackScene;

export type SceneOf<K extends SceneKind> = Extract<
  MemeScene,
  { readonly kind: K }
>;

export interface ImageRequest {
  readonly drawing: MemeDrawing.Image;
  readonly url: string;
  readonly alt: string;
  readonly box: MemeBox;
}

export interface RasterRequest {
  readonly drawing: MemeDrawing.Raster;
  readonly url: string;
  readonly alt: string;
  readonly plan: RasterPlan;
}

export type MemeRequest = ImageRequest | RasterRequest;

export type RequestOf<D extends MemeDrawing> = Extract<
  MemeRequest,
  { readonly drawing: D }
>;

interface DrawnScenes {
  readonly [MemeDrawing.Image]: ImageScene;
  readonly [MemeDrawing.Raster]: RasterScene;
}

// Either the picture asked for or, failing that, its captions.
export type DrawingScene<D extends MemeDrawing> =
  | DrawnScenes[D]
  | FallbackScene;

// Hands an Image's scene on, or its captions once the Images before it in the
// tree hold too much.
export type ImageBudget = <S extends MemeScene>(scene: S) => S | FallbackScene;

// A meme's scene, and what the debug log names it by should it fail: the URL
// asked for, or the template when no URL was planned.
export interface Attempt<S extends MemeScene> {
  readonly subject: string;
  readonly scene: S;
}

export type Settle = <S extends MemeScene>(
  attempt: Attempt<S>,
) => S | FallbackScene;

type Planner<D extends MemeDrawing> = (
  meme: ValidMeme,
  room: Room,
  cell?: CellSize,
  fallbackShape?: number,
) => RequestOf<D>;

type SceneMaker<D extends MemeDrawing> = (
  request: RequestOf<D>,
  bytes: Uint8Array,
) => DrawingScene<D>;

const SCENE = Object.freeze({
  nothingSpent: 0,
  reason: Object.freeze({
    // The likely cause, so the debug log points at it: memegen serves whole
    // PNGs, and a hook that answers the request hands its body on as text.
    notPng:
      'the answer is not a whole PNG (a hook on http.fetch turns binary bodies into text)',
    tooLarge: (bytes: number): string =>
      `the PNG holds ${bytes} bytes, past the ${IMAGE_LIMIT.maxBytes} an Image may`,
    overBudget: (bytes: number, spent: number): string =>
      `its ${bytes} bytes would pass the ${IMAGE_LIMIT.maxBytes} the message's Images may hold, ${spent} already drawn`,
  }),
});

export const WAITING_SCENE: WaitingScene = Object.freeze({
  kind: SceneKind.Waiting,
});

export const invalidScene = (reason: string): InvalidScene => ({
  kind: SceneKind.Invalid,
  reason,
});

export const textScene = (alt: string): TextScene => ({
  kind: SceneKind.Text,
  alt,
});

export const fallbackScene = (alt: string, reason: string): FallbackScene => ({
  kind: SceneKind.Fallback,
  alt,
  reason,
});

const isFallback = (scene: MemeScene): scene is FallbackScene =>
  scene.kind === SceneKind.Fallback;

// Captions memegen bakes in a picture too small to read them would only
// smudge it, so a raster that keeps its captions outside asks for the blank
// template.
const bakedCaptions = (
  plan: RasterPlan,
  captions: readonly string[],
): readonly string[] =>
  plan.placement === CaptionPlacement.Baked ? captions : [];

const PLANNERS: { readonly [D in MemeDrawing]: Planner<D> } = Object.freeze({
  [MemeDrawing.Image]: (
    meme: ValidMeme,
    room: Room,
    cell?: CellSize,
    fallbackShape?: number,
  ): ImageRequest => {
    const box = fitImage(meme.spec.aspect, room, cell, fallbackShape);
    return {
      drawing: MemeDrawing.Image,
      url: buildImageUrl(meme.spec.id, meme.captions, box.requestWidth),
      alt: memeAlt(meme.spec, meme.captions),
      box,
    };
  },
  [MemeDrawing.Raster]: (
    meme: ValidMeme,
    room: Room,
    cell?: CellSize,
    fallbackShape?: number,
  ): RasterRequest => {
    const plan = planRaster(
      meme.spec.aspect,
      meme.captions,
      room,
      cell,
      fallbackShape,
    );
    return {
      drawing: MemeDrawing.Raster,
      url: buildImageUrl(
        meme.spec.id,
        bakedCaptions(plan, meme.captions),
        plan.box.requestWidth,
      ),
      alt: memeAlt(meme.spec, meme.captions),
      plan,
    };
  },
});

// A decode that throws (a format memegen does not serve, a header past what
// is drawn, pixel data that inflates past it) leaves the captions to say what
// the picture would have, and the decoder why.
const rasterScene = (
  { plan, alt }: RasterRequest,
  bytes: Uint8Array,
): RasterScene | FallbackScene => {
  try {
    return {
      kind: SceneKind.Raster,
      cells: toRasterCells(decodePng(bytes), plan.box),
      plan,
    };
  } catch (error) {
    return fallbackScene(alt, reasonOf(error));
  }
};

const imageScene = (
  { box, alt }: ImageRequest,
  bytes: Uint8Array,
): ImageScene | FallbackScene => {
  if (bytes.length > IMAGE_LIMIT.maxBytes) {
    return fallbackScene(alt, SCENE.reason.tooLarge(bytes.length));
  }
  return {
    kind: SceneKind.Image,
    png: bytes.toBase64(),
    byteLength: bytes.length,
    columns: box.columns,
    rows: box.rows,
    alt,
  };
};

const SCENE_MAKERS: { readonly [D in MemeDrawing]: SceneMaker<D> } =
  Object.freeze({
    [MemeDrawing.Image]: imageScene,
    [MemeDrawing.Raster]: rasterScene,
  });

// Bytes cut short, or a hook's text, never reach a decoder or an Image.
const sceneOfBytes = <D extends MemeDrawing>(
  request: RequestOf<D> & { readonly drawing: D },
  bytes: Uint8Array,
): DrawingScene<D> =>
  isWholePng(bytes)
    ? SCENE_MAKERS[request.drawing](request, bytes)
    : fallbackScene(request.alt, SCENE.reason.notPng);

export const planRequest = <D extends MemeDrawing>(
  meme: ValidMeme,
  drawing: D,
  room: Room,
  cell?: CellSize,
  fallbackShape?: number,
): RequestOf<D> => PLANNERS[drawing](meme, room, cell, fallbackShape);

export const toScene = <D extends MemeDrawing>(
  request: RequestOf<D> & { readonly drawing: D },
  fetched: FetchResult,
): DrawingScene<D> =>
  fetched.kind === FetchKind.Failed
    ? fallbackScene(request.alt, fetched.reason)
    : sceneOfBytes<D>(request, fetched.bytes);

const isImage = (scene: MemeScene): scene is ImageScene =>
  scene.kind === SceneKind.Image;

// One per tree, called on its scenes in the order they are drawn: the first
// Images keep their pictures, and one that would pass the 2 MiB is drawn as
// its captions.
export const imageBudget = (): ImageBudget => {
  let spent: number = SCENE.nothingSpent;
  return <S extends MemeScene>(scene: S): S | FallbackScene => {
    if (!isImage(scene)) {
      return scene;
    }
    if (spent + scene.byteLength > IMAGE_LIMIT.maxBytes) {
      return fallbackScene(
        scene.alt,
        SCENE.reason.overBudget(scene.byteLength, spent),
      );
    }
    spent += scene.byteLength;
    return scene;
  };
};

// One per tree, called on its memes in the order they are drawn: spends the
// tree's Image budget, and hands `log` why each meme drawn as its captions
// failed, under its subject.
export const settler = (log: (line: string) => void): Settle => {
  const spend = imageBudget();
  return <S extends MemeScene>({
    subject,
    scene,
  }: Attempt<S>): S | FallbackScene => {
    const settled = spend(scene);
    if (isFallback(settled)) {
      log(`${subject}: ${settled.reason}`);
    }
    return settled;
  };
};
