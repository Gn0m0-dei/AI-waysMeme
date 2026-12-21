// Usage: node --experimental-transform-types scripts/check-skill.ts
//
// The skill's catalogue table and its list of what each picture shows are what
// the model reads to pick a template, and lib/templates.ts is what the mod
// draws: if they drift, the model asks for ids the mod refuses, picks by a
// meaning the code no longer states, or never hears of a template at all.
// Every meme block the skill and the commands show the model must parse as
// well, and be one the mod finds at all: an indented, listed, quoted,
// tilde-fenced or unclosed block teaches a format it never draws.
//
// A script and not a test: `claude plugin test` runs tests where no file can
// be read, and this check is about files.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { MemeParseKind, parseMeme, splitMemeFence } from '../lib/fence.ts';
import { listTemplates, type MemeTemplateSpec } from '../lib/templates.ts';

interface CatalogueRow {
  readonly id: string;
  readonly captions: number;
  readonly meaning: string;
  readonly slots: string;
}

// One column of a catalogue row held against lib/templates.ts.
interface ColumnCheck {
  readonly matches: (spec: MemeTemplateSpec, row: CatalogueRow) => boolean;
  readonly problem: (spec: MemeTemplateSpec, row: CatalogueRow) => string;
}

interface Document {
  readonly path: string;
  readonly text: string;
}

const CHECK = Object.freeze({
  root: join(import.meta.dirname, '..'),
  skill: join('skills', 'aiwaysmeme', 'SKILL.md'),
  commands: 'commands',
  markdown: '.md',
  // | `drake` | 2 | meaning | slot / slot |: the row format the table keeps.
  row: /^\| `(?<id>[^`]+)` \| (?<captions>\d+) \| (?<meaning>[^|\n]*?) \| (?<slots>[^|\n]*?) \|[ \t]*$/gm,
  slotSeparator: ' / ',
  // - `drake`: what the picture shows: the line format the picture list keeps.
  picture: /^- `(?<id>[^`]+)`: /gm,
  // Any line that opens a meme fence, however it is indented, listed, quoted
  // or fenced: more of these than blocks the mod finds is a block it misses.
  memeOpening:
    /^[ \t]*(?:(?:[-*+>]|\d+[.)])[ \t]*)*(?:`{3,}|~{3,})[ \t]*meme\b/gim,
  exactlyOnce: 1,
});

const PROBLEM = Object.freeze({
  documented: (id: string, times: number): string =>
    `${CHECK.skill}: \`${id}\` is in the table ${times} times, not once, as | \`id\` | N | meaning | slots |`,
  captions: (id: string, expected: number, got: number): string =>
    `${CHECK.skill}: \`${id}\` takes ${expected} captions, the table says ${got}`,
  meaning: (id: string, expected: string, got: string): string =>
    `${CHECK.skill}: \`${id}\` is used for "${got}" in the table, lib/templates.ts says "${expected}"`,
  slots: (id: string, expected: string, got: string): string =>
    `${CHECK.skill}: \`${id}\` has the slots "${got}" in the table, lib/templates.ts says "${expected}"`,
  unknown: (id: string): string =>
    `${CHECK.skill}: \`${id}\` is in the table but not in lib/templates.ts`,
  pictured: (id: string, times: number): string =>
    `${CHECK.skill}: \`${id}\` is in the picture list ${times} times, not once, as - \`id\`: what it shows`,
  unknownPicture: (id: string): string =>
    `${CHECK.skill}: \`${id}\` is in the picture list but not in lib/templates.ts`,
  unparsed: (path: string, reason: string): string =>
    `${path}: a meme block does not parse: ${reason}`,
  unfound: (path: string, openings: number, found: number): string =>
    `${path}: ${openings} lines open a meme fence, the mod finds ${found}: one is indented, listed, quoted, fenced with tildes, unclosed or inside another fence`,
  rowPattern: 'the catalogue row pattern matched without all of its columns',
  picturePattern: 'the picture line pattern matched without its id',
});

const read = (path: string): Document => ({
  path,
  text: readFileSync(join(CHECK.root, path), 'utf8'),
});

const commandDocuments = (): readonly Document[] =>
  readdirSync(join(CHECK.root, CHECK.commands))
    .filter((name) => name.endsWith(CHECK.markdown))
    .map((name) => read(join(CHECK.commands, name)));

const catalogueRow = ({ groups }: RegExpMatchArray): CatalogueRow => {
  const id = groups?.id;
  const captions = groups?.captions;
  const meaning = groups?.meaning;
  const slots = groups?.slots;
  if (
    id === undefined ||
    captions === undefined ||
    meaning === undefined ||
    slots === undefined
  ) {
    throw new Error(PROBLEM.rowPattern);
  }
  return { id, captions: Number(captions), meaning, slots };
};

