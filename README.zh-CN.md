# deck-skeleton

[English](README.md) | 简体中文

给 Claude Code 用的两个做演示稿的技能（skill）。你让 Claude Code 写稿、改稿，拿到一个断网也能放的网页，也能转成能接着改的 PPTX，或者 PDF。适合这样的人：稿子交给 Claude Code 来写和改，自己用网页放映，又要给别人一份能改的 PPT。

每份稿子是一个文件夹：一页一个文件，用 git 管着。这个项目只管每份稿子都要用到的那套程序（所以叫骨架）：新建、把各页拼成一个网页、放映、审稿、导出。讲什么、字怎么写、长什么样，不归它管。

## 两个技能

仓库里有两个技能，各装各的，可以只装一个。

| | `deck-skeleton`（HTML 版） | `deck-forge`（forge 版） |
|---|---|---|
| 页面写成 | HTML，一页一个文件 | forge：这个项目自己的 JSON 格式，写每一块放在哪、多大、什么字。一页一个 `.forge` 文件 |
| PPTX 怎么来 | 从拼好的网页转。字能改；有些东西会变成图片，比如横条图、堆叠图，转完命令会列出来 | 和网页从同一份 forge 画出来，所以两边对得上 |
| 手上已有的 PPT | 页面搬不进来。客户或公司的 PPT 模板可以拿来取配色和字体，转 PPTX 时当底版 | 整份搬进来接着改。搬不了的（比如 SmartArt）逐条列出来，原位留一个虚线框。也能只导入模板 |
| 什么时候用 | 版式想用 HTML 和 CSS 自己写 | 稿子要在 PowerPoint 里接着改，或者要从一份现成的 PPT 开始 |

两个都有的：

- 放映：翻页、触屏、全屏、中英切换、总览、讲稿、讲者视图。
- 审稿：在页面上写批注。同一份稿子能分对内、对外来出，只给自己人看的内容不进对外的文件。
- 改稿：开着本地服务时，直接在网页上改字、拖动、换图。每次拼工作版，内容有变就自动留一份存档（那一刻整份稿子的样子），可以退回去。
- 交付：查版面（比如字有没有超出框），转 PPTX，转 PDF。

forge 版另外有：

- 在网页上加文字框、形状、表格、图片和现成的组件。
- 一页留几个方案，换着看。
- 在网页上写一句要怎么改，交给正在等着的 Claude Code 去改；改完能把这一次的改动撤掉。
- 几个人一起做一份稿子：把稿子打包成一个 `.deck` 文件发给同事，同事改完只把改动发回来，你一样一样看过、挑着收。
- 请只有浏览器的人提意见：导出一份能写批注的网页，对方写完把批注文件发回来，你收进稿子。

## 要装什么

