# deck-skeleton

English | [简体中文](README.zh-CN.md)

Two skills for Claude Code that build slide decks. You ask Claude Code to write and revise a deck, and you get a web page that plays offline, plus an editable PPTX or a PDF when you need one. It suits people who let Claude Code write and edit the deck, present from the web page, and still have to hand someone an editable PowerPoint file.

Each deck is a folder: one file per slide, kept in git. This project covers only the machinery every deck needs (hence "skeleton"): creating a deck, building the slides into one web page, presenting, reviewing and exporting. What the deck says, how it is worded and how it looks are up to you.

The skill instructions, the messages the program prints and the changelog are in Chinese. A deck itself can be in Chinese, English or both.

## The two skills

The repository holds two skills. They install separately, and you can install just one.

| | `deck-skeleton` (HTML edition) | `deck-forge` (forge edition) |
|---|---|---|
| Slides are written as | HTML, one file per slide | forge, this project's own JSON format: where each block sits, how big it is and what text it holds. One `.forge` file per slide |
| Where the PPTX comes from | Converted from the built web page. Text stays editable; some things become pictures, such as horizontal bar charts and stacked charts, and the command lists them when it finishes | Drawn from the same forge source as the web page, so the two match |
| An existing PowerPoint file | Its slides cannot be imported. A client or company template can supply colors and fonts and serve as the base file for PPTX export | Imported whole, ready to keep editing. What cannot be imported (SmartArt, for example) is listed item by item and leaves a dashed frame in its place. A template can also be imported on its own |
| When to use it | You want to write layouts yourself in HTML and CSS | People need to keep editing the deck in PowerPoint, or you are starting from an existing PowerPoint file |

Both editions have:

- Presenting: slide navigation, touch, full screen, language switching (Chinese and English), an overview, speaker notes and a presenter view.
- Reviewing: comments written on the slides. One deck can be built for an internal and an external audience, and content marked internal stays out of the external file.
- Editing: while the local server is running, you can change text, drag things around and swap pictures right on the web page. Each time the working version is built, a snapshot (the whole deck as it was at that moment) is saved automatically if anything changed, and you can go back to any snapshot.
- Delivery: a layout check (text overflowing its box, for example), PPTX export and PDF export.

Only the forge edition lets you:

- Add text boxes, shapes, tables, pictures and ready-made components on the web page.
- Keep several variants of one slide and switch between them.
- Write one sentence on the web page about what to change and hand it to a Claude Code session that is waiting for it. Afterwards you can undo that change.
- Work on one deck with colleagues: pack the deck into one `.deck` file, a colleague changes it and sends back only the changes, and you look at each change and take the ones you want.
- Get comments from someone who only has a browser: export a page they can comment on, they send the comments file back, and you take it into the deck.

## Requirements

