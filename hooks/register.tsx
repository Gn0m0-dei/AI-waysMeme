// claude plugin validate types the module's files without the project's
// tsconfig: this brings the base64 declarations into what it checks.
/// <reference path="../lib/base64.d.ts" />
import type {
  EngineInterface,
  Register,
  RenderElement,
  RenderSurface,
  RenderViewport,
} from 'claude-code';

import {
  EnvironmentVariable,
  TerminalVariable,
  type VariableName,
} from '../lib/environment.ts';
import {
  type MEME_LANGUAGE,
  MemeParseKind,
  memeAlt,
  parseMeme,
  type ValidMeme,
} from '../lib/fence.ts';
import { type CellSize, type Room, readCellShape } from '../lib/fit.ts';
import {
  chooseDrawing,
  MemeDrawing,
  type ReadVariable,
  readIdentity,
} from '../lib/graphics.ts';
import { reasonOf } from './failure.ts';
import { readBytes, type StreamBytes } from './fetch-bytes.ts';
import {
  drawColumn,
  drawPortableScene,
  drawTerminalScene,
  drawWithReason,
  type PortableElements,
  type PortableScene,
} from './meme-view.tsx';
import {
  fenceOf,
  hasMemeFence,
  type InvalidPart,
  type MarkdownPart,
  type MessagePart,
  PartKind,
  splitMessage,
} from './message.ts';
import {
  type Attempt,
  type FallbackScene,
  fallbackScene,
  type MemeScene,
  planRequest,
  type RequestOf,
  type Settle,
  settler,
  textScene,
  toScene,
  WAITING_SCENE,
} from './scene.ts';

// The terminal draws a meme where its fence stands, as a CodeBlock; the other
// surfaces have no CodeBlock, so there the reply's markdown is cut around it.
// On the terminal the reply itself is left alone: drawing the meme there too
// would draw it twice.

type RemoteSurface = Exclude<RenderSurface, 'terminal'>;

type Spelled<V extends VariableName> = `${V}`;

type RemoteAttempt = (meme: ValidMeme) => Promise<Attempt<PortableScene>>;

// A meme part whose download is done, ready to draw.
interface ReadyMeme {
  readonly kind: PartKind.Meme;
  readonly attempt: Attempt<PortableScene>;
}

type ReadyPart = MarkdownPart | InvalidPart | ReadyMeme;

type ReadyOf<K extends PartKind> = Extract<ReadyPart, { readonly kind: K }>;

interface Reply {
  readonly elements: PortableElements;
  readonly drawMarkdown: (text: string) => Promise<RenderElement>;
  readonly settle: Settle;
}

type PartDrawer<K extends PartKind> = (
  reply: Reply,
  part: ReadyOf<K>,
) => Promise<RenderElement>;

const LAYOUT = Object.freeze({
  // Without a viewport, the smallest terminal anyone runs: a meme fitted to it
  // overflows no larger one.
  unmeasured: Object.freeze({ columns: 80, rows: 24 }),
  // A CodeBlock is drawn in the reply's body, past the assistant bullet's
  // indent, so it has that many columns fewer than the viewport.
  replyIndent: 2,
  // A meme-mode reply is one meme. Past a few the message's 2 MiB of Images
  // turns the rest into captions anyway, but only once every download and its
  // base64 copy are held at once: a reply of thousands of fences would hold
  // gigabytes. The memes past these are their captions, with no download.
  picturesPerMessage: 4,
  // The reply's bullet goes to one call down the chain.
  bulletCalls: 1,
  reason: Object.freeze({
    pastPictures: (limit: number): string =>
      `past the ${limit} memes of a message that are downloaded`,
  }),
});

// VS Code and the mobile apps draw an Image's alt and never its picture, so a
// download there would be for nothing.
const SHOWS_PICTURES: Readonly<Record<RemoteSurface, boolean>> = Object.freeze({
  desktop: true,
  vscode: false,
  mobile: false,
});

