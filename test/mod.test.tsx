import type { HttpResponse, On, RenderViewport } from 'claude-code';
import { describe, type Engine, expect, mock, test } from 'claude-code/testing';

import { fenceOf } from '../hooks/message.ts';
import { type MemeRequest, planRequest } from '../hooks/scene.ts';
import { EnvironmentVariable, TerminalVariable } from '../lib/environment.ts';
import { MEME_LANGUAGE, memeAlt } from '../lib/fence.ts';
import type { CellSize, Room } from '../lib/fit.ts';
import { GraphicsOverride, MemeDrawing } from '../lib/graphics.ts';
import {
  CaptionPlacement,
  displayWidth,
  type RasterPlan,
} from '../lib/raster.ts';
import { memeOf, texts } from './fixtures.ts';

// A hook on http.fetch turns any body into text, so binary cannot cross this
// fake network: the Image and Raster success paths are in scene.test.ts.

type Environment = Readonly<Record<string, string>>;

interface Network {
  readonly name: string;
  readonly install: (on: On, urls: string[]) => void;
}

interface LogLine {
  readonly to: string;
  readonly text: string;
}

interface DrawingCase {
  readonly name: string;
  readonly environment: Environment;
  readonly viewport?: RenderViewport;
  readonly cell?: CellSize;
  readonly drawing: MemeDrawing;
  readonly fallbackShape?: number;
}

const PLUGIN = 'aiwaysmeme';
const VIEWPORT: RenderViewport = {
  columns: 120,
  rows: 60,
  isFullscreen: false,
};
const FULLSCREEN: RenderViewport = { ...VIEWPORT, isFullscreen: true };
// Tall enough that the width bounds a raster: what it asks memegen for
// changes with every column it is given.
const HUNDRED_COLUMNS: RenderViewport = {
  ...VIEWPORT,
  columns: 100,
  rows: 100,
};
// What the mod plans for when the engine gives no viewport.
const UNMEASURED: Room = { columns: 80, rows: 24 };
// The terminal draws a reply's body two columns in, past its bullet: a
// CodeBlock has that much less room than the viewport.
const REPLY_INDENT = 2;
// The memes of one desktop message that get a download.
const PICTURES_PER_MESSAGE = 4;
const LONG_SOURCE =
  'drake\nwriting every type out by hand\nletting the compiler infer them for you';
const CELL_REFUSAL = 'no cell for you';
const TEXT_BODY_CAUSE = 'a hook on http.fetch turns binary bodies into text';
const MEME_SOURCE = 'drake\nA\nB';
const MEME_ALT = 'Drakeposting: A / B';
const OTHER_SOURCE = 'fine\nthe whole build is red\nthis is fine';
const OTHER_ALT = 'This is Fine: the whole build is red / this is fine';
const UNKNOWN_SOURCE = 'nope\nA\nB';
const UNKNOWN_REASON = 'unknown template "nope"';
const PLACEHOLDER = 'meme…';
const INTRO = 'Intro';
const OUTRO = 'Outro';
const REPLY_BULLET = '• ';
const CELL: CellSize = { width: 9, height: 18 };
const CELL_SHAPE = 0.5;

const GHOSTTY: Environment = { [TerminalVariable.TermProgram]: 'ghostty' };
const NO_TERMINAL: Environment = {};

const NOT_FOUND: HttpResponse = {
  status: 404,
  ok: false,
  headers: { 'content-type': 'text/plain' },
  text: 'Not Found',
};
const A_PAGE: HttpResponse = {
  status: 200,
  ok: true,
  headers: { 'content-type': 'text/html' },
  text: '<html>hello</html>',
};
const REFUSAL = 'offline';

const answering =
  (response: HttpResponse) =>
  (on: On, urls: string[]): void => {
    on('http.fetch', (_, e) => {
      urls.push(e.url);
      return { value: response };
    });
  };

const refusing = (on: On, urls: string[]): void => {
  on('http.fetch', (_, e) => {
    urls.push(e.url);
    return { deny: REFUSAL };
  });
};

const FAILING_NETWORKS: readonly Network[] = [
  { name: 'refuses the request', install: refusing },
  { name: 'answers 404', install: answering(NOT_FOUND) },
  { name: 'answers a page of text', install: answering(A_PAGE) },
];

// Stands for the engine's own drawing, so what the mod hands on is text a
// test can find.
const drawLikeTheEngine = (on: On): void => {
  on('ui.render', { component: 'CodeBlock' }, ($, e) => {
    const { Text } = $.ui.resolve(e);
    return <Text>{e.props.source}</Text>;
  });
  on('ui.render', { component: 'AssistantMessage' }, ($, e) => {
    const { Text } = $.ui.resolve(e);
    const bullet = e.props.isFirstOfReply ? REPLY_BULLET : '';
    return <Text>{`${bullet}${e.props.text}`}</Text>;
  });
};

