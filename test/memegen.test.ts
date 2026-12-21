import { describe, expect, test } from 'claude-code/testing';

import { buildImageUrl, escapeCaption } from '../lib/memegen.ts';
import { MemeTemplate } from '../lib/templates.ts';

const WIDTH = 100;
const GRU_PATH = '/images/gru/';
const IMAGE_EXTENSION = '.png';

// Each one a way a caption could climb out of /images/<template>/ or end the
// path early: dot segments, their percent forms, both slashes, the query and
// fragment marks, and the whitespace the URL parser strips from the middle.
const NASTY_CAPTIONS: readonly string[] = [
  '.',
  '..',
  '%2e%2e',
  '.%2E',
  '\\',
  '/',
  '?',
  '#',
  '\t',
  '.\t.',
  '.\n.',
  '.\r.',
  '..\\..',
  'a\\..\\..',
  '../..',
  'ünïcødé ☃ 😀',
  ' .. ',
];

// The caption segments between the template and the extension.
const captionSegments = (url: string): readonly string[] => {
  const { pathname } = new URL(url);
  return pathname
    .slice(GRU_PATH.length, pathname.length - IMAGE_EXTENSION.length)
    .split('/');
};

describe('escapeCaption', () => {
  test('escapes memegen path characters in the right order', () => {
    expect(escapeCaption('a_b')).toBe('a__b');
    expect(escapeCaption('a-b')).toBe('a--b');
    expect(escapeCaption('hello world')).toBe('hello_world');
    expect(escapeCaption('why?')).toBe('why~q');
    expect(escapeCaption('100% #win a/b')).toBe('100~p_~hwin_a~sb');
  });

  test('renders an empty caption as a blank slot', () => {
    expect(escapeCaption('   ')).toBe('_');
  });

  test("writes a backslash as memegen's escape for it", () => {
    expect(escapeCaption('a\\b')).toBe('a~bb');
  });

  test("writes a line break as memegen's and a tab as a space", () => {
    expect(escapeCaption('a\nb\r\nc\rd')).toBe('a~nb~nc~nd');
    expect(escapeCaption('a\tb')).toBe('a_b');
  });

  test('keeps a caption of dots from being a dot segment', () => {
    expect(escapeCaption('.')).toBe('._');
    expect(escapeCaption('..')).toBe('.._');
    expect(escapeCaption('...')).toBe('...');
  });
});

describe('buildImageUrl', () => {
  test('asks memegen for the width it is given', () => {
    expect(buildImageUrl(MemeTemplate.Drake, ['A', 'B'], 800)).toBe(
      'https://api.memegen.link/images/drake/A/B.png?width=800',
    );
  });

  test('asks for the native size when no width is given', () => {
    expect(buildImageUrl(MemeTemplate.Drake, ['A', 'B'])).toBe(
      'https://api.memegen.link/images/drake/A/B.png',
    );
  });

  test('escapes every caption in the path', () => {
    expect(buildImageUrl(MemeTemplate.Drake, ['no way', 'why?'])).toBe(
      'https://api.memegen.link/images/drake/no_way/why~q.png',
    );
  });

  test('requests the blank template when there are no captions', () => {
    expect(buildImageUrl(MemeTemplate.Drake, [])).toBe(
      'https://api.memegen.link/images/drake.png',
    );
  });

  test('keeps dot segments from climbing out of the template', () => {
    const captions = ['..', '..', 'templates', 'x'];
    const url = buildImageUrl(MemeTemplate.GrusPlan, captions, WIDTH);

    expect(new URL(url).pathname.startsWith(GRU_PATH)).toBe(true);
    expect(captionSegments(url)).toHaveLength(captions.length);
  });

  test('keeps backslashes from climbing out of the template', () => {
    const captions = ['a\\..\\..', 'b'];
    const url = buildImageUrl(MemeTemplate.GrusPlan, captions, WIDTH);

    expect(new URL(url).pathname.startsWith(GRU_PATH)).toBe(true);
    expect(captionSegments(url)).toHaveLength(captions.length);
  });

  for (const caption of NASTY_CAPTIONS) {
    test(`keeps ${JSON.stringify(caption)} to one segment in every place`, () => {
      const captions = [caption, caption, caption, caption];
      const url = new URL(
        buildImageUrl(MemeTemplate.GrusPlan, captions, WIDTH),
      );

      expect(url.pathname.startsWith(GRU_PATH)).toBe(true);
      expect(url.pathname.endsWith(IMAGE_EXTENSION)).toBe(true);
      expect(captionSegments(url.href)).toHaveLength(captions.length);
      expect(url.search).toBe(`?width=${WIDTH}`);
      expect(url.hash).toBe('');
    });
  }
});