// $.env.get takes a literal name and nothing else (claude plugin validate
// refuses an enum member or a variable), so each name is spelled once more
// here, held to its enum member by `satisfies`.
const environmentOf = ($: EngineInterface): ReadVariable => {
  const readers: Readonly<
    Record<VariableName, () => Promise<string | undefined>>
  > = {
    [EnvironmentVariable.CellShape]: () =>
      $.env.get(
        'AIWAYSMEME_CELL' satisfies Spelled<EnvironmentVariable.CellShape>,
      ),
    [EnvironmentVariable.Graphics]: () =>
      $.env.get(
        'AIWAYSMEME_GRAPHICS' satisfies Spelled<EnvironmentVariable.Graphics>,
      ),
    [TerminalVariable.TermProgram]: () =>
      $.env.get('TERM_PROGRAM' satisfies Spelled<TerminalVariable.TermProgram>),
    [TerminalVariable.TermProgramVersion]: () =>
      $.env.get(
        'TERM_PROGRAM_VERSION' satisfies Spelled<TerminalVariable.TermProgramVersion>,
      ),
    [TerminalVariable.Term]: () =>
      $.env.get('TERM' satisfies Spelled<TerminalVariable.Term>),
    [TerminalVariable.Tmux]: () =>
      $.env.get('TMUX' satisfies Spelled<TerminalVariable.Tmux>),
    [TerminalVariable.Nvim]: () =>
      $.env.get('NVIM' satisfies Spelled<TerminalVariable.Nvim>),
    [TerminalVariable.InsideEmacs]: () =>
      $.env.get('INSIDE_EMACS' satisfies Spelled<TerminalVariable.InsideEmacs>),
    [TerminalVariable.Sty]: () =>
      $.env.get('STY' satisfies Spelled<TerminalVariable.Sty>),
    [TerminalVariable.Zellij]: () =>
      $.env.get('ZELLIJ' satisfies Spelled<TerminalVariable.Zellij>),
  };
  return (name) => readers[name]();
};

const streamOf =
  ($: EngineInterface): StreamBytes =>
  (url, init, options) =>
    $.http.stream(url, init, options);

const readCell = async ($: EngineInterface): Promise<CellSize | undefined> =>
  (await $.state.get({ plugin: 'engine', key: 'cellPixels' })).value;

// A hook that throws leaves the fence as source: the captions say more.
const attemptOrCaptions = <S extends MemeScene>(
  attempt: Promise<Attempt<S>>,
  { spec, captions }: ValidMeme,
): Promise<Attempt<S | FallbackScene>> =>
  attempt.catch((error: unknown) => ({
    subject: spec.id,
    scene: fallbackScene(memeAlt(spec, captions), reasonOf(error)),
  }));

// The reply shows a failed meme as its captions alone; the debug log keeps
// why.
const debugLog =
  ($: EngineInterface) =>
  (line: string): void =>
    $.ui.log(line, { to: 'debug' });

// What a meme fence on the terminal may fill: the viewport less the indent.
const replyBody = ({ columns, rows }: Room): Room => ({
  columns: columns - LAYOUT.replyIndent,
  rows,
});

const terminalAttempt = async (
  $: EngineInterface,
  viewport: RenderViewport | undefined,
  meme: ValidMeme,
): Promise<Attempt<MemeScene>> => {
  const read = environmentOf($);
  const [identity, cellShape, cell] = await Promise.all([
    readIdentity(read),
    read(EnvironmentVariable.CellShape),
    readCell($),
  ]);
  const request = planRequest(
    meme,
    chooseDrawing(identity, viewport?.isFullscreen ?? false),
    replyBody(viewport ?? LAYOUT.unmeasured),
    cell,
    readCellShape(cellShape),
  );
  return {
    subject: request.url,
    scene: toScene(request, await readBytes(streamOf($), request.url)),
  };
};

// `takesPicture` is asked before the download, so in fence order.
const pictureScene = async (
  $: EngineInterface,
  request: RequestOf<MemeDrawing.Image>,
  takesPicture: () => boolean,
): Promise<PortableScene> =>
  takesPicture()
    ? toScene(request, await readBytes(streamOf($), request.url))
    : fallbackScene(
        request.alt,
        LAYOUT.reason.pastPictures(LAYOUT.picturesPerMessage),
      );

// A remote surface's viewport counts cells of its code font, whose pixels it
// does not say: the image box is fitted to the room alone.
const remoteAttempt = async (
  $: EngineInterface,
  surface: RemoteSurface,
  viewport: RenderViewport | undefined,
  meme: ValidMeme,
  takesPicture: () => boolean,
): Promise<Attempt<PortableScene>> => {
  const request = planRequest(
    meme,
    MemeDrawing.Image,
    viewport ?? LAYOUT.unmeasured,
  );
  return {
    subject: request.url,
    scene: SHOWS_PICTURES[surface]
      ? await pictureScene($, request, takesPicture)
      : textScene(request.alt),
  };
};