- Claude Code。技能是给它用的；不用它也可以自己跑下面的命令。
- [Bun](https://bun.com) 1.4.5 或更新。所有命令都用它跑。
- git。没有它不能新建稿子：每份稿子自己是一个 git 仓库，存档也记在里面。头一回用 git，先设好名字和邮箱（`git config --global user.name "名字"` 和 `git config --global user.email "邮箱"`），不然 `new` 在建任何东西之前就停下，并把这两条命令打印出来。
- Chrome，Chromium 和 Edge 也行。查版面、转 PDF 要用；HTML 版转 PPTX 也要用；forge 版的页面里嵌了网页块（一小块能动的网页，比如能点的图表）、又没配静止图时，用它截一张。
- LibreOffice，可以不装。从 v0.26.0 起，forge 版导入 PPT 时用它把搬进来的版式和原模板对照，并把 EMF、WMF 这两种老格式的图片转成 PNG。没装就跳过这两步，输出里会说。

目前只在 macOS 上用过，Linux 和 Windows 上没跑过。安装脚本用到 `/bin/dash` 和 `rsync`，macOS 自带。

技能的说明、程序打印的提示和更新记录都是中文。稿子本身可以是中文、英文或中英双语。

## 怎么装

把仓库拉下来，用 `scripts/release.sh` 从一个版本标签（tag）装。它只装打了标签的版本，不装开发到一半的代码。

```sh
git clone https://github.com/leonxia1010/deck-skeleton.git
cd deck-skeleton
TAG=$(git tag --sort=-v:refname | head -n 1)
```

这样取到的 `TAG` 是最新的版本标签，比如 `v0.34.0`。要装旧版，换成那个标签：`TAG=v0.33.0`。

HTML 版，装成 `deck-skeleton`：

```sh
DECK_SKELETON_INSTALL="$HOME/.claude/skills/deck-skeleton" scripts/release.sh "$TAG"
```

forge 版，装成 `deck-forge`：

```sh
DECK_SKELETON_SKILL=skill-forge DECK_SKELETON_INSTALL="$HOME/.claude/skills/deck-forge" scripts/release.sh "$TAG"
```

- 想先看会动哪些文件，在命令最后加 `--dry-run`。它不改任何东西。
- `DECK_SKELETON_INSTALL` 是装到哪，照上面写就行：`~/.claude/skills/` 是 Claude Code 找个人技能的地方。装到别处的话，脚本会在 `~/.claude/skills/` 下建一个指过去的软链（相当于快捷方式）；软链想放别处，用 `DECK_SKELETON_LINK` 指定。不写 `DECK_SKELETON_INSTALL`，会装进脚本里写的默认目录，那是作者自己电脑上的摆法。
- 回上一版：把 `TAG` 换成旧标签，再装一次。
- 装过的目录再装，里面会换成和那个标签一模一样，自己放进去的文件会被删掉，所以别往里面放东西。
- 脚本会拒绝、不装的情况：标签不存在；安装目录里已经有东西，又不是这个脚本装的。本机的 Bun 和这个标签打包时用的 Bun 是同一个版本时，它还会核对标签里打包好的程序是不是源码打出来的，对不上也不装；版本不同就只提醒一句没核对，照常装。

## 怎么用

装好以后新开一个 Claude Code 会话，直接说要做什么，比如「新建一份演示稿」「把这份 PPT 搬进来接着改」「转成 PPT」。它会照技能里写的去跑命令。

也可以自己跑。新建一份稿子（这里用 forge 版；HTML 版把路径里的 `deck-forge` 换成 `deck-skeleton`）：

```sh
bun ~/.claude/skills/deck-forge/skeleton/cli.js new my-deck --title "标题"
```

只有 forge 版能从一份现成的 PPT 开始。这是另一种新建，目录要不存在或是空的：

```sh
bun ~/.claude/skills/deck-forge/skeleton/cli.js new my-deck --from 原稿.pptx
```

同事打包发来的 `.deck` 文件也这样打开，`--from` 后面写那个文件。

v0.29.0 起，用 HTML 版做的稿子也这样转过来：`--from` 后面写那份稿子的文件夹。要本机有浏览器。转出来的每一页都和老的比过，没搬过来的会列出来，老稿子不动。

新建完，稿子目录里就有一份拼好的 `index.html`，双击就能看。用 `--title` 新建的稿子自带几页示范页，照着改。之后的命令都在稿子目录里跑：

| 命令 | 做什么 |
|---|---|
| `bun skeleton/cli.js serve` | 开本地服务。打开它打印的地址，在浏览器里看稿、改稿、写批注。按 Ctrl+C 停 |
| `bun skeleton/cli.js build` | 重拼工作版 `index.html`。全部内容都在里面，包括讲稿、批注和只给自己人看的部分 |
| `bun skeleton/cli.js build --final` | 拼对外版，发给客户用这一份。它是另一个文件，默认和稿子目录同名（`my-deck.html`） |
| `bun skeleton/cli.js check` | 查版面，比如字有没有超出框 |
| `bun skeleton/cli.js pptx` | 转 PPTX |
| `bun skeleton/cli.js pdf` | 转 PDF |
| `bun skeleton/cli.js import-template 模板.pptx` | 只有 forge 版：把一份 PPT 模板的母版和版式搬进来 |
| `bun skeleton/cli.js pack` | 只有 forge 版：把整份稿子打包成一个 `.deck` 文件，发给同事。同事那边用 `pack --back` 只把改动发回来 |
| `bun skeleton/cli.js take 文件.deck` | 只有 forge 版：看同事发回了什么；后面写上页名就收进来。也能从另一份稿子拿几页 |
| `bun skeleton/cli.js build --review` | 只有 forge 版：导出一份能写批注的网页，给只有浏览器的人 |

全部命令和页面的写法，在每个技能自己的说明里：

- HTML 版：[`skill/SKILL.md`](skill/SKILL.md)，页面写法见 [`skill/references/page-conventions.md`](skill/references/page-conventions.md)。
- forge 版：[`skill-forge/SKILL.md`](skill-forge/SKILL.md)，页面写法见 [`skill-forge/references/forge-conventions.md`](skill-forge/references/forge-conventions.md)，几个人一起做一份稿子见 [`skill-forge/references/forge-handoff.md`](skill-forge/references/forge-handoff.md)。

## 版本和升级

- 发过的版本都是标签，像 `v0.34.0`。每一版改了什么、已有的稿子要不要动、怎么验的，写在 [`CHANGELOG.md`](CHANGELOG.md)。
- `main` 和 `versions` 两个分支是开发中的最新，比最新的标签多一些还没发版的改动，列在 `CHANGELOG.md` 最上面的「还没发版」。
- 每份稿子自带一份骨架程序：稿子目录里的 `skeleton/`，版本写在 `skeleton/VERSION`。所以装了新版技能，已有的稿子不会跟着变。

要升哪一份稿子，对它跑一次 `upgrade`。HTML 版的稿子用 `deck-skeleton` 那一份：

```sh
bun ~/.claude/skills/deck-skeleton/skeleton/cli.js upgrade my-deck
```

forge 版的稿子用 `deck-forge` 那一份：

```sh
bun ~/.claude/skills/deck-forge/skeleton/cli.js upgrade my-deck
```

- 它换掉那份稿子的 `skeleton/` 并重拼一次，页面、图片和设置不动。
- 升级前先停掉这份稿子的本地服务。`skeleton/` 里有没提交的改动时它不升，先提交或还原。
- 升完打开看一眼，没问题再提交。
- 两份别混用。从 v0.26.0 起，HTML 版升级时碰到 forge 版的稿子，动手之前就拒绝。v0.25.2 和更早的版本会先换掉它的 `skeleton/` 再报错；碰上过的，用 git 把 `skeleton/` 还原。

## 许可

还没有选定许可，仓库里没有 LICENSE 文件。

## 改这个项目的代码

只用技能的话，这一节不用看。

仓库里有什么：

- `skill/`：HTML 版技能。`SKILL.md` 是给 Claude Code 读的说明，`references/` 是页面写法，`skeleton/` 是装进每份稿子的程序，`template/` 是新稿子自带的示范页和设置。
- `skill-forge/`：forge 版技能，结构一样。
- `src/`：命令行程序的源码（TypeScript）。`src/deck/` 是 HTML 版和两版共用的部分，`src/forge/` 是 forge 版，`src/pptx/` 写 PPTX。两个技能里的 `skeleton/cli.js` 是它打包出来的。
- HTML 版在浏览器里跑的文件（`shell.js`、`edit.js`、`deck.js` 这些）不在 `src/`，直接写在 `skill/skeleton/` 里。forge 版也用其中几个，打包时拷过去。
- `native/raster/`：把 SVG 画成图片的 Rust 代码，编成 `src/pptx/raster.wasm`。
- `tests/`：测试。怎么跑、怎么写见 [`tests/README.md`](tests/README.md)。
- `scripts/`：打包、安装和开发用的小工具。
- `.claude/skills/verify-deck-skeleton/`：在真浏览器里逐项验收 HTML 版页面功能的清单，给 Claude Code 用。

装依赖、跑测试、查类型、查代码毛病、排代码：

```sh
bun install
bun test
bun run typecheck
bun run lint
bun run lint:types
bun run format
```

`bun test` 一个接一个跑全部测试，在作者的电脑上要一个小时上下。`bun test --parallel=3` 一次同时跑三个测试文件：不用浏览器的那些测试，这样十分钟左右跑完，一个接一个要半个小时。用到浏览器的测试，用环境变量 `CHROME` 指的那个浏览器；没设的话它们不是跳过，而是失败，除非本机有 `ego-browser` 命令（作者的电脑就是经它跑的，见 [`tests/README.md`](tests/README.md)）。平时只跑改到的那几个文件，比如 `bun test tests/newdeck.test.ts`。

`bun run lint` 查所有手写的脚本，找写错的地方和没用到的代码。`bun run lint:types` 还会看类型，找出没人等结果的 promise。

`bun run format` 用 oxfmt 把所有手写的脚本排成同一种样子，一行最宽 100 个字符。提交之前跑一遍：有文件没排好，测试就不过；`bun run format:check` 只列出没排好的文件，不改它们。跑过一遍还有文件被列出来，就再跑一遍。把整个仓库排了一遍的那次提交记在 `.git-blame-ignore-revs` 里：GitHub 上看每行是谁改的会自动跳过它，本机用 `git blame --ignore-revs-file .git-blame-ignore-revs`。

改了 `src/`，两个技能都要重新打包，和源码一起提交：

```sh
bun scripts/bundle.ts skill/skeleton
bun scripts/bundle.ts --forge skill-forge/skeleton
```

- 改了 `skill/skeleton/` 里在浏览器里跑的文件，也要跑第二条，因为 forge 版拷了其中几个。
- Bun 的版本写在 `package.json` 的 `packageManager`。不同版本打出来的 `cli.js` 可能不一样，所以开发和打包都用这一版。测试会核对打包好的程序是不是这份 `src/` 打出来的。
- 只有改 `native/raster/` 才要 Rust。装好后跑 `rustup target add wasm32-unknown-unknown`，再跑 `bun scripts/build-raster.ts`，然后重新打包。
- 改动从 `versions` 开分支做，做完合并回 `versions`。
