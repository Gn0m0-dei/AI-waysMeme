import type { Elements, RenderElement, RenderSurface } from 'claude-code';

import { CaptionPlacement, type RasterPlan } from '../lib/raster.ts';
import {
  invalidScene,
  type MemeScene,
  type RasterScene,
  SceneKind,
  type SceneOf,
  type TextScene,
} from './scene.ts';

// A scene as elements of the surface it is drawn on. Only the terminal has a
// Raster, so only its table draws every scene; any table draws the rest.

export type TerminalElements = Elements['terminal'];
export type PortableElements = Pick<
  Elements[RenderSurface],
  'Box' | 'Text' | 'Image'
>;
export type PortableScene = Exclude<MemeScene, RasterScene>;

type PortableKind = PortableScene['kind'];

type PortableOf<K extends PortableKind> = Extract<
  PortableScene,
  { readonly kind: K }
>;

type SceneDrawer<K extends PortableKind> = (
  elements: PortableElements,
  scene: PortableOf<K>,
) => RenderElement;

type PlanOf<P extends CaptionPlacement> = Extract<
  RasterPlan,
  { readonly placement: P }
>;

type PlanDrawer<P extends CaptionPlacement> = (
  elements: TerminalElements,
  picture: RenderElement,
  plan: PlanOf<P>,
) => RenderElement;

const VIEW = Object.freeze({
  waiting: 'meme…',
  // One Raster per tree: each fence is a site of its own.
  rasterKey: 'meme',
  // An empty Text takes no row, and the sidebar's blank lines keep each
  // caption level with its panel.
  blankLine: ' ',
});

// A meme drawn as its captions, by design or because its picture failed.
const drawCaptions = (
  { Text }: PortableElements,
  { alt }: Pick<TextScene, 'alt'>,
): RenderElement => <Text dimColor>{alt}</Text>;

const captionLine = (
  { Text }: TerminalElements,
  line: string,
): RenderElement => (
  <Text weight="bold" wrap="truncate-end">
    {line || VIEW.blankLine}
  </Text>
);

const PLAN_DRAWERS: { readonly [P in CaptionPlacement]: PlanDrawer<P> } =
  Object.freeze({
    [CaptionPlacement.Baked]: (
      _: TerminalElements,
      picture: RenderElement,
    ): RenderElement => picture,
    [CaptionPlacement.Beside]: (
      elements: TerminalElements,
      picture: RenderElement,
      { gutter, sidebar, textColumns }: PlanOf<CaptionPlacement.Beside>,
    ): RenderElement => {
      const { Box } = elements;
      return (
        <Box flexDirection="row">
          {picture}
          <Box width={gutter} />
          <Box flexDirection="column" width={textColumns}>
            {sidebar.map((line) => captionLine(elements, line))}
          </Box>
        </Box>
      );
    },
    [CaptionPlacement.Above]: (
      elements: TerminalElements,
      picture: RenderElement,
      { header }: PlanOf<CaptionPlacement.Above>,
    ): RenderElement => {
      const { Box } = elements;
      return (
        <Box flexDirection="column">
          {header.map((line) => captionLine(elements, line))}
          {picture}
        </Box>
      );
    },
  });

const drawPlan = <P extends CaptionPlacement>(
  elements: TerminalElements,
  picture: RenderElement,
  plan: PlanOf<P> & { readonly placement: P },
): RenderElement => PLAN_DRAWERS[plan.placement](elements, picture, plan);

const drawRaster = (
  elements: TerminalElements,
  { cells, plan }: RasterScene,
): RenderElement => {
  const { Raster } = elements;
  return drawPlan(
    elements,
    <Raster
      key={VIEW.rasterKey}
      columns={plan.box.columns}
      rows={plan.box.rows}
      cells={cells}
    />,
    plan,
  );
};

const PORTABLE_DRAWERS: {
  readonly [K in PortableKind]: SceneDrawer<K>;
} = Object.freeze({
  [SceneKind.Waiting]: ({ Text }: PortableElements): RenderElement => (
    <Text dimColor>{VIEW.waiting}</Text>
  ),
  [SceneKind.Invalid]: (
    { Text }: PortableElements,
    { reason }: SceneOf<SceneKind.Invalid>,
  ): RenderElement => <Text dimColor>{reason}</Text>,
  [SceneKind.Image]: (
    { Image }: PortableElements,
    { png, columns, rows, alt }: SceneOf<SceneKind.Image>,
  ): RenderElement => (
    <Image source={{ png }} columns={columns} rows={rows} alt={alt} />
  ),
  [SceneKind.Text]: drawCaptions,
  [SceneKind.Fallback]: drawCaptions,
});

export const drawPortableScene = <K extends PortableKind>(
  elements: PortableElements,
  scene: PortableOf<K> & { readonly kind: K },
): RenderElement => PORTABLE_DRAWERS[scene.kind](elements, scene);

export const drawTerminalScene = (
  elements: TerminalElements,
  scene: MemeScene,
): RenderElement =>
  scene.kind === SceneKind.Raster
    ? drawRaster(elements, scene)
    : drawPortableScene(elements, scene);

// A fence that names no meme stays as it was written, the reason under it.
export const drawWithReason = (
  elements: PortableElements,
  block: RenderElement,
  reason: string,
): RenderElement => {
  const { Box } = elements;
  return (
    <Box flexDirection="column">
      {block}
      {drawPortableScene(elements, invalidScene(reason))}
    </Box>
  );
};

export const drawColumn = (
  { Box }: PortableElements,
  parts: readonly RenderElement[],
): RenderElement => <Box flexDirection="column">{parts}</Box>;
