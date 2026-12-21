import { describe, expect, test } from 'claude-code/testing';

import {
  EnvironmentVariable,
  TerminalVariable,
  type VariableName,
} from '../lib/environment.ts';
import {
  chooseDrawing,
  GraphicsOverride,
  MemeDrawing,
  readIdentity,
  type TerminalIdentity,
} from '../lib/graphics.ts';

type Environment = Readonly<Partial<Record<VariableName, string>>>;

interface DrawingCase {
  readonly name: string;
  readonly environment: Environment;
  readonly isFullscreen?: boolean;
  readonly expected: MemeDrawing;
}

// Values as each program sets them.
const TMUX_SOCKET = '/tmp/tmux-501/default,123,0';
const NVIM_SOCKET = '/tmp/nvim.501/0';
const INSIDE_EMACS = '29.4,term:0.96';
const SCREEN_SESSION = '4242.ttys001.host';
const ZELLIJ_SESSION = '0';

// The mod's own mapping, read from a record instead of $.env.get, so the
// variable names are tested along with the decision.
const identify = (environment: Environment): Promise<TerminalIdentity> =>
  readIdentity(async (name) => environment[name]);

const CASES: readonly DrawingCase[] = [
  {
    name: 'draws an image on Ghostty',
    environment: { [TerminalVariable.TermProgram]: 'ghostty' },
    expected: MemeDrawing.Image,
  },
  {
    name: 'draws an image on kitty',
    environment: { [TerminalVariable.TermProgram]: 'kitty' },
    expected: MemeDrawing.Image,
  },
  {
    name: 'draws an image when TERM names kitty',
    environment: { [TerminalVariable.Term]: 'xterm-kitty' },
    expected: MemeDrawing.Image,
  },
  {
    name: 'draws an image when TERM names Ghostty and TERM_PROGRAM is unset',
    environment: { [TerminalVariable.Term]: 'xterm-ghostty' },
    expected: MemeDrawing.Image,
  },
  {
    name: 'trusts TERM over a TERM_PROGRAM inherited from the launching terminal',
    environment: {
      [TerminalVariable.Term]: 'xterm-kitty',
      [TerminalVariable.TermProgram]: 'iTerm.app',
    },
    expected: MemeDrawing.Image,
  },
  {
    name: 'draws an image on iTerm2 3.5.0 under fullscreen rendering',
    environment: {
      [TerminalVariable.TermProgram]: 'iTerm.app',
      [TerminalVariable.TermProgramVersion]: '3.5.0',
    },
    isFullscreen: true,
    expected: MemeDrawing.Image,
  },
  {
    name: 'draws an image on iTerm2 3.5.10 under fullscreen rendering',
    environment: {
      [TerminalVariable.TermProgram]: 'iTerm.app',
      [TerminalVariable.TermProgramVersion]: '3.5.10',
    },
    isFullscreen: true,
    expected: MemeDrawing.Image,
  },
  {
    name: 'compares iTerm2 versions as numbers, not as text',
    environment: {
      [TerminalVariable.TermProgram]: 'iTerm.app',
      [TerminalVariable.TermProgramVersion]: '3.10.0',
    },
    isFullscreen: true,
    expected: MemeDrawing.Image,
  },
  {
    name: 'draws an image on a later major version of iTerm2',
    environment: {
      [TerminalVariable.TermProgram]: 'iTerm.app',
      [TerminalVariable.TermProgramVersion]: '4.0.0',
    },
    isFullscreen: true,
    expected: MemeDrawing.Image,
  },
  {
    name: 'rasterizes on iTerm2 3.4 even under fullscreen rendering',
    environment: {
      [TerminalVariable.TermProgram]: 'iTerm.app',
      [TerminalVariable.TermProgramVersion]: '3.4.23',
    },
    isFullscreen: true,
    expected: MemeDrawing.Raster,
  },
  {
    name: 'rasterizes on iTerm2 when its version is unset',
    environment: { [TerminalVariable.TermProgram]: 'iTerm.app' },
    isFullscreen: true,
    expected: MemeDrawing.Raster,
  },
  {
    name: 'rasterizes on iTerm2 when its version is not one',
    environment: {
      [TerminalVariable.TermProgram]: 'iTerm.app',
      [TerminalVariable.TermProgramVersion]: 'nightly',
    },
    isFullscreen: true,
    expected: MemeDrawing.Raster,
  },
  {
    name: 'rasterizes on iTerm2 3.5 outside fullscreen rendering',
    environment: {
      [TerminalVariable.TermProgram]: 'iTerm.app',
      [TerminalVariable.TermProgramVersion]: '3.5.0',
    },
    expected: MemeDrawing.Raster,
  },
  {
    name: 'rasterizes on Warp',
    environment: { [TerminalVariable.TermProgram]: 'WarpTerminal' },
    expected: MemeDrawing.Raster,
  },
  {
    name: 'rasterizes when nothing identifies the terminal',
    environment: {},
    expected: MemeDrawing.Raster,
  },
  {
    name: 'rasterizes when TERM_PROGRAM names an Object prototype key',
    environment: { [TerminalVariable.TermProgram]: 'constructor' },
    isFullscreen: true,
    expected: MemeDrawing.Raster,
  },
  {
    name: 'rasterizes on Ghostty inside tmux',
    environment: {
      [TerminalVariable.TermProgram]: 'ghostty',
      [TerminalVariable.Tmux]: TMUX_SOCKET,
    },
    expected: MemeDrawing.Raster,
  },
  {
    name: "rasterizes on Ghostty inside Neovim's terminal",
    environment: {
      [TerminalVariable.TermProgram]: 'ghostty',
      [TerminalVariable.Nvim]: NVIM_SOCKET,
    },
    expected: MemeDrawing.Raster,
  },
  {
    name: "rasterizes on Ghostty inside an Emacs's terminal",
    environment: {
      [TerminalVariable.TermProgram]: 'ghostty',
      [TerminalVariable.InsideEmacs]: INSIDE_EMACS,
    },
    expected: MemeDrawing.Raster,
  },
  {
    name: 'rasterizes on Ghostty inside GNU screen',
    environment: {
      [TerminalVariable.TermProgram]: 'ghostty',
      [TerminalVariable.Sty]: SCREEN_SESSION,
    },
    expected: MemeDrawing.Raster,
  },
  {
    name: 'rasterizes on Ghostty inside Zellij',
    environment: {
      [TerminalVariable.TermProgram]: 'ghostty',
      [TerminalVariable.Zellij]: ZELLIJ_SESSION,
    },
    expected: MemeDrawing.Raster,
  },
  {
    name: 'rasterizes when TERM names Ghostty inside tmux',
    environment: {
      [TerminalVariable.Term]: 'xterm-ghostty',
      [TerminalVariable.Tmux]: TMUX_SOCKET,
    },
    expected: MemeDrawing.Raster,
  },
  {
    name: 'rasterizes on iTerm2 3.5 under fullscreen rendering inside tmux',
    environment: {
      [TerminalVariable.TermProgram]: 'iTerm.app',
      [TerminalVariable.TermProgramVersion]: '3.5.0',
      [TerminalVariable.Tmux]: TMUX_SOCKET,
    },
    isFullscreen: true,
    expected: MemeDrawing.Raster,
  },
  {
    name: 'draws an image on Ghostty when an intermediary variable is set but empty',
    environment: {
      [TerminalVariable.TermProgram]: 'ghostty',
      [TerminalVariable.Tmux]: '',
    },
    expected: MemeDrawing.Image,
  },
  {
    name: 'rasterizes on Ghostty when the override asks for cells',
    environment: {
      [TerminalVariable.TermProgram]: 'ghostty',
      [EnvironmentVariable.Graphics]: GraphicsOverride.Cells,
    },
    expected: MemeDrawing.Raster,
  },
  {
    name: 'draws an image on Warp when the override asks for one',
    environment: {
      [TerminalVariable.TermProgram]: 'WarpTerminal',
      [EnvironmentVariable.Graphics]: GraphicsOverride.Image,
    },
    expected: MemeDrawing.Image,
  },
  {
    name: 'draws an image inside tmux when the override asks for one',
    environment: {
      [TerminalVariable.TermProgram]: 'ghostty',
      [TerminalVariable.Tmux]: TMUX_SOCKET,
      [EnvironmentVariable.Graphics]: GraphicsOverride.Image,
    },
    expected: MemeDrawing.Image,
  },
  {
    name: 'detects Ghostty when the override says auto',
    environment: {
      [TerminalVariable.TermProgram]: 'ghostty',
      [EnvironmentVariable.Graphics]: GraphicsOverride.Auto,
    },
    expected: MemeDrawing.Image,
  },
  {
    name: 'detects Ghostty when the override is a value it does not know',
    environment: {
      [TerminalVariable.TermProgram]: 'ghostty',
      [EnvironmentVariable.Graphics]: 'bogus',
    },
    expected: MemeDrawing.Image,
  },
  {
    name: 'detects Ghostty when the override names an Object prototype key',
    environment: {
      [TerminalVariable.TermProgram]: 'ghostty',
      [EnvironmentVariable.Graphics]: '__proto__',
    },
    expected: MemeDrawing.Image,
  },
];

describe('chooseDrawing', () => {
  for (const { name, environment, isFullscreen = false, expected } of CASES) {
    test(name, async () => {
      expect(chooseDrawing(await identify(environment), isFullscreen)).toBe(
        expected,
      );
    });
  }
});