// The debug log, as the engine would keep it.
const keepLog = (on: On, lines: LogLine[]): void => {
  on('ui.log', (_, { to, text }) => {
    lines.push({ to, text });
    return { value: undefined };
  });
};

const answerCell = (on: On, cell: CellSize): void => {
  on('state.get', { plugin: 'engine', key: 'cellPixels' }, () => ({
    value: { value: cell, version: 1 },
  }));
};

// The room a meme fence has on the terminal: the viewport less the indent.
const bodyOf = ({ columns, rows }: Room): Room => ({
  columns: columns - REPLY_INDENT,
  rows,
});

const PLAN_COLUMNS: {
  readonly [P in CaptionPlacement]: (
    plan: Extract<RasterPlan, { readonly placement: P }>,
  ) => number;
} = {
  [CaptionPlacement.Baked]: ({ box }) => box.columns,
  [CaptionPlacement.Beside]: ({ box, gutter, textColumns }) =>
    box.columns + gutter + textColumns,
  [CaptionPlacement.Above]: ({ box, header }) =>
    Math.max(box.columns, ...header.map(displayWidth)),
};

const planColumns = <P extends CaptionPlacement>(
  plan: Extract<RasterPlan, { readonly placement: P }> & {
    readonly placement: P;
  },
): number => PLAN_COLUMNS[plan.placement](plan);

// How many columns the tree drawn from a request takes at its widest.
const treeColumns = (request: MemeRequest): number =>
  request.drawing === MemeDrawing.Image
    ? request.box.columns
    : planColumns(request.plan);

const mountCodeBlock = (
  $: Engine,
  source: string,
  isClosed: boolean,
  viewport: RenderViewport = VIEWPORT,
) =>
  $.ui.mount({
    plugin: PLUGIN,
    surface: 'terminal',
    component: 'CodeBlock',
    props: { language: MEME_LANGUAGE, source, isClosed },
    viewport,
  });

const mountUnmeasured = ($: Engine, source: string) =>
  $.ui.mount({
    plugin: PLUGIN,
    surface: 'terminal',
    component: 'CodeBlock',
    props: { language: MEME_LANGUAGE, source, isClosed: true },
  });