const readyPart = async (
  part: MessagePart,
  attempt: RemoteAttempt,
): Promise<ReadyPart> =>
  part.kind === PartKind.Meme
    ? { kind: PartKind.Meme, attempt: await attempt(part.meme) }
    : part;

// True at its first `count` calls alone.
const firstCalls = (count: number): (() => boolean) => {
  let calls = 0;
  return () => calls++ < count;
};

const PART_DRAWERS: { readonly [K in PartKind]: PartDrawer<K> } = Object.freeze(
  {
    [PartKind.Markdown]: (
      { drawMarkdown }: Reply,
      { text }: ReadyOf<PartKind.Markdown>,
    ): Promise<RenderElement> => drawMarkdown(text),
    [PartKind.Invalid]: async (
      { elements, drawMarkdown }: Reply,
      { source, reason }: ReadyOf<PartKind.Invalid>,
    ): Promise<RenderElement> =>
      drawWithReason(elements, await drawMarkdown(fenceOf(source)), reason),
    [PartKind.Meme]: (
      { elements, settle }: Reply,
      { attempt }: ReadyOf<PartKind.Meme>,
    ): Promise<RenderElement> =>
      Promise.resolve(drawPortableScene(elements, settle(attempt))),
  },
);

const drawPart = <K extends PartKind>(
  reply: Reply,
  part: ReadyOf<K> & { readonly kind: K },
): Promise<RenderElement> => PART_DRAWERS[part.kind](reply, part);

// One call down the chain at a time, in reply order: a hook beneath sees the
// parts as the reply reads them, and the first call made is the one that
// carries the reply's bullet.
const drawParts = async (
  reply: Reply,
  parts: readonly ReadyPart[],
): Promise<readonly RenderElement[]> => {
  const drawn: RenderElement[] = [];
  for (const part of parts) {
    drawn.push(await drawPart(reply, part));
  }
  return drawn;
};

export const register: Register = (on) => {
  on(
    'ui.render',
    {
      component: 'CodeBlock',
      surface: 'terminal',
      // A literal, so claude plugin validate lists which fences are hooked.
      props: { language: 'meme' satisfies typeof MEME_LANGUAGE },
    },
    async ($, e, next) => {
      const elements = $.ui.resolve(e);
      if (!e.props.isClosed) {
        return drawTerminalScene(elements, WAITING_SCENE);
      }
      const meme = parseMeme(e.props.source);
      if (meme.kind === MemeParseKind.Invalid) {
        return drawWithReason(elements, await next(e), meme.reason);
      }
      return drawTerminalScene(
        elements,
        settler(debugLog($))(
          await attemptOrCaptions(terminalAttempt($, e.viewport, meme), meme),
        ),
      );
    },
  );

  on(
    'ui.render',
    {
      component: 'AssistantMessage',
      surface: ['desktop', 'vscode', 'mobile'],
    },
    // Cutting the markdown loses what crosses a fence: a reference-style link
    // defined on the other side of a meme, or an ordered list's numbering,
    // which starts over after it. Accepted: the meme stands between them.
    async ($, e, next) => {
      const parts = splitMessage(e.props.text);
      if (!hasMemeFence(parts)) {
        return next(e);
      }
      // The downloads all at once, before the first call down the chain.
      const takesPicture = firstCalls(LAYOUT.picturesPerMessage);
      const ready = await Promise.all(
        parts.map((part) =>
          readyPart(part, (meme) =>
            attemptOrCaptions(
              remoteAttempt($, e.surface, e.viewport, meme, takesPicture),
              meme,
            ),
          ),
        ),
      );
      const isFirstCall = firstCalls(LAYOUT.bulletCalls);
      const reply: Reply = {
        elements: $.ui.resolve(e),
        // The bullet goes to the first words drawn: a reply of memes alone,
        // which makes no call down the chain, has none.
        drawMarkdown: (text) =>
          next({
            ...e,
            props: {
              ...e.props,
              text,
              isFirstOfReply: e.props.isFirstOfReply && isFirstCall(),
            },
          }),
        // Drawn in fence order, so the message's Image budget is spent in it.
        settle: settler(debugLog($)),
      };
      return drawColumn(reply.elements, await drawParts(reply, ready));
    },
  );
};
