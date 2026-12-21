import type { On, RenderElement } from 'claude-code';
import { describe, type Engine, expect, test } from 'claude-code/testing';

import { fetchedBytes } from '../hooks/fetch-bytes.ts';
import {
  drawPortableScene,
  drawTerminalScene,
  drawWithReason,
  type PortableElements,
  type PortableScene,
  type TerminalElements,
} from '../hooks/meme-view.tsx';
import {
  fallbackScene,
  type MemeScene,
  planRequest,
  type RasterRequest,
  textScene,
  toScene,
  WAITING_SCENE,
} from '../hooks/scene.ts';
import type { Room } from '../lib/fit.ts';
import { MemeDrawing } from '../lib/graphics.ts';
import { CaptionPlacement, type RasterPlan } from '../lib/raster.ts';
import { DRAKE_40_PNG, drakeBytes, memeOf, texts } from './fixtures.ts';

// The scenes a real PNG makes, drawn by a hook of the test's and mounted, so
// each surface's table judges the trees the mod would hand it: a success
// path no fake network can reach.

const PLUGIN = 'aiwaysmeme';
// Not a meme fence: the mod's hook leaves it to the test's.
const OTHER_LANGUAGE = 'text';
const SHORT_SOURCE = 'drake\nA\nB';
const LONG_SOURCE =
  'drake\nwriting every type out by hand\nletting the compiler infer them for you';
const MEME_ALT = 'Drakeposting: A / B';
const REASON = 'unknown template "nope"';
const BLOCK = 'the block as written';

const ROOMY: Room = { columns: 120, rows: 120 };
const WIDE: Room = { columns: 120, rows: 60 };
const NARROW: Room = { columns: 40, rows: 60 };

const rasterOf = (
  source: string,
  room: Room,
): { readonly request: RasterRequest; readonly scene: MemeScene } => {
  const request = planRequest(memeOf(source), MemeDrawing.Raster, room);
  return { request, scene: toScene(request, fetchedBytes(drakeBytes())) };
};

const mountTerminal = async (
  $: Engine,
  on: On,
  draw: (elements: TerminalElements) => RenderElement,
) => {
  on('ui.render', { component: 'CodeBlock', surface: 'terminal' }, ($, e) =>
    draw($.ui.resolve(e)),
  );
  return $.ui.mount({
    plugin: PLUGIN,
    surface: 'terminal',
    component: 'CodeBlock',
    props: { language: OTHER_LANGUAGE, source: '', isClosed: true },
  });
};

const mountDesktop = async (
  $: Engine,
  on: On,
  draw: (elements: PortableElements) => RenderElement,
) => {
  on(
    'ui.render',
    { component: 'AssistantMessage', surface: 'desktop' },
    ($, e) => draw($.ui.resolve(e)),
  );
  return $.ui.mount({
    plugin: PLUGIN,
    surface: 'desktop',
    component: 'AssistantMessage',
    props: { text: 'no meme here', isFirstOfReply: true },
  });
};

const placementOf = ({ placement }: RasterPlan): CaptionPlacement => placement;