describe('a meme fence on the terminal', () => {
  test('holds the fence behind a placeholder while it streams', async ($, on) => {
    mock.env(on, NO_TERMINAL);
    drawLikeTheEngine(on);

    const ui = await mountCodeBlock($, '', false);

    expect(await texts(ui.findAll({ type: 'Text' }))).toEqual([PLACEHOLDER]);
    await ui.unmount();
  });

  test('shows the block and why for a template it does not know', async ($, on) => {
    const urls: string[] = [];
    mock.env(on, NO_TERMINAL);
    drawLikeTheEngine(on);
    refusing(on, urls);

    const ui = await mountCodeBlock($, UNKNOWN_SOURCE, true);

    expect(await texts(ui.findAll({ type: 'Text' }))).toEqual([
      UNKNOWN_SOURCE,
      UNKNOWN_REASON,
    ]);
    expect(urls).toEqual([]);
    await ui.unmount();
  });

  for (const network of FAILING_NETWORKS) {
    for (const [terminal, environment] of [
      ['an image terminal', GHOSTTY],
      ['a cell terminal', NO_TERMINAL],
    ] satisfies readonly (readonly [string, Environment])[]) {
      test(`draws the captions as text on ${terminal} when the network ${network.name}`, async ($, on) => {
        const urls: string[] = [];
        mock.env(on, environment);
        drawLikeTheEngine(on);
        network.install(on, urls);

        const ui = await mountCodeBlock($, MEME_SOURCE, true);

        expect(await texts(ui.findAll({ type: 'Text' }))).toEqual([MEME_ALT]);
        expect(await ui.find({ type: 'Image' })).toBeUndefined();
        expect(await ui.find({ type: 'Raster' })).toBeUndefined();
        expect(urls).toHaveLength(1);
        await ui.unmount();
      });
    }
  }

  test('logs to the debug log why it drew the captions, with the URL', async ($, on) => {
    const urls: string[] = [];
    const lines: LogLine[] = [];
    mock.env(on, GHOSTTY);
    keepLog(on, lines);
    refusing(on, urls);

    const ui = await mountCodeBlock($, MEME_SOURCE, true);

    expect(lines).toEqual([
      {
        to: 'debug',
        text: expect.stringContaining(
          planRequest(memeOf(MEME_SOURCE), MemeDrawing.Image, bodyOf(VIEWPORT))
            .url,
        ),
      },
    ]);
    expect(lines.map(({ text }) => text.includes(REFUSAL))).toEqual([true]);
    await ui.unmount();
  });

  for (const [terminal, environment] of [
    ['an image terminal', GHOSTTY],
    ['a cell terminal', NO_TERMINAL],
  ] satisfies readonly (readonly [string, Environment])[]) {
    test(`blames a hook on ${terminal} when the body is no PNG`, async ($, on) => {
      const lines: LogLine[] = [];
      mock.env(on, environment);
      keepLog(on, lines);
      answering(A_PAGE)(on, []);

      const ui = await mountCodeBlock($, MEME_SOURCE, true);

      expect(lines.map(({ text }) => text.includes(TEXT_BODY_CAUSE))).toEqual([
        true,
      ]);
      await ui.unmount();
    });
  }

  test('draws the captions and logs why when the engine refuses the cell', async ($, on) => {
    const urls: string[] = [];
    const lines: LogLine[] = [];
    mock.env(on, GHOSTTY);
    keepLog(on, lines);
    refusing(on, urls);
    on('state.get', { plugin: 'engine', key: 'cellPixels' }, () => ({
      deny: CELL_REFUSAL,
    }));

    const ui = await mountCodeBlock($, MEME_SOURCE, true);

    expect(await texts(ui.findAll({ type: 'Text' }))).toEqual([MEME_ALT]);
    expect(urls).toEqual([]);
    expect(lines).toEqual([
      { to: 'debug', text: expect.stringContaining(CELL_REFUSAL) },
    ]);
    expect(lines.map(({ text }) => text.startsWith('drake'))).toEqual([true]);
    await ui.unmount();
  });

  test('plans for the smallest terminal when the engine gives no viewport', async ($, on) => {
    const urls: string[] = [];
    mock.env(on, NO_TERMINAL);
    refusing(on, urls);

    const ui = await mountUnmeasured($, MEME_SOURCE);

    expect(urls).toEqual([
      planRequest(memeOf(MEME_SOURCE), MemeDrawing.Raster, bodyOf(UNMEASURED))
        .url,
    ]);
    await ui.unmount();
  });

  for (const [drawing, environment, cell] of [
    [MemeDrawing.Image, GHOSTTY, CELL],
    [MemeDrawing.Raster, NO_TERMINAL, undefined],
  ] satisfies readonly (readonly [
    MemeDrawing,
    Environment,
    CellSize | undefined,
  ])[]) {
    for (const source of [MEME_SOURCE, LONG_SOURCE]) {
      test(`fits ${drawing} of ${JSON.stringify(source)} in 98 of 100 columns`, async ($, on) => {
        const urls: string[] = [];
        mock.env(on, environment);
        if (cell !== undefined) {
          answerCell(on, cell);
        }
        refusing(on, urls);
        const request = planRequest(
          memeOf(source),
          drawing,
          bodyOf(HUNDRED_COLUMNS),
          cell,
        );

        const ui = await mountCodeBlock($, source, true, HUNDRED_COLUMNS);

        expect(urls).toEqual([request.url]);
        expect(treeColumns(request)).toBeLessThanOrEqual(
          HUNDRED_COLUMNS.columns - REPLY_INDENT,
        );
        await ui.unmount();
      });
    }
  }

  const DRAWING_CASES: readonly DrawingCase[] = [
    {
      name: 'an image sized by the cell the terminal gives',
      environment: GHOSTTY,
      cell: CELL,
      drawing: MemeDrawing.Image,
    },
    {
      name: 'cells on a terminal that shows no images',
      environment: NO_TERMINAL,
      drawing: MemeDrawing.Raster,
    },
    {
      name: 'cells sized by AIWAYSMEME_CELL when the terminal gives no cell',
      environment: { [EnvironmentVariable.CellShape]: String(CELL_SHAPE) },
      drawing: MemeDrawing.Raster,
      fallbackShape: CELL_SHAPE,
    },
    {
      name: 'cells when AIWAYSMEME_GRAPHICS asks for them',
      environment: {
        ...GHOSTTY,
        [EnvironmentVariable.Graphics]: GraphicsOverride.Cells,
      },
      drawing: MemeDrawing.Raster,
    },
    {
      name: 'cells inside tmux',
      environment: {
        ...GHOSTTY,
        [TerminalVariable.Tmux]: '/tmp/tmux-501/default,123,0',
      },
      drawing: MemeDrawing.Raster,
    },
    {
      name: 'an image on iTerm2 3.5 under fullscreen rendering',
      environment: {
        [TerminalVariable.TermProgram]: 'iTerm.app',
        [TerminalVariable.TermProgramVersion]: '3.5.0',
      },
      viewport: FULLSCREEN,
      drawing: MemeDrawing.Image,
    },
    {
      name: 'an image when TERM names kitty',
      environment: { [TerminalVariable.Term]: 'xterm-kitty' },
      drawing: MemeDrawing.Image,
    },
  ];

  for (const {
    name,
    environment,
    viewport = VIEWPORT,
    cell,
    drawing,
    fallbackShape,
  } of DRAWING_CASES) {
    test(`asks memegen for ${name}`, async ($, on) => {
      const urls: string[] = [];
      mock.env(on, environment);
      if (cell !== undefined) {
        answerCell(on, cell);
      }
      refusing(on, urls);

      const ui = await mountCodeBlock($, MEME_SOURCE, true, viewport);

      expect(urls).toEqual([
        planRequest(
          memeOf(MEME_SOURCE),
          drawing,
          bodyOf(viewport),
          cell,
          fallbackShape,
        ).url,
      ]);
      await ui.unmount();
    });
  }
});