- Claude Code. The skills are made for it. You can also run the commands below yourself without it.
- [Bun](https://bun.com) 1.4.5 or newer. Every command runs on it.
- git. Without it you cannot create a deck: each deck is its own git repository, and the snapshots are stored there too. If you have never used git before, set your name and email first (`git config --global user.name "Your Name"` and `git config --global user.email "you@example.com"`). Otherwise `new` stops before it creates anything and prints these two commands.
- Chrome. Chromium and Edge work too. It is needed for the layout check and for PDF export. The HTML edition also needs it for PPTX export. The forge edition also uses it when a web block (a small live web page inside a slide, such as an interactive chart) has no still picture: Chrome takes one.
- LibreOffice, optional. From v0.26.0 on, the forge edition uses it when importing a PowerPoint file, to compare the imported layouts with the original template and to convert EMF and WMF pictures (two legacy formats) to PNG. Without it those two steps are skipped and the output says so.

So far it has only been used on macOS. It has not been run on Linux or Windows. The install script uses `/bin/dash` and `rsync`, both of which ship with macOS.

## Install

Clone the repository and install from a version tag with `scripts/release.sh`. It installs tagged versions only, never work in progress.

```sh
git clone https://github.com/leonxia1010/deck-skeleton.git
cd deck-skeleton
TAG=$(git tag --sort=-v:refname | head -n 1)
```

`TAG` now holds the newest version tag, for example `v0.30.0`. To install an older version, set it yourself: `TAG=v0.29.1`.

The HTML edition, installed as `deck-skeleton`:

```sh
DECK_SKELETON_INSTALL="$HOME/.claude/skills/deck-skeleton" scripts/release.sh "$TAG"
```

The forge edition, installed as `deck-forge`:

```sh
DECK_SKELETON_SKILL=skill-forge DECK_SKELETON_INSTALL="$HOME/.claude/skills/deck-forge" scripts/release.sh "$TAG"
```

- To see first which files would change, add `--dry-run` at the end of the command. It changes nothing.
- `DECK_SKELETON_INSTALL` says where to install. Use it as written above: `~/.claude/skills/` is where Claude Code looks for personal skills. If you install somewhere else, the script creates a symlink (a kind of shortcut) under `~/.claude/skills/` that points there, and `DECK_SKELETON_LINK` puts that symlink elsewhere. If you leave `DECK_SKELETON_INSTALL` out, the script installs into its built-in default folder, which is set up for the author's own machine.
- To go back a version, set `TAG` to the older tag and install again.
- Installing over an existing install makes the folder identical to the tag. Files you put there yourself are deleted, so keep nothing of your own in it.
- The script refuses to install when the tag does not exist, or when the target folder already has files in it and was not installed by this script. When your Bun is the same version the tag was bundled with, it also checks that the bundled program in the tag was built from the tag's source, and refuses if it was not. With a different Bun version it prints a note that the check was skipped and installs anyway.

## Usage

After installing, start a new Claude Code session and say what you want, for example "create a new deck", "import this PowerPoint file so I can keep editing it" or "export to PowerPoint". It runs the commands the skill describes.

You can also run them yourself. Create a deck (shown for the forge edition; for the HTML edition replace `deck-forge` in the path with `deck-skeleton`):

```sh
bun ~/.claude/skills/deck-forge/skeleton/cli.js new my-deck --title "Title"
```

Only the forge edition can start from an existing PowerPoint file. This is another way to create a deck, and the folder must not exist yet or must be empty:

```sh
bun ~/.claude/skills/deck-forge/skeleton/cli.js new my-deck --from original.pptx
```

A `.deck` file packed by a colleague opens the same way: put that file after `--from`.

From v0.29.0 on, a deck made with the HTML edition converts the same way: put its folder after `--from`. This needs a browser. Every converted slide is compared with the old one, the command lists what it could not carry over, and the old deck is left as it is.

When it finishes, the deck folder holds a built `index.html` that you can open with a double click. A deck created with `--title` comes with a few sample slides to adapt. Run every later command inside the deck folder:

| Command | What it does |
|---|---|
| `bun skeleton/cli.js serve` | Starts the local server. Open the address it prints to view, edit and comment in the browser. Ctrl+C stops it |
| `bun skeleton/cli.js build` | Rebuilds the working version, `index.html`. It holds everything, including speaker notes, comments and internal-only content |
| `bun skeleton/cli.js build --final` | Builds the external version, the one to send to a client. It is a separate file, named after the deck folder by default (`my-deck.html`) |
| `bun skeleton/cli.js check` | Checks the layout, for example text that overflows its box |
| `bun skeleton/cli.js pptx` | Exports PPTX |
| `bun skeleton/cli.js pdf` | Exports PDF |
| `bun skeleton/cli.js import-template template.pptx` | Forge edition only: imports the masters and layouts of a PowerPoint template |
| `bun skeleton/cli.js pack` | Forge edition only: packs the whole deck into one `.deck` file for a colleague. On their side, `pack --back` sends back only the changes |
| `bun skeleton/cli.js take file.deck` | Forge edition only: lists what a colleague sent back; add slide names to take them. It also takes slides from another deck |
| `bun skeleton/cli.js build --review` | Forge edition only: exports a page that someone with only a browser can comment on |

Every command, and the rules for writing slides, are in each skill's own instructions (in Chinese):

- HTML edition: [`skill/SKILL.md`](skill/SKILL.md), with slide conventions in [`skill/references/page-conventions.md`](skill/references/page-conventions.md).
- forge edition: [`skill-forge/SKILL.md`](skill-forge/SKILL.md), with slide conventions in [`skill-forge/references/forge-conventions.md`](skill-forge/references/forge-conventions.md), and working on one deck with colleagues in [`skill-forge/references/forge-handoff.md`](skill-forge/references/forge-handoff.md).

## Versions and upgrading

- Every released version is a tag, such as `v0.30.0`. [`CHANGELOG.md`](CHANGELOG.md) (in Chinese) records what each version changed, whether existing decks need attention, and how it was checked.
- The `main` and `versions` branches hold the latest development state. They also contain changes that are not released yet, which are listed at the top of `CHANGELOG.md` under 「还没发版」 (not yet released).
- Each deck carries its own copy of the skeleton program: the `skeleton/` folder in the deck, with its version in `skeleton/VERSION`. So installing a newer skill does not change existing decks.

To upgrade a deck, run `upgrade` on it once. For an HTML edition deck, use the `deck-skeleton` skill:

```sh
bun ~/.claude/skills/deck-skeleton/skeleton/cli.js upgrade my-deck
```

For a forge edition deck, use the `deck-forge` skill:

```sh
bun ~/.claude/skills/deck-forge/skeleton/cli.js upgrade my-deck
```

- It replaces the deck's `skeleton/` and rebuilds once. Slides, pictures and settings stay as they are.
- Stop the deck's local server before upgrading. If `skeleton/` has uncommitted changes the upgrade refuses, so commit or discard them first.
- Open the deck after the upgrade, and commit once it looks right.
- Do not mix up the two skills. From v0.26.0 on, the HTML edition refuses to upgrade a forge deck before it changes anything. Up to v0.25.2 it replaced the deck's `skeleton/` first and then failed; if that happened to a deck, restore `skeleton/` with git.

## License

No license has been chosen yet, and the repository has no LICENSE file.

## Working on the code

Skip this section if you only use the skills.

What the repository holds:

- `skill/`: the HTML edition. `SKILL.md` is the instructions Claude Code reads, `references/` holds the slide conventions, `skeleton/` is the program copied into every deck, and `template/` is the sample slides and settings a new deck starts with.
- `skill-forge/`: the forge edition, laid out the same way.
- `src/`: source of the command-line program (TypeScript). `src/deck/` is the HTML edition plus what both editions share, `src/forge/` is the forge edition, and `src/pptx/` writes PPTX. The `skeleton/cli.js` in each skill is bundled from it.
- The files the HTML edition runs in the browser (`shell.js`, `edit.js`, `deck.js` and so on) are not in `src/`. They live directly in `skill/skeleton/`. The forge edition uses some of them too, and bundling copies them over.
- `native/raster/`: Rust code that renders SVG to pictures, compiled to `src/pptx/raster.wasm`.
- `tests/`: the tests. [`tests/README.md`](tests/README.md) (in Chinese) explains how to run and write them.
- `scripts/`: small tools for bundling, installing and development.
- `.claude/skills/verify-deck-skeleton/`: a checklist Claude Code follows to verify the HTML edition's page features one by one in a real browser.

Install dependencies, run the tests, check types, lint, format:

```sh
bun install
bun test
bun run typecheck
bun run lint
bun run lint:types
bun run format
```

`bun test` runs every test, one file after another, and takes about an hour on the author's machine. `bun test --parallel=3` runs three test files at a time: the tests that need no browser then finish in about ten minutes instead of half an hour. Tests that need a browser use the one that the `CHROME` environment variable points to. Without it they are not skipped, they fail, unless the machine has the `ego-browser` command, which is how the author's machine drives them (see [`tests/README.md`](tests/README.md)). Day to day, run only the test files for what you changed, for example `bun test tests/newdeck.test.ts`.

`bun run lint` checks every hand-written script for mistakes and unused code. `bun run lint:types` reads the types as well, and finds promises that nobody waits for.

`bun run format` lays out every hand-written script the same way with oxfmt, 100 columns wide. Run it before you commit: the tests fail when a file is not formatted, and `bun run format:check` lists such files without changing them. If a file is still listed after one run, run it once more. The commit that formatted the whole code base is named in `.git-blame-ignore-revs`. GitHub's blame view skips it by itself; on your machine use `git blame --ignore-revs-file .git-blame-ignore-revs`.

After changing `src/`, bundle both skills again and commit the result together with the source:

```sh
bun scripts/bundle.ts skill/skeleton
bun scripts/bundle.ts --forge skill-forge/skeleton
```

- After changing a browser file in `skill/skeleton/`, run the second command too, because the forge edition copies some of those files.
- The Bun version is recorded in `packageManager` in `package.json`. Different versions can produce a different `cli.js`, so develop and bundle with that version. The tests check that the bundled program was built from the current `src/`.
- Rust is needed only when you change `native/raster/`. Install it, run `rustup target add wasm32-unknown-unknown`, then `bun scripts/build-raster.ts`, then bundle again.
- Make changes on a branch from `versions` and merge it back into `versions`.
