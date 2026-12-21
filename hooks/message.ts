import {
  FENCE,
  MEME_LANGUAGE,
  MemeParseKind,
  parseMeme,
  splitMemeFence,
  type ValidMeme,
} from '../lib/fence.ts';

// A reply on a surface without CodeBlock (desktop, VS Code, mobile) comes as
// one markdown text: its meme fences are cut out of it here, so the words
// around each can still go to the engine as markdown.

export enum PartKind {
  Markdown = 'markdown',
  Meme = 'meme',
  Invalid = 'invalid',
}

export interface MarkdownPart {
  readonly kind: PartKind.Markdown;
  readonly text: string;
}

export interface MemePart {
  readonly kind: PartKind.Meme;
  readonly meme: ValidMeme;
}

// A meme fence that names no meme: shown as written, with why.
export interface InvalidPart {
  readonly kind: PartKind.Invalid;
  readonly source: string;
  readonly reason: string;
}

export type MessagePart = MarkdownPart | MemePart | InvalidPart;

const MESSAGE = Object.freeze({
  backtickRun: /`+/g,
  noBackticks: 0,
  // A fence must be longer than any run of backticks inside it.
  longer: 1,
});

const markdownParts = (text: string): readonly MarkdownPart[] =>
  text.length ? [{ kind: PartKind.Markdown, text }] : [];

const memePart = (source: string): MemePart | InvalidPart => {
  const meme = parseMeme(source);
  return meme.kind === MemeParseKind.Valid
    ? { kind: PartKind.Meme, meme }
    : { kind: PartKind.Invalid, source, reason: meme.reason };
};

export const splitMessage = (markdown: string): readonly MessagePart[] => {
  const split = splitMemeFence(markdown);
  if (split === undefined) {
    return markdownParts(markdown);
  }
  return [
    ...markdownParts(split.before),
    memePart(split.source),
    ...splitMessage(split.after),
  ];
};

export const hasMemeFence = (parts: readonly MessagePart[]): boolean =>
  parts.some(({ kind }) => kind !== PartKind.Markdown);

const longestBacktickRun = (source: string): number =>
  Math.max(
    MESSAGE.noBackticks,
    ...Array.from(source.matchAll(MESSAGE.backtickRun), ([run]) => run.length),
  );

// The fence as the model wrote it, for a meme that cannot be drawn and is
// shown as written: a source that holds a fence of its own gets a longer one.
export const fenceOf = (source: string): string => {
  const fence = FENCE.backtick.repeat(
    Math.max(FENCE.minLength, longestBacktickRun(source) + MESSAGE.longer),
  );
  return [`${fence}${MEME_LANGUAGE}`, source, fence].join(FENCE.newline);
};
