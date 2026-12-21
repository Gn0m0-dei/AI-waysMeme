import type { MemeTemplate } from './templates.ts';

// memegen.link needs no account, no API key and no scraping: the image is the
// URL.
const IMAGE_ENDPOINT = 'https://api.memegen.link/images';
const IMAGE_EXTENSION = '.png';
const WIDTH_PARAMETER = 'width';
const BLANK_CAPTION = '_';
// memegen's space: a caption of dots plus one reads the same and is no longer
// a dot segment.
const SPACE = '_';
// What the URL parser resolves away, taking the segment before it along. A
// percent form ('%2e') cannot reach this check: '%' is escaped to '~p'.
const DOT_SEGMENTS: ReadonlySet<string> = new Set(['.', '..']);

// Order matters: underscores double before spaces become underscores, hyphens
// double before anything else introduces one, and a tab becomes a space
// before spaces are escaped. The URL parser drops tabs and line breaks from
// the middle of a URL and reads a backslash as a slash, so none of them may
// reach it: each would let a caption leave its own segment.
const ESCAPE_RULES: readonly (readonly [RegExp, string])[] = [
  [/_/g, '__'],
  [/-/g, '--'],
  [/\r\n|\r|\n/g, '~n'],
  [/\t/g, ' '],
  [/ /g, '_'],
  [/\?/g, '~q'],
  [/%/g, '~p'],
  [/#/g, '~h'],
  [/\//g, '~s'],
  [/\\/g, '~b'],
  [/"/g, "''"],
];

const outOfDotSegment = (escaped: string): string =>
  DOT_SEGMENTS.has(escaped) ? `${escaped}${SPACE}` : escaped;

// One caption, one path segment: nothing in it may end the segment, the
// path, or climb out of /images/<template>/.
export const escapeCaption = (caption: string): string => {
  const trimmed = caption.trim();
  if (!trimmed.length) {
    return BLANK_CAPTION;
  }
  return outOfDotSegment(
    ESCAPE_RULES.reduce(
      (value, [pattern, replacement]) => value.replace(pattern, replacement),
      trimmed,
    ),
  );
};

// Without a width memegen serves the template at its native size.
export const buildImageUrl = (
  template: MemeTemplate,
  captions: readonly string[],
  width?: number,
): string => {
  const path = captions.length
    ? `${template}/${captions.map(escapeCaption).join('/')}`
    : template;
  const url = new URL(`${IMAGE_ENDPOINT}/${path}${IMAGE_EXTENSION}`);
  if (width !== undefined) {
    url.searchParams.set(WIDTH_PARAMETER, String(width));
  }
  return url.toString();
};