const catalogueRows = (skill: string): readonly CatalogueRow[] =>
  Array.from(skill.matchAll(CHECK.row), catalogueRow);

const pictureId = ({ groups }: RegExpMatchArray): string => {
  const id = groups?.id;
  if (id === undefined) {
    throw new Error(PROBLEM.picturePattern);
  }
  return id;
};

const pictureIds = (skill: string): readonly string[] =>
  Array.from(skill.matchAll(CHECK.picture), pictureId);

const unknownIds = (ids: readonly string[]): readonly string[] =>
  ids.filter((id) => !listTemplates().some((spec) => spec.id === id));

const slotsOf = (spec: MemeTemplateSpec): string =>
  spec.captions.join(CHECK.slotSeparator);

const COLUMN_CHECKS: readonly ColumnCheck[] = Object.freeze([
  {
    matches: (spec: MemeTemplateSpec, row: CatalogueRow): boolean =>
      row.captions === spec.captions.length,
    problem: (spec: MemeTemplateSpec, row: CatalogueRow): string =>
      PROBLEM.captions(spec.id, spec.captions.length, row.captions),
  },
  {
    matches: (spec: MemeTemplateSpec, row: CatalogueRow): boolean =>
      row.meaning === spec.meaning,
    problem: (spec: MemeTemplateSpec, row: CatalogueRow): string =>
      PROBLEM.meaning(spec.id, spec.meaning, row.meaning),
  },
  {
    matches: (spec: MemeTemplateSpec, row: CatalogueRow): boolean =>
      row.slots === slotsOf(spec),
    problem: (spec: MemeTemplateSpec, row: CatalogueRow): string =>
      PROBLEM.slots(spec.id, slotsOf(spec), row.slots),
  },
]);

const rowProblems = (
  spec: MemeTemplateSpec,
  row: CatalogueRow,
): readonly string[] =>
  COLUMN_CHECKS.filter(({ matches }) => !matches(spec, row)).map(
    ({ problem }) => problem(spec, row),
  );

const templateProblems = (
  spec: MemeTemplateSpec,
  rows: readonly CatalogueRow[],
): readonly string[] => {
  const documented = rows.filter(({ id }) => id === spec.id);
  if (documented.length !== CHECK.exactlyOnce) {
    return [PROBLEM.documented(spec.id, documented.length)];
  }
  return documented.flatMap((row) => rowProblems(spec, row));
};

const catalogueProblems = (skill: string): readonly string[] => {
  const rows = catalogueRows(skill);
  return [
    ...listTemplates().flatMap((spec) => templateProblems(spec, rows)),
    ...unknownIds(rows.map(({ id }) => id)).map((id) => PROBLEM.unknown(id)),
  ];
};

const pictureProblem = (
  { id }: MemeTemplateSpec,
  ids: readonly string[],
): readonly string[] => {
  const times = ids.filter((pictured) => pictured === id).length;
  return times === CHECK.exactlyOnce ? [] : [PROBLEM.pictured(id, times)];
};

const pictureProblems = (skill: string): readonly string[] => {
  const ids = pictureIds(skill);
  return [
    ...listTemplates().flatMap((spec) => pictureProblem(spec, ids)),
    ...unknownIds(ids).map((id) => PROBLEM.unknownPicture(id)),
  ];
};

// Found as the mod finds them.
const memeSources = (markdown: string): readonly string[] => {
  const split = splitMemeFence(markdown);
  return split === undefined ? [] : [split.source, ...memeSources(split.after)];
};

const parseProblems = (
  path: string,
  sources: readonly string[],
): readonly string[] =>
  sources.flatMap((source) => {
    const meme = parseMeme(source);
    return meme.kind === MemeParseKind.Invalid
      ? [PROBLEM.unparsed(path, meme.reason)]
      : [];
  });

const blockProblems = ({ path, text }: Document): readonly string[] => {
  const sources = memeSources(text);
  const openings = Array.from(text.matchAll(CHECK.memeOpening)).length;
  return [
    ...(openings === sources.length
      ? []
      : [PROBLEM.unfound(path, openings, sources.length)]),
    ...parseProblems(path, sources),
  ];
};

const skill = read(CHECK.skill);
const documents = [skill, ...commandDocuments()];
const problems = [
  ...catalogueProblems(skill.text),
  ...pictureProblems(skill.text),
  ...documents.flatMap(blockProblems),
];

if (problems.length) {
  for (const problem of problems) {
    console.error(problem);
  }
  process.exitCode = 1;
} else {
  const blocks = documents.flatMap(({ text }) => memeSources(text)).length;
  console.log(
    `${CHECK.skill}: ${listTemplates().length} templates in the table and the picture list, ${blocks} meme blocks parse`,
  );
}
