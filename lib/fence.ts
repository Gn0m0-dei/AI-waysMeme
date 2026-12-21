import {
  isMemeTemplate,
  MEME_TEMPLATES,
  type MemeTemplate,
  type MemeTemplateSpec,
} from './templates.ts';

// The info string the model puts on the fence: the contract between the skill
// that asks for the block and the hooks that draw it.
export const MEME_LANGUAGE = 'meme';

// Shared with hooks/message.ts, which writes fences back as this reads them.
export const FENCE = Object.freeze({
  newline: '\n',
  backtick: '`',
  // CommonMark's shortest code fence.
  minLength: 3,
  leadingBackticks: /^`+/,
  infoWordBreak: /\s+/,
  captionSeparator: ' / ',
  // Before the first line, so the scan starts with nothing skipped.
  nothingSkipped: -1,
  reason: Object.freeze({
    empty: 'empty meme block',
    unknownTemplate: (id: string): string => `unknown template "${id}"`,
    captionCount: (id: MemeTemplate, expected: number, got: number): string =>
      `${id} takes ${expected} captions, got ${got}`,
  }),
});

export enum MemeParseKind {
  Valid = 'valid',
  Invalid = 'invalid',
}

export interface ValidMeme {
  readonly kind: MemeParseKind.Valid;
  readonly spec: MemeTemplateSpec;
  readonly captions: readonly string[];
}

export interface InvalidMeme {
  readonly kind: MemeParseKind.Invalid;
  readonly reason: string;
}

export type MemeParse = ValidMeme | InvalidMeme;

export interface FenceSplit {
  readonly before: string;
  readonly source: string;
  readonly after: string;
}

interface Fence {
  readonly length: number;
  readonly info: string;
  readonly language: string;
}

interface FenceBounds {
  readonly open: number;
  readonly close: number;
}

const invalid = (reason: string): InvalidMeme => ({
  kind: MemeParseKind.Invalid,
  reason,
});

const meaningfulLines = (source: string): readonly string[] =>
  source
    .split(FENCE.newline)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

export const parseMeme = (source: string): MemeParse => {
  const [id, ...captions] = meaningfulLines(source);
  if (id === undefined) {
    return invalid(FENCE.reason.empty);
  }
  if (!isMemeTemplate(id)) {
    return invalid(FENCE.reason.unknownTemplate(id));
  }
  const spec = MEME_TEMPLATES[id];
  if (captions.length !== spec.captions.length) {
    return invalid(
      FENCE.reason.captionCount(id, spec.captions.length, captions.length),
    );
  }
  return { kind: MemeParseKind.Valid, spec, captions };
};

// The language is read as the terminal's CodeBlock hook reads it, the first
// word of the info string lower-cased, so both surfaces agree on what a meme
// fence is. A backtick fence's info string cannot hold a backtick: such a line
// is inline code, and taking it for a fence would swallow the rest of the
// message.
// forge: only column-0 backtick fences; add tildes and 1–3 space indents if the model ever writes them
const readFence = (line: string): Fence | undefined => {
  const rest = line.replace(FENCE.leadingBackticks, '');
  const length = line.length - rest.length;
  if (length < FENCE.minLength || rest.includes(FENCE.backtick)) {
    return undefined;
  }
  const info = rest.trim();
  const [language = ''] = info.split(FENCE.infoWordBreak);
  return { length, info, language: language.toLowerCase() };
};

const closes = (line: string, opening: Fence): boolean => {
  const fence = readFence(line);
  return (
    fence !== undefined && !fence.info.length && fence.length >= opening.length
  );
};

const findClose = (
  lines: readonly string[],
  open: number,
  opening: Fence,
): number | undefined => {
  const offset = lines
    .slice(open + 1)
    .findIndex((line) => closes(line, opening));
  return offset < 0 ? undefined : open + 1 + offset;
};

// Fences of other languages are skipped whole, so a meme fence quoted inside
// one is not taken for the answer. An unclosed fence runs to the end of the
// message, as in markdown, so nothing after it can open a meme fence.
const findMemeFence = (lines: readonly string[]): FenceBounds | undefined => {
  let skipThrough: number = FENCE.nothingSkipped;
  for (const [open, line] of lines.entries()) {
    const opening = open > skipThrough ? readFence(line) : undefined;
    if (opening === undefined) {
      continue;
    }
    const close = findClose(lines, open, opening);
    if (close === undefined) {
      return undefined;
    }
    if (opening.language === MEME_LANGUAGE) {
      return { open, close };
    }
    skipThrough = close;
  }
  return undefined;
};

const unlessBlank = (text: string): string => (text.trim().length ? text : '');

// Before and after are drawn separately around the meme, so one that holds
// only whitespace comes back empty.
export const splitMemeFence = (markdown: string): FenceSplit | undefined => {
  const lines = markdown.split(FENCE.newline);
  const bounds = findMemeFence(lines);
  if (bounds === undefined) {
    return undefined;
  }
  return {
    before: unlessBlank(
      lines
        .slice(0, bounds.open)
        .map((line) => `${line}${FENCE.newline}`)
        .join(''),
    ),
    source: lines.slice(bounds.open + 1, bounds.close).join(FENCE.newline),
    after: unlessBlank(
      lines
        .slice(bounds.close + 1)
        .map((line) => `${FENCE.newline}${line}`)
        .join(''),
    ),
  };
};

export const memeAlt = (
  spec: MemeTemplateSpec,
  captions: readonly string[],
): string => `${spec.name}: ${captions.join(FENCE.captionSeparator)}`;