describe('a raster on the terminal', () => {
  test('stands alone with its captions baked in', async ($, on) => {
    const { request, scene } = rasterOf(SHORT_SOURCE, ROOMY);
    expect(placementOf(request.plan)).toBe(CaptionPlacement.Baked);

    const ui = await mountTerminal($, on, (elements) =>
      drawTerminalScene(elements, scene),
    );

    expect((await ui.find({ type: 'Raster' }))?.props).toMatchObject({
      columns: request.plan.box.columns,
      rows: request.plan.box.rows,
    });
    expect(await ui.findAll({ type: 'Text' })).toEqual([]);
    await ui.unmount();
  });

  test('keeps its captions in bold beside it, a row to each line', async ($, on) => {
    const { request, scene } = rasterOf(LONG_SOURCE, WIDE);
    const { plan } = request;
    if (plan.placement !== CaptionPlacement.Beside) {
      throw new Error(`expected captions beside, got ${plan.placement}`);
    }

    const ui = await mountTerminal($, on, (elements) =>
      drawTerminalScene(elements, scene),
    );
    const lines = await ui.findAll({ type: 'Text' });

    expect(await ui.find({ type: 'Raster' })).toBeDefined();
    expect(lines.map(({ text }) => text.trim())).toEqual([...plan.sidebar]);
    expect(lines.every(({ props }) => props.weight === 'bold')).toBe(true);
    await ui.unmount();
  });

  test('puts its captions in bold above it when there is no room beside', async ($, on) => {
    const { request, scene } = rasterOf(LONG_SOURCE, NARROW);
    const { plan } = request;
    if (plan.placement !== CaptionPlacement.Above) {
      throw new Error(`expected captions above, got ${plan.placement}`);
    }

    const ui = await mountTerminal($, on, (elements) =>
      drawTerminalScene(elements, scene),
    );

    expect(await ui.find({ type: 'Raster' })).toBeDefined();
    expect(await texts(ui.findAll({ type: 'Text' }))).toEqual([...plan.header]);
    await ui.unmount();
  });
});

describe('an image', () => {
  const imageScene = (): PortableScene =>
    toScene(
      planRequest(memeOf(SHORT_SOURCE), MemeDrawing.Image, WIDE),
      fetchedBytes(drakeBytes()),
    );

  test('carries the PNG and its captions as alt on the terminal', async ($, on) => {
    const ui = await mountTerminal($, on, (elements) =>
      drawTerminalScene(elements, imageScene()),
    );

    expect((await ui.find({ type: 'Image' }))?.props).toMatchObject({
      source: { png: DRAKE_40_PNG },
      alt: MEME_ALT,
    });
    await ui.unmount();
  });

  test('carries the PNG and its captions as alt on the desktop', async ($, on) => {
    const ui = await mountDesktop($, on, (elements) =>
      drawPortableScene(elements, imageScene()),
    );

    expect((await ui.find({ type: 'Image' }))?.props).toMatchObject({
      source: { png: DRAKE_40_PNG },
      alt: MEME_ALT,
    });
    await ui.unmount();
  });
});

describe('the scenes without a picture', () => {
  test('a fence still streaming is a placeholder', async ($, on) => {
    const ui = await mountTerminal($, on, (elements) =>
      drawTerminalScene(elements, WAITING_SCENE),
    );

    expect(await texts(ui.findAll({ type: 'Text' }))).toEqual(['meme…']);
    await ui.unmount();
  });

  test('a meme without its picture is its captions, dim', async ($, on) => {
    const ui = await mountDesktop($, on, (elements) =>
      drawPortableScene(elements, textScene(MEME_ALT)),
    );

    expect((await ui.find({ type: 'Text' }))?.props).toMatchObject({
      dimColor: true,
    });
    expect(await texts(ui.findAll({ type: 'Text' }))).toEqual([MEME_ALT]);
    await ui.unmount();
  });

  test('a meme whose picture failed is its captions, dim, without why', async ($, on) => {
    const ui = await mountDesktop($, on, (elements) =>
      drawPortableScene(elements, fallbackScene(MEME_ALT, REASON)),
    );

    expect((await ui.find({ type: 'Text' }))?.props).toMatchObject({
      dimColor: true,
    });
    expect(await texts(ui.findAll({ type: 'Text' }))).toEqual([MEME_ALT]);
    await ui.unmount();
  });

  test('a fence that names no meme keeps its block, the reason dim under it', async ($, on) => {
    const ui = await mountDesktop($, on, (elements) => {
      const { Text } = elements;
      return drawWithReason(elements, <Text>{BLOCK}</Text>, REASON);
    });

    expect(await texts(ui.findAll({ type: 'Text' }))).toEqual([BLOCK, REASON]);
    await ui.unmount();
  });
});
