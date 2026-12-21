# Changelog

All notable changes to this plugin are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Installed copies are updated with `claude plugin update aiwaysmeme@aiwaysmeme`.

## [0.2.0] - 2026-12-21

### Changed

- AI-waysMeme is a Claude Code plugin and nothing else. The model no longer runs a renderer: it answers with one fenced block in the `meme` language — the template id, then one caption per line — and a Claude Code mod draws the meme where that block stands, inside Claude Code's own interface. Drawing from outside the client is what got the meme painted over, and only Claude Code lets a plugin draw from inside, so the other hosts went with the approach that could not work there.
- The terminal tier follows what Claude Code itself can draw. kitty or Ghostty, or iTerm2 3.5+ under fullscreen rendering, get the real PNG as a Claude Code `Image`; every other truecolor terminal gets half blocks. Warp and WezTerm move from the PNG to half blocks, because Claude Code draws no image there. Behind tmux, GNU screen, Zellij or an editor's terminal it is half blocks too: nothing in the environment says whether an image would get through.
- `AIWAYSMEME_GRAPHICS` takes `auto`, `image` or `cells`, named after what is drawn rather than after a protocol, now that Claude Code speaks the protocols. The 0.1.x values `none`, `iterm2` and `kitty` read as `auto`.
- `AIWAYSMEME_CELL` is only read when the terminal does not report its cell size. Claude Code passes the terminal's own measure on, and a measure beats a guess.
- The PNG decoder inflates with a vendored copy of fflate 0.8.4 (MIT) instead of `node:zlib`. Claude Code's hook runtime has no Node and no `DecompressionStream`, and WebAssembly would have to be compiled through `$.wasm.compile`: a small pure-JS inflate is simpler, and the copy in `vendor/fflate/` keeps the plugin free of anything to install.
- The tests run under `claude plugin test`, against Claude Code's own engine, instead of vitest: a mod's hooks are only worth testing where the engine calls them.

### Added

- The desktop app draws the meme as a picture. The VS Code extension and the mobile apps, which never draw pictures, show its captions as text.
- A dim `meme…` placeholder in the terminal while the block streams, so the reply never flashes raw code there before the picture arrives.
- A block that names an unknown template or has the wrong number of captions is shown as the code the model wrote, with the reason beneath it, so the mistake is visible rather than silent.
- When the picture cannot be fetched or decoded, the captions are shown as text and the reason goes to the `claude --debug` log: the answer survives a memegen outage.
- `pnpm check-skill`, run by `pnpm test`, checks every row of the skill's catalogue — id, caption count, meaning and slots — and its list of what each picture shows against the templates the mod knows, parses every meme block in the skill and the commands, and fails on one the mod would never find: indented, in a list or a quote, fenced with tildes or unclosed. It replaces the catalogue test that went with vitest, and also covers the examples the model learns the format from.

### Removed

- The pi package, the opencode plugin, the npm package, the skills.sh listing and the `aiwaysmeme` CLI with its `render` and `list`. The npm release 0.1.1 stays published, frozen.
- Writing to the terminal device, and the process-tree walk that found it.
- `AIWAYSMEME_COLS`, `AIWAYSMEME_ROWS`, `AIWAYSMEME_OUTPUT` and `AIWAYSMEME_TTY`: Claude Code gives the mod its viewport, and there is no device to write to.
- The Node.js 22 requirement: the mod runs inside Claude Code.

### Fixed

