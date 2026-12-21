import { describe, expect, test } from 'claude-code/testing';

import {
  MemeParseKind,
  memeAlt,
  parseMeme,
  splitMemeFence,
} from '../lib/fence.ts';
import { MEME_TEMPLATES, MemeTemplate } from '../lib/templates.ts';

const DRAKE = MEME_TEMPLATES[MemeTemplate.Drake];

describe('parseMeme', () => {
  test('reads the template id and one caption per line', () => {
    expect(parseMeme('drake\nA\nB')).toEqual({
      kind: MemeParseKind.Valid,
      spec: DRAKE,
      captions: ['A', 'B'],
    });
  });

  test('trims every line and drops the blank ones', () => {
    expect(parseMeme('\n  drake \n\n A \nB  \n')).toEqual({
      kind: MemeParseKind.Valid,
      spec: DRAKE,
      captions: ['A', 'B'],
    });
  });

  test('reads a block written with CRLF line endings', () => {
    expect(parseMeme('drake\r\nA\r\nB\r\n')).toEqual({
      kind: MemeParseKind.Valid,
      spec: DRAKE,
      captions: ['A', 'B'],
    });
  });

  test('rejects a template that is not in the catalogue', () => {
    expect(parseMeme('nope\nA')).toEqual({
      kind: MemeParseKind.Invalid,
      reason: 'unknown template "nope"',
    });
  });

  test('rejects a caption count the template does not take', () => {
    expect(parseMeme('drake\nA')).toEqual({
      kind: MemeParseKind.Invalid,
      reason: 'drake takes 2 captions, got 1',
    });
  });

  test('rejects a block with nothing but whitespace', () => {
    expect(parseMeme('   \n')).toEqual({
      kind: MemeParseKind.Invalid,
      reason: 'empty meme block',
    });
  });
});

describe('splitMemeFence', () => {
  test('before keeps the newline ending its last line, after keeps the newline ending the closing fence, source has neither', () => {
    expect(splitMemeFence('Intro\n```meme\ndrake\nA\nB\n```\nOutro')).toEqual({
      before: 'Intro\n',
      source: 'drake\nA\nB',
      after: '\nOutro',
    });
  });

  test('leaves before and after empty when the fence is the whole message', () => {
    expect(splitMemeFence('```meme\ndrake\nA\nB\n```')).toEqual({
      before: '',
      source: 'drake\nA\nB',
      after: '',
    });
  });

  test('empties a before or an after that holds only whitespace', () => {
    expect(splitMemeFence('\n  \n```meme\ndrake\nA\nB\n```\n')).toEqual({
      before: '',
      source: 'drake\nA\nB',
      after: '',
    });
  });

  test('recognises fence lines written with CRLF line endings', () => {
    const split = splitMemeFence(
      'Intro\r\n```meme\r\ndrake\r\nA\r\nB\r\n```\r\n',
    );
    expect(split).toEqual({
      before: 'Intro\r\n',
      source: 'drake\r\nA\r\nB\r',
      after: '',
    });
    expect(parseMeme(split?.source ?? '')).toEqual({
      kind: MemeParseKind.Valid,
      spec: DRAKE,
      captions: ['A', 'B'],
    });
  });

  test('reads the language case-insensitively, as the terminal does', () => {
    expect(splitMemeFence('```Meme\ndrake\nA\nB\n```')).toEqual({
      before: '',
      source: 'drake\nA\nB',
      after: '',
    });
  });

  test('takes the first word of the info string as the language, as the terminal does', () => {
    const split = splitMemeFence('```meme drake\nA\nB\n```');
    expect(split).toEqual({ before: '', source: 'A\nB', after: '' });
    expect(parseMeme(split?.source ?? '')).toEqual({
      kind: MemeParseKind.Invalid,
      reason: 'unknown template "A"',
    });
  });

  test('accepts trailing spaces and a longer closing fence', () => {
    expect(splitMemeFence('```meme  \ndrake\nA\nB\n`````  ')).toEqual({
      before: '',
      source: 'drake\nA\nB',
      after: '',
    });
  });

  test('takes the first meme fence and leaves the second in after', () => {
    expect(
      splitMemeFence('```meme\ndrake\nA\nB\n```\n```meme\nfine\nC\nD\n```'),
    ).toEqual({
      before: '',
      source: 'drake\nA\nB',
      after: '\n```meme\nfine\nC\nD\n```',
    });
  });

  test('finds nothing in a markdown whose only fence is another language', () => {
    expect(splitMemeFence('Look:\n```ts\nconst a = 1;\n```\nDone')).toBe(
      undefined,
    );
  });

  test('finds nothing when the meme fence is never closed', () => {
    expect(splitMemeFence('Intro\n```meme\ndrake\nA\nB')).toBe(undefined);
  });

  test('does not close the meme fence on a shorter backtick fence', () => {
    expect(splitMemeFence('````meme\ndrake\nA\nB\n```')).toBe(undefined);
  });

  test('keeps a fence of another language before the meme fence in before', () => {
    expect(
      splitMemeFence('```ts\nconst a = 1;\n```\n```meme\ndrake\nA\nB\n```'),
    ).toEqual({
      before: '```ts\nconst a = 1;\n```\n',
      source: 'drake\nA\nB',
      after: '',
    });
  });

  test('ignores a meme fence nested inside another fence', () => {
    expect(
      splitMemeFence('````markdown\n```meme\ndrake\nA\nB\n```\n````'),
    ).toBe(undefined);
  });

  test('does not take a line of inline code for a fence', () => {
    expect(
      splitMemeFence('```npm i```\n```meme\ndrake\nA\nB\n```\nOutro'),
    ).toEqual({
      before: '```npm i```\n',
      source: 'drake\nA\nB',
      after: '\nOutro',
    });
  });

  test('ignores an indented meme fence', () => {
    expect(splitMemeFence('- item\n  ```meme\n  drake\n  A\n  B\n  ```')).toBe(
      undefined,
    );
  });
});

describe('memeAlt', () => {
  test('names the template and joins the captions', () => {
    expect(memeAlt(DRAKE, ['A', 'B'])).toBe('Drakeposting: A / B');
  });
});
