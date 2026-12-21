<p align="center">
  <a href="https://github.com/Gn0m0-dei/AI-waysMeme">
    <img src="assets/cover.png" alt="Drake rejecting boring AI text and approving AI-waysMeme" width="360">
  </a>
</p>

<p align="center">
  <a href="./LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-blue?style=flat-square&logo=opensourceinitiative&logoColor=white" /></a>
  <a href="#install"><img alt="Claude Code: plugin" src="https://img.shields.io/badge/Claude_Code-plugin-d97757?style=flat-square&logo=claude&logoColor=white" /></a>
  <a href="#where-it-draws"><img alt="Terminal: truecolor" src="https://img.shields.io/badge/terminal-truecolor-ff69b4?style=flat-square" /></a>
  <a href="https://github.com/Gn0m0-dei/AI-waysMeme/stargazers"><img alt="Stars" src="https://img.shields.io/github/stars/Gn0m0-dei/AI-waysMeme?style=flat-square&label=Stars" /></a>
</p>

<h1 align="center">AI-waysMeme</h1>

<p align="center">
  <strong>Too dumb to exist, too fun not to build.</strong>
</p>

<p align="center">
  <em>Unnecessary. Stupid. Done because I could.<br>
  It shouldn't exist, but here we are.</em>
</p>

Your AI assistant explains things with paragraphs. Paragraphs are for people who
have time. AI-waysMeme makes Claude Code answer with a meme, drawn **right in
the reply** — no image viewer, no browser, no web UI.

It is not a meme bolted onto a real answer. The meme **is** the answer.

## How you use it

Turn it on and keep talking to Claude exactly as you did before. Ask a question,
describe a problem, paste an error. The answer comes back as a meme — and the
meme has to actually answer you.

```
› /aiwaysmeme:on

› should I add a caching layer in front of this endpoint?

  ┌─ Roll Safe, tapping his temple ──────────────┐
  │  YOU CANNOT HAVE A CACHE BUG                 │
  │  IF YOU DO NOT HAVE A CACHE                  │
  └──────────────────────────────────────────────┘

› the migration is just a version bump right?

  ┌─ One Does Not Simply ────────────────────────┐
  │  ONE DOES NOT SIMPLY                         │
  │  BUMP REACT                                  │
  └──────────────────────────────────────────────┘

› /aiwaysmeme:off
```

Those boxes stand in for the meme itself — what you get is the picture, not
ASCII art.

| Command | What it does |
|---|---|
| `/aiwaysmeme:on` | Every answer from now on arrives as a meme. |
| `/aiwaysmeme:off` | Back to boring, readable text. |

Real work stays real: code, diffs, commands and file edits are written normally.
What becomes a meme is the explanation around them — the part nobody reads
anyway.

The template is chosen by meaning, not at random. `khaby-lame` is the one-liner
you missed, `patrick` is moving a problem instead of solving it, `same` is the
two things you swore were different. Used against its meaning a meme is just a
picture, so each one carries a documented meaning the model matches against
your question.

## Install

At the prompt of a Claude Code session:

```
/plugin install aiwaysmeme --marketplace Gn0m0-dei/AI-waysMeme
```

From a shell, the same thing is
`claude plugin install aiwaysmeme --marketplace Gn0m0-dei/AI-waysMeme`.

Or add the marketplace first and install from it — the route to take if you want
to browse it in `/plugin` before installing:

```
/plugin marketplace add Gn0m0-dei/AI-waysMeme
/plugin install aiwaysmeme@aiwaysmeme
```

In the desktop app, where `/plugin` does not run: click **+** next to the prompt
box, then **Plugins**, **Add marketplace** with `Gn0m0-dei/AI-waysMeme`, then
**Add plugin**.

Updating is `claude plugin update aiwaysmeme@aiwaysmeme` from a shell, or
**Update now** on the plugin's **Installed** tab in `/plugin`. The new version
loads in your next session, or after `/reload-plugins` in a running one.

## Where it draws

Claude Code draws the meme where the model's answer stands, and picks how by
where you are. Nothing to configure.

| Where | What you see |
|---|---|
| kitty or Ghostty, or iTerm2 3.5+ under Claude Code's fullscreen rendering (`/tui fullscreen`) | The real PNG. Captions of any length, baked in. |
| Any other truecolor terminal — Warp, WezTerm, Windows Terminal, Alacritty, GNOME Terminal, the VS Code terminal, iTerm2 without fullscreen | Truecolor half blocks. The captions are baked into the picture only when every one of them fits in 15 columns (a CJK character or an emoji takes two) and the picture is at least 85 columns wide. One longer caption, or a narrower picture, and they are all printed in bold beside it instead, or above it when the picture would be too narrow to share a row. |
| Behind tmux, GNU screen or Zellij, or in Neovim's or Emacs's terminal | Half blocks, whatever the terminal outside: nothing in the environment says whether a picture would make it through. Under tmux with `allow-passthrough` and `focus-events` on, and kitty or Ghostty outside it, `AIWAYSMEME_GRAPHICS=image` gets you the real PNG. |
| The desktop app | The real PNG, for the first four memes of a message; any after them show as their captions. |
| The VS Code extension and the mobile apps | The captions as text, such as `Drakeposting: WRITE MY OWN / USE ZOD`. They never draw pictures. |