- Claude Code no longer paints over the meme, fullscreen rendering included. The meme is an element of Claude Code's own tree, so its renderer repaints it with the rest of the conversation, and `"tui": "default"` is no longer needed. This was the known limitation of 0.1.0 and 0.1.1.
- A narrow room no longer asks memegen for an image a few pixels across, which it answers with a 422: a request is never narrower than 40 pixels (#10).
- The terminal is no longer taken from an inherited `TERM_PROGRAM` alone (#11). That variable comes from whatever launched the client, an editor or another terminal, while the emulator sets `TERM` itself: `TERM` is read first, so kitty and Ghostty are recognised whatever started them, even from an iTerm2 without fullscreen rendering. Warp, the terminal in the report, gets half blocks by design now, since Claude Code draws no image there, and `AIWAYSMEME_GRAPHICS` is documented for the cases neither variable gets right.

### Security

- A caption can no longer take the request out of memegen's `/images/` path. Captions are written by the model, which reads whatever the conversation holds — a file, a web page, a pasted log — and a caption of `..`, or one holding backslashes, was normalised by the URL parser into a request for another path of api.memegen.link.
- A redirect is followed only within `https://api.memegen.link`: never to another host, your own machine or network included, and never down to plain http. Claude Code's own redirect handling goes wherever a 3xx points, a loopback or LAN address included, so the mod follows memegen's redirects itself, two at most, all within the 10 seconds given to the first request.
- PNG decoding is bounded. The bytes come from the network, so an oversized image or a decompression bomb is refused instead of decoded, and the meme falls back to its captions rather than exhausting the memory of Claude Code's hook runtime.
- Only the first four memes of a desktop message are downloaded, and any after them show as their captions: every picture is held in memory before the message's 2 MiB of images is counted, so a reply of thousands of memes would otherwise hold gigabytes.
- At most four pictures are downloaded at once, in the terminal too, where every meme block fetches its own. One past them shows as its captions and is asked for again at the next redraw: the cache bounds the pictures kept, not those in flight, and a reply of thousands of memes, such as one a prompt injection asked for, would otherwise hold every download at once in the memory of Claude Code's hook runtime.

## [0.1.1] - 2026-09-19

### Fixed

- The renderer could not run at all when the package was installed from npm. Node refuses to strip types from any file under `node_modules`, and that restriction is about where the file lives rather than what is in it, so no flag worked around it: every install through opencode and pi failed with `ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`. The CLI is now compiled to JavaScript in `dist/` before publishing and the binary points there. Claude Code was unaffected, because it clones the repository instead of installing from npm.
- Terminal detection on Linux. `ps` spells "no controlling terminal" as a single `?` there, while BSD and macOS say `??`, so the renderer took the `?` for a device name, built `/dev/?` and died with `EACCES`. Every spelling — `?`, `??`, `-`, empty — is now read as no terminal.
- A terminal device that cannot be opened no longer ends the command with a stack trace. The meme goes to stdout instead and the receipt says which device failed and why.
- `packageRoot` now finds the package by walking up to its `package.json` rather than counting directory levels, which is what lets the compiled CLI in `dist/lib/` still locate `commands/` and `skills/` at the root.

### Added

- README instructions for distribution packages of opencode that disable npm installs, such as the openSUSE Tumbleweed RPM: clone the repository and point `opencode.json` at the plugin file.

## [0.1.0] - 2026-09-18

### Added

- Meme mode: `/aiwaysmeme:on` makes the assistant answer with a meme rendered in the terminal instead of prose, `/aiwaysmeme:off` puts it back. The meme is the answer, not decoration — someone reading only the meme gets the conclusion.
- A catalogue of 33 templates, each documented with the meaning it asserts, because a template used against its meaning is just a picture. Every aspect ratio was measured against memegen rather than guessed: an unknown id comes back as a square placeholder that renders distorted.
- Two render tiers, chosen automatically. A terminal that speaks the iTerm2 or kitty graphics protocol — Warp, iTerm2, WezTerm, kitty, Ghostty — is handed the PNG itself, with captions of any length. Everything else gets truecolor half blocks, with short captions rasterised into the image and long ones printed as terminal text beside it.
- A PNG decoder built on `node:zlib`, so the package has no dependencies at all: no npm packages, no external binaries, no API keys, no accounts. Resizing happens on memegen's side, which is what removed the last piece that only worked on macOS.
- Terminal discovery by walking up the process tree. An AI client spawns its plugins without a controlling terminal, but `/dev/ttysNNN` is writable by path, so nothing has to be configured and the frame never travels back through the model.
- Claude Code, pi and opencode all read the same two command files and the same skill, so a change is one edit and no host can drift away from another.
- Per-turn reinjection of the rule where the host allows it — `before_agent_start` in pi, `experimental.chat.system.transform` in opencode — because a command is a user message whose weight fades as the conversation grows.

### Known limitations

- Claude Code has to run with `"tui": "default"`. Its full-screen mode repaints the whole viewport from its own model of the screen and paints over anything written to the terminal device.
- opencode installs the plugin from npm, so it needs this release to be published before its one-line configuration works.