describe('a meme in a reply on the other surfaces', () => {
  const mountMessage = (
    $: Engine,
    surface: 'terminal' | 'desktop' | 'vscode' | 'mobile',
    text: string,
    isFirstOfReply = true,
  ) =>
    $.ui.mount({
      plugin: PLUGIN,
      surface,
      component: 'AssistantMessage',
      props: { text, isFirstOfReply },
      viewport: VIEWPORT,
    });

  test("leaves the terminal's reply to the engine and its fence to the code block", async ($, on) => {
    const urls: string[] = [];
    const text = `${INTRO}\n${fenceOf(MEME_SOURCE)}\n${OUTRO}`;
    drawLikeTheEngine(on);
    refusing(on, urls);

    const ui = await mountMessage($, 'terminal', text);

    expect(await texts(ui.findAll({ type: 'Text' }))).toEqual([
      `${REPLY_BULLET}${text}`,
    ]);
    expect(urls).toEqual([]);
    await ui.unmount();
  });

  for (const surface of ['desktop', 'vscode', 'mobile'] satisfies readonly (
    | 'desktop'
    | 'vscode'
    | 'mobile'
  )[]) {
    test(`leaves a ${surface} reply without a meme to the engine`, async ($, on) => {
      const text = `${INTRO}\n\`\`\`ts\nconst a = 1;\n\`\`\``;
      drawLikeTheEngine(on);

      const ui = await mountMessage($, surface, text);

      expect(await texts(ui.findAll({ type: 'Text' }))).toEqual([
        `${REPLY_BULLET}${text}`,
      ]);
      await ui.unmount();
    });

    test(`draws a ${surface} meme between its words, as text when the network fails`, async ($, on) => {
      const urls: string[] = [];
      drawLikeTheEngine(on);
      refusing(on, urls);

      const ui = await mountMessage(
        $,
        surface,
        `${INTRO}\n${fenceOf(MEME_SOURCE)}\n${OUTRO}`,
      );

      expect(await texts(ui.findAll({ type: 'Text' }))).toEqual([
        `${REPLY_BULLET}${INTRO}\n`,
        MEME_ALT,
        `\n${OUTRO}`,
      ]);
      expect(await ui.find({ type: 'Image' })).toBeUndefined();
      await ui.unmount();
    });

    test(`shows a ${surface} fence it cannot draw as written, and why`, async ($, on) => {
      drawLikeTheEngine(on);

      const ui = await mountMessage($, surface, fenceOf(UNKNOWN_SOURCE));

      expect(await texts(ui.findAll({ type: 'Text' }))).toEqual([
        `${REPLY_BULLET}${fenceOf(UNKNOWN_SOURCE)}`,
        UNKNOWN_REASON,
      ]);
      await ui.unmount();
    });
  }

  test('gives the bullet to the first words drawn when the reply opens with a meme', async ($, on) => {
    drawLikeTheEngine(on);
    refusing(on, []);

    const ui = await mountMessage(
      $,
      'desktop',
      `${fenceOf(MEME_SOURCE)}\n${OUTRO}`,
    );

    expect(await texts(ui.findAll({ type: 'Text' }))).toEqual([
      MEME_ALT,
      `${REPLY_BULLET}\n${OUTRO}`,
    ]);
    await ui.unmount();
  });

  test('draws no bullet in a message that does not open the reply', async ($, on) => {
    drawLikeTheEngine(on);
    refusing(on, []);

    const ui = await mountMessage(
      $,
      'desktop',
      `${INTRO}\n${fenceOf(MEME_SOURCE)}\n${OUTRO}\n${fenceOf(UNKNOWN_SOURCE)}`,
      false,
    );

    expect(await texts(ui.findAll({ type: 'Text' }))).toEqual([
      `${INTRO}\n`,
      MEME_ALT,
      `\n${OUTRO}\n`,
      fenceOf(UNKNOWN_SOURCE),
      UNKNOWN_REASON,
    ]);
    await ui.unmount();
  });

  test('draws every meme of a desktop message in order, asking for each', async ($, on) => {
    const urls: string[] = [];
    drawLikeTheEngine(on);
    refusing(on, urls);

    const ui = await mountMessage(
      $,
      'desktop',
      `${INTRO}\n${fenceOf(MEME_SOURCE)}\nbetween\n${fenceOf(OTHER_SOURCE)}`,
    );

    expect(await texts(ui.findAll({ type: 'Text' }))).toEqual([
      `${REPLY_BULLET}${INTRO}\n`,
      MEME_ALT,
      '\nbetween\n',
      OTHER_ALT,
    ]);
    expect([...urls].sort()).toEqual(
      [MEME_SOURCE, OTHER_SOURCE]
        .map(
          (source) =>
            planRequest(memeOf(source), MemeDrawing.Image, VIEWPORT).url,
        )
        .sort(),
    );
    await ui.unmount();
  });

  test('downloads only the first memes of a desktop message, the rest are their captions', async ($, on) => {
    const urls: string[] = [];
    const lines: LogLine[] = [];
    drawLikeTheEngine(on);
    keepLog(on, lines);
    refusing(on, urls);
    const sources = Array.from(
      { length: PICTURES_PER_MESSAGE + 1 },
      (_, index) => `drake\nA\nB${index}`,
    );
    const urlOf = (source: string): string =>
      planRequest(memeOf(source), MemeDrawing.Image, VIEWPORT).url;
    const downloaded = sources.slice(0, PICTURES_PER_MESSAGE);
    const pastLimit = sources.slice(PICTURES_PER_MESSAGE);

    const ui = await mountMessage(
      $,
      'desktop',
      sources.map(fenceOf).join('\n'),
    );

    expect([...urls].sort()).toEqual(downloaded.map(urlOf).sort());
    expect(await texts(ui.findAll({ type: 'Text' }))).toEqual(
      sources.map((source) =>
        memeAlt(memeOf(source).spec, memeOf(source).captions),
      ),
    );
    expect(lines.map(({ text }) => text)).toEqual(
      expect.arrayContaining(
        pastLimit.map((source) =>
          expect.stringContaining(`${urlOf(source)}: past the`),
        ),
      ),
    );
    await ui.unmount();
  });

  test('logs to the debug log why a desktop meme is its captions, with the URL', async ($, on) => {
    const lines: LogLine[] = [];
    drawLikeTheEngine(on);
    keepLog(on, lines);
    refusing(on, []);

    const ui = await mountMessage($, 'desktop', fenceOf(MEME_SOURCE));

    expect(lines).toEqual([
      {
        to: 'debug',
        text: expect.stringContaining(
          planRequest(memeOf(MEME_SOURCE), MemeDrawing.Image, VIEWPORT).url,
        ),
      },
    ]);
    await ui.unmount();
  });

  test('asks memegen on the desktop for an image sized by the viewport alone', async ($, on) => {
    const urls: string[] = [];
    drawLikeTheEngine(on);
    refusing(on, urls);

    const ui = await mountMessage($, 'desktop', fenceOf(MEME_SOURCE));

    expect(urls).toEqual([
      planRequest(memeOf(MEME_SOURCE), MemeDrawing.Image, VIEWPORT).url,
    ]);
    await ui.unmount();
  });

  for (const surface of ['vscode', 'mobile'] satisfies readonly (
    | 'vscode'
    | 'mobile'
  )[]) {
    test(`downloads nothing on ${surface}, which draws only the captions`, async ($, on) => {
      const urls: string[] = [];
      drawLikeTheEngine(on);
      refusing(on, urls);

      const ui = await mountMessage($, surface, fenceOf(MEME_SOURCE));

      expect(await texts(ui.findAll({ type: 'Text' }))).toEqual([MEME_ALT]);
      expect(urls).toEqual([]);
      await ui.unmount();
    });
  }
});
