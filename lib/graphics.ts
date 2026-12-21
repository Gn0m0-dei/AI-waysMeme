import {
  EnvironmentVariable,
  INTERMEDIARY_VARIABLES,
  TerminalVariable,
  type VariableName,
} from './environment.ts';

// Claude Code shows a meme's PNG as an Image element only on the terminals
// whose graphics it speaks; anywhere else the meme becomes a Raster of
// half-block cells, which every truecolor terminal shows.

export enum MemeDrawing {
  Image = 'image',
  Raster = 'raster',
}

export enum GraphicsOverride {
  Auto = 'auto',
  Image = 'image',
  Cells = 'cells',
}

export interface TerminalIdentity {
  readonly termProgram?: string;
  readonly termProgramVersion?: string;
  readonly term?: string;
  // The values of INTERMEDIARY_VARIABLES as read: an empty one is unset.
  readonly intermediaries?: readonly (string | undefined)[];
  readonly override?: string;
}

export type ReadVariable = (name: VariableName) => Promise<string | undefined>;

type DrawingChoice = (
  identity: TerminalIdentity,
  isFullscreen: boolean,
) => MemeDrawing;

type ImageSupport = (
  identity: TerminalIdentity,
  isFullscreen: boolean,
) => boolean;

interface Version {
  readonly major: number;
  readonly minor: number;
}

// TERM_PROGRAM as each terminal that shows Claude Code's images sets it.
enum ImageProgram {
  Ghostty = 'ghostty',
  Kitty = 'kitty',
  Iterm2 = 'iTerm.app',
}

// TERM as kitty and Ghostty set it. It is trusted over TERM_PROGRAM: the
// emulator itself sets TERM, while TERM_PROGRAM is inherited by whatever the
// shell launches, such as kitty opened from iTerm2.
enum ImageTerm {
  Ghostty = 'xterm-ghostty',
  Kitty = 'xterm-kitty',
}

// Major and minor lead; what follows varies, as in iTerm2's 3.5.0beta18.
const VERSION = /^(?<major>\d+)\.(?<minor>\d+)/;
const ITERM2_IMAGES_SINCE: Version = Object.freeze({ major: 3, minor: 5 });

const readVersion = (text = ''): Version | undefined => {
  const { major, minor } = VERSION.exec(text)?.groups ?? {};
  return major === undefined || minor === undefined
    ? undefined
    : { major: Number(major), minor: Number(minor) };
};

const isAtLeast = (version: Version, since: Version): boolean =>
  version.major === since.major
    ? version.minor >= since.minor
    : version.major > since.major;

const isVersionAtLeast = (
  text: string | undefined,
  since: Version,
): boolean => {
  const version = readVersion(text);
  return version !== undefined && isAtLeast(version, since);
};

// iTerm2 shows them from 3.5 on, and only under Claude Code's fullscreen
// rendering.
const SHOWS_IMAGES: Readonly<Record<ImageProgram, ImageSupport>> =
  Object.freeze({
    [ImageProgram.Ghostty]: () => true,
    [ImageProgram.Kitty]: () => true,
    [ImageProgram.Iterm2]: (
      { termProgramVersion }: TerminalIdentity,
      isFullscreen: boolean,
    ) =>
      isFullscreen && isVersionAtLeast(termProgramVersion, ITERM2_IMAGES_SINCE),
  });

const isMember = <Member extends string>(
  members: Readonly<Record<string, Member>>,
  value: string | undefined,
): value is Member => Object.values(members).some((member) => member === value);

const showsImages: ImageSupport = (identity, isFullscreen) =>
  isMember(ImageTerm, identity.term) ||
  (isMember(ImageProgram, identity.termProgram) &&
    SHOWS_IMAGES[identity.termProgram](identity, isFullscreen));

// tmux and GNU screen pass an image on only when configured to, which nothing
// in the environment says; an editor's terminal or Zellij does not at all.
const behindIntermediary = ({
  intermediaries = [],
}: TerminalIdentity): boolean => intermediaries.some((value) => Boolean(value));

const detectDrawing: DrawingChoice = (identity, isFullscreen) =>
  showsImages(identity, isFullscreen) && !behindIntermediary(identity)
    ? MemeDrawing.Image
    : MemeDrawing.Raster;

const BY_OVERRIDE: Readonly<Record<GraphicsOverride, DrawingChoice>> =
  Object.freeze({
    [GraphicsOverride.Auto]: detectDrawing,
    [GraphicsOverride.Image]: () => MemeDrawing.Image,
    [GraphicsOverride.Cells]: () => MemeDrawing.Raster,
  });

const readOverride = (override: string | undefined): GraphicsOverride =>
  isMember(GraphicsOverride, override) ? override : GraphicsOverride.Auto;

export const chooseDrawing = (
  identity: TerminalIdentity,
  isFullscreen: boolean,
): MemeDrawing =>
  BY_OVERRIDE[readOverride(identity.override)](identity, isFullscreen);

export const readIdentity = async (
  read: ReadVariable,
): Promise<TerminalIdentity> => {
  const [termProgram, termProgramVersion, term, override, intermediaries] =
    await Promise.all([
      read(TerminalVariable.TermProgram),
      read(TerminalVariable.TermProgramVersion),
      read(TerminalVariable.Term),
      read(EnvironmentVariable.Graphics),
      Promise.all(INTERMEDIARY_VARIABLES.map((name) => read(name))),
    ]);
  return { termProgram, termProgramVersion, term, intermediaries, override };
};
