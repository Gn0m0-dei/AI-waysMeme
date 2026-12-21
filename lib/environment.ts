// Every environment variable that decides how a meme is drawn, in one place:
// scattering the names across the modules that happen to read them is how one
// ends up misspelled. The plugin's own knobs share the AIWAYSMEME_ prefix and
// the readme's table; the terminal's own variables say which terminal this is
// and what sits between it and Claude Code.

export enum EnvironmentVariable {
  // Width over height of a terminal cell, for when the terminal does not say.
  CellShape = 'AIWAYSMEME_CELL',
  Graphics = 'AIWAYSMEME_GRAPHICS',
}

export enum TerminalVariable {
  TermProgram = 'TERM_PROGRAM',
  TermProgramVersion = 'TERM_PROGRAM_VERSION',
  Term = 'TERM',
  Tmux = 'TMUX',
  Nvim = 'NVIM',
  InsideEmacs = 'INSIDE_EMACS',
  Sty = 'STY',
  Zellij = 'ZELLIJ',
}

export type VariableName = EnvironmentVariable | TerminalVariable;

// Whatever sets one runs between Claude Code and the emulator, and may keep an
// image from reaching it.
export const INTERMEDIARY_VARIABLES: readonly TerminalVariable[] =
  Object.freeze([
    TerminalVariable.Tmux,
    TerminalVariable.Nvim,
    TerminalVariable.InsideEmacs,
    TerminalVariable.Sty,
    TerminalVariable.Zellij,
  ]);