In the terminal, a meme that is still streaming shows a dim `meme…` until its
block closes. If the picture cannot be fetched or decoded — no network, memegen
having a day — you get the captions as dim text instead, and `claude --debug`
logs why. A block naming a template that does not exist, or with the wrong
number of captions, is shown as the code it is, with the reason under it.

## Requirements

- **Claude Code with plugin mods.** Tested on 2.1.353.
- **A terminal with truecolor and Unicode**, for the half blocks. Basically
  anything from this decade. The legacy `cmd.exe` console host is not invited.
- **Network access to [memegen.link](https://memegen.link).** No key, no
  account.
- **Nothing else.** No Node.js, no npm install, no external binaries. The mod
  runs inside Claude Code.

## Known limitations

- **Another plugin that listens to network requests.** If another plugin hooks
  Claude Code's `http.fetch` — or `http.*`, or every event with `*`, as an
  organisation's network guard may — Claude Code hands each download to it as
  text, and a PNG does not survive being text. Every meme then falls back to
  its captions, and `claude --debug` logs why.
- **memegen.link sits behind Cloudflare**, which some networks block at times —
  some Spanish internet providers during LaLiga matches, for one. Memes fall
  back to their captions until memegen is reachable again; a VPN helps.

## How it works, for the three people who care

**The model writes a fence, not a picture.** In meme mode the whole answer is a
fenced block in the `meme` language: the template id on the first line, one
caption per line. That costs a handful of tokens, and the picture never
travels back through the model.

````
```meme
drake
WRITE MY OWN
USE ZOD
```
````

**A Claude Code mod draws it in place.** `hooks/hooks.json` loads
`hooks/register.tsx`, which hooks Claude Code's own rendering. In the terminal
it takes over every top-level code block in the `meme` language; on the desktop,
VS Code and mobile, where there are no code blocks to hook, it cuts the reply's
markdown around each meme block and draws the meme between the pieces.

**The picture comes from [memegen.link](https://memegen.link)** at the width it
will be drawn, so there is nothing local to scale — the image is the URL. Never
narrower than 40 pixels, because memegen answers anything tinier with a 422.
A redirect is followed only within `api.memegen.link`: one that points anywhere
else, your own machine or network included, leaves the captions as text.

**The real PNG where the terminal can show one.** On kitty or Ghostty, or iTerm2
3.5+ under fullscreen rendering, the meme is a Claude Code `Image`: real pixels,
real Impact, captions of any length. Which terminal you are in is read from
`TERM` before `TERM_PROGRAM`, because the emulator sets the first itself while
the second is inherited by whatever the shell starts — kitty opened from iTerm2
still says `iTerm.app` there.

**Otherwise it is drawn with half blocks.** Every cell is `▀` with the upper
pixel as foreground colour and the lower one as background, so one text row
carries two pixel rows. The cell's shape comes from the terminal's own report of
its cell size; where none arrives (under tmux, say) `AIWAYSMEME_CELL` stands in,
or 0.6. Get it wrong and every portrait template comes out stretched.

**Short captions are baked in, long ones are not** — in half blocks only, and
all or nothing. When every caption fits in 15 display columns (a CJK character
or an emoji takes two) and the picture is at least 85 columns wide, memegen
rasterises them into the image in proper Impact. A longer caption would be an
unreadable smudge at terminal resolution, and the picture carries either all
the captions or none of them, so one long caption sends them all out: the blank
template is fetched and the captions are printed, upper-cased, as real bold
text beside the picture, or above it when the room is too narrow for both. Side
effect: it pushes the model toward short captions, and short captions make
better memes.

**The PNG decoder is about 200 lines and one borrowed inflate.** memegen only
ever serves 8-bit non-interlaced RGB. The hook runtime has no `zlib` and no
`DecompressionStream`, and WebAssembly would have to be compiled through
`$.wasm.compile`; a small pure-JS inflate is simpler. So `lib/png.ts` does the
PNG part and a vendored copy of [fflate](https://github.com/101arrowz/fflate)
does the inflate. Verified pixel for pixel against `sips`: zero difference per
channel.

**Why 0.1.x got painted over and 0.2.0 does not.** 0.1.x ran a CLI that found
your terminal device by walking up the process tree and wrote the image
straight to it, behind Claude Code's back. Claude Code redraws the screen from
its own model of it, which knew nothing about those rows: in fullscreen
rendering the meme came out shredded, with transcript text through the middle
of it, and the only cure was to switch fullscreen off. In 0.2.0 the meme is an
element of Claude Code's own tree, so the renderer knows every cell of it and
repaints it like any other line of the conversation. Fullscreen included.

## The catalogue

33 templates, each with a documented meaning, because a meme used against its
meaning is just a picture. `success` is a small unlikely victory, `patrick` is
moving a problem instead of solving it, `khaby-lame` is the one-liner you missed.
Read [`skills/aiwaysmeme/SKILL.md`](skills/aiwaysmeme/SKILL.md) — that file is
what the model reads to choose.

## Configuration

Set these in the shell that starts Claude Code, or under `env` in
`~/.claude/settings.json`.

| Variable | Does what |
|---|---|
| `AIWAYSMEME_GRAPHICS` | `auto` (default) picks per terminal, `image` forces the real PNG, `cells` forces half blocks. Case-sensitive; any other value means `auto`. Under tmux, `image` needs tmux's `allow-passthrough` and `focus-events` on and kitty or Ghostty outside it; a terminal that cannot show an image gets the captions as text when forced to `image`. |
| `AIWAYSMEME_CELL` | Cell width divided by height, used only when the terminal does not report its cell size, as under tmux. Default `0.6`. |

## Upgrading from 0.1.x

- **AI-waysMeme is a Claude Code plugin and nothing else now.** The pi package,
  the opencode plugin, the npm package and the `aiwaysmeme` CLI are gone, and so
  is the skills.sh listing: the skill alone draws nothing without the mod. The
  `aiwaysmeme` 0.1.1 package stays on npm, frozen; it gets no fixes.
- **Update the plugin** with `claude plugin update aiwaysmeme@aiwaysmeme`.
- **Remove any 0.1.x copy of the skill installed on its own**, with
  `npx skills add` or by copying the folder: delete
  `~/.claude/skills/aiwaysmeme/`, or a project's `.claude/skills/aiwaysmeme/`.
  That copy still tells the model to run the CLI, and it competes with the
  plugin's own skill.
- **Fullscreen is fine.** Drop `"tui": "default"` from your settings, or
  `CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1` from your environment, if you only
  set them for this. iTerm2 even needs fullscreen to show the real image.
- **`AIWAYSMEME_GRAPHICS` takes new values.** `none`, `iterm2` and `kitty` are
  gone: use `cells` for half blocks or `image` for the real PNG.
- **`AIWAYSMEME_COLS`, `AIWAYSMEME_ROWS`, `AIWAYSMEME_OUTPUT` and
  `AIWAYSMEME_TTY` are gone.** Claude Code tells the mod how much room it has,
  and there is no terminal device to write to any more.
- **Node.js is no longer required.** The mod runs inside Claude Code.

## Developing

```bash
pnpm install
claude --plugin-dir .
```

`pnpm check-skill` runs on Node.js 22.7 or newer, for
`--experimental-transform-types`; the plugin itself needs no Node at all.

`claude --plugin-dir .` runs a session with your working copy loaded, and is
also what writes `.claude-plugin/types/`, the TypeScript declarations of the
plugin API, which `pnpm typecheck` needs. The folder is ignored by git: load the
plugin once before the first typecheck, and again after Claude Code updates.

| Script | What it runs |
|---|---|
| `pnpm test` | `claude plugin test .`, then `pnpm check-skill` |
| `pnpm check-skill` | Checks every row of the skill's catalogue — id, caption count, meaning, slots — against `lib/templates.ts`, and that every meme block in the skill and the commands is one the mod finds and parses |
| `pnpm typecheck` | `tsc` over the mod and the tests, then over `scripts/` |
| `pnpm lint` | Biome |

`claude plugin validate .` reads the manifest and the hooks module the way
Claude Code will, before any session loads them.

## Layout

```
.claude-plugin/           # plugin manifest and marketplace entry
hooks/                    # the mod
├── hooks.json            # names register.tsx as the hooks module
├── register.tsx          # the ui.render hooks: CodeBlock, AssistantMessage
├── message.ts            # cuts a reply's markdown around its meme blocks
├── scene.ts              # what a meme block becomes, from request to scene
├── meme-view.tsx         # a scene as Claude Code elements
├── failure.ts            # a thrown error as words for the debug log
└── fetch-bytes.ts        # the download from memegen
lib/                      # templates, fence parser, graphics choice, layout,
                          # memegen URLs, PNG decoder, half-block raster
vendor/fflate/            # fflate 0.8.4 (browser ESM build), MIT, unmodified
skills/aiwaysmeme/        # SKILL.md: the rules, the catalogue, the examples
commands/                 # /aiwaysmeme:on · off
scripts/check-skill.ts    # keeps the skill and lib/templates.ts in step
test/                     # claude plugin test
```

Nothing ships in a host's local configuration directory: `.claude/` is where
*your* machine keeps its agent settings, so it is ignored here like in any
other repository.

## Credits

Memes served by [memegen.link](https://memegen.link). PNG inflate by
[fflate](https://github.com/101arrowz/fflate), MIT. Templates belong to the
internet. The bad idea is mine.

## License

MIT. Use it, fork it, blame it for your incident review.
