import { describe, expect, test } from 'claude-code/testing';

import {
  fenceOf,
  hasMemeFence,
  PartKind,
  splitMessage,
} from '../hooks/message.ts';
import { memeOf } from './fixtures.ts';

const MEME_SOURCE = 'drake\nA\nB';
const OTHER_SOURCE = 'fine\nthe whole build is red\nthis is fine';
const UNKNOWN_SOURCE = 'nope\nA\nB';
const UNKNOWN_REASON = 'unknown template "nope"';
const FENCED_SOURCE = 'nope\n```\nA\n````';

describe('splitMessage', () => {
  test('keeps a message without a meme fence as one part of markdown', () => {
    const text = 'Plain words.\n```ts\nconst a = 1;\n```';

    expect(splitMessage(text)).toEqual([{ kind: PartKind.Markdown, text }]);
  });

  test('cuts the markdown around a meme fence', () => {
    expect(splitMessage(`Intro\n${fenceOf(MEME_SOURCE)}\nOutro`)).toEqual([
      { kind: PartKind.Markdown, text: 'Intro\n' },
      { kind: PartKind.Meme, meme: memeOf(MEME_SOURCE) },
      { kind: PartKind.Markdown, text: '\nOutro' },
    ]);
  });

  test('cuts a message written with CRLF line endings', () => {
    expect(
      splitMessage('Intro\r\n```meme\r\ndrake\r\nA\r\nB\r\n```\r\nOutro'),
    ).toEqual([
      { kind: PartKind.Markdown, text: 'Intro\r\n' },
      { kind: PartKind.Meme, meme: memeOf(MEME_SOURCE) },
      { kind: PartKind.Markdown, text: '\nOutro' },
    ]);
  });

  test('keeps a fence that names no meme as written, with why', () => {
    expect(splitMessage(fenceOf(UNKNOWN_SOURCE))).toEqual([
      {
        kind: PartKind.Invalid,
        source: UNKNOWN_SOURCE,
        reason: UNKNOWN_REASON,
      },
    ]);
  });

  test('leaves no markdown part where only blank lines stood', () => {
    expect(splitMessage(`\n${fenceOf(MEME_SOURCE)}\n\n`)).toEqual([
      { kind: PartKind.Meme, meme: memeOf(MEME_SOURCE) },
    ]);
  });

  test('finds every meme fence in the message', () => {
    expect(
      splitMessage(
        `${fenceOf(MEME_SOURCE)}\nbetween\n${fenceOf(OTHER_SOURCE)}`,
      ),
    ).toEqual([
      { kind: PartKind.Meme, meme: memeOf(MEME_SOURCE) },
      { kind: PartKind.Markdown, text: '\nbetween\n' },
      { kind: PartKind.Meme, meme: memeOf(OTHER_SOURCE) },
    ]);
  });

  test('has no parts for an empty message', () => {
    expect(splitMessage('')).toEqual([]);
  });
});

describe('hasMemeFence', () => {
  test('is false for a message of markdown alone', () => {
    expect(hasMemeFence(splitMessage('Plain words.'))).toBe(false);
  });

  test('is true for a meme, and for a fence that names no meme', () => {
    expect(hasMemeFence(splitMessage(fenceOf(MEME_SOURCE)))).toBe(true);
    expect(hasMemeFence(splitMessage(fenceOf(UNKNOWN_SOURCE)))).toBe(true);
  });
});

describe('fenceOf', () => {
  test('writes a meme source back as the fence the model wrote', () => {
    expect(fenceOf(MEME_SOURCE)).toBe('```meme\ndrake\nA\nB\n```');
  });

  test('gives a fence splitMessage reads back to the same source', () => {
    expect(splitMessage(fenceOf(UNKNOWN_SOURCE))).toEqual([
      {
        kind: PartKind.Invalid,
        source: UNKNOWN_SOURCE,
        reason: UNKNOWN_REASON,
      },
    ]);
  });

  test('fences a source that holds backticks with a longer run of them', () => {
    expect(fenceOf(FENCED_SOURCE)).toBe(
      `\`\`\`\`\`meme\n${FENCED_SOURCE}\n\`\`\`\`\``,
    );
    expect(splitMessage(fenceOf(FENCED_SOURCE))).toEqual([
      {
        kind: PartKind.Invalid,
        source: FENCED_SOURCE,
        reason: UNKNOWN_REASON,
      },
    ]);
  });
});
