# deck-skeleton

给 Claude Code 用的两个做演示稿的技能（skill）。一份稿子是一个文件夹，页面一页一个文件，放在 git 里。一条命令把它拼成一个断网也能放的网页，再一条命令转成能接着改的 PPTX，或者 PDF。

Two Claude Code skills for building slide decks. Pages are files in a git folder, the deck builds into one offline HTML file you present from, and it exports to editable PPTX and to PDF. The docs are in Chinese.

它只管稿子的骨架：新建、拼装、放映、审稿、导出。讲什么、字怎么写、长什么样，不归它管。

## 两个技能

仓库里有两个技能，各装各的，可以只装一个。

| | `deck-skeleton`（HTML 版） | `deck-forge`（forge 版） |
|---|---|---|
| 页面写成 | HTML，一页一个文件 | forge（一种 JSON），一页一个文件 |
| PPTX 怎么来 | 从拼好的网页转 | 和网页从同一份 forge 画出来，所以两边对得上 |
| 手上已有的 PPT | 搬不进来 | 整份搬进来接着改，也能只导入客户的模板 |
| 什么时候用 | 版式想用 HTML 和 CSS 自己写 | 稿子要在 PowerPoint 里接着改，或者要从一份现成的 PPT 开始 |

两个都有的：

- 放映：翻页、触屏、全屏、中英切换、总览、讲者备注、讲者视图。
- 审稿：在页面上写批注；对内、对外两种版本，只给自己人看的内容不进发出去的文件。
- 改稿：开着本地服务时，直接在网页上改字、拖动、换图；每次拼装自动留一份存档，可以退回以前的样子。
- 交付：查版面（比如字有没有超出框），转 PPTX，转 PDF。

forge 版另外有：在网页上加文字框、形状、表格、图片和现成的组件，一页留几个方案换着看，把一句话交给 AI 去改、改完可以逐处撤销。

## 要装什么

- Claude Code。技能是给它用的；不用它也可以自己跑下面的命令。
- [Bun](https://bun.com) 1.4.5 或更新。所有命令都用它跑。
- git。每份稿子自己是一个 git 仓库，存档也记在里面。
- Chrome。查版面、转 PDF 要用；HTML 版转 PPTX 也要用。
- LibreOffice，可以不装。forge 版导入 PPT 时用它把搬进来的版式和原模板对照，并把 EMF、WMF 图片转成 PNG。没装就跳过这两步，输出里会说。

目前只在 macOS 上用过。

## 怎么装

把仓库拉下来，用 `scripts/release.sh` 从一个版本标签装。它只装打了标签的版本，不装开发到一半的代码。

```sh
git clone https://github.com/leonxia1010/deck-skeleton.git
cd deck-skeleton
git tag --sort=-v:refname | head -n 1     # 最新的版本标签，下面写成 <标签>

# HTML 版，装成 deck-skeleton
DECK_SKELETON_INSTALL="$HOME/.claude/skills/deck-skeleton" scripts/release.sh <标签>

# forge 版，装成 deck-forge
DECK_SKELETON_SKILL=skill-forge DECK_SKELETON_INSTALL="$HOME/.claude/skills/deck-forge" scripts/release.sh <标签>
```

- 想先看会动哪些文件，在命令最后加 `--dry-run`。它不改任何东西。
- `DECK_SKELETON_INSTALL` 是装到哪。不写的话，装到脚本里写的默认目录（作者自己电脑上的目录），再在 `~/.claude/skills/` 下建一个指过去的软链。
- 回上一版：拿旧标签再装一次。
- 标签不存在、安装目录里有不是它装的东西、标签里打包好的程序和这个标签的源码对不上，这几种情况脚本会拒绝，不装。

## 怎么用

装好以后在 Claude Code 里直接说，比如「新建一份演示稿」「把这份 PPT 搬进来接着改」「转成 PPT」，它会照技能里写的去跑命令。也可以自己跑：

```sh
# 新建一份稿子（这里是 forge 版；HTML 版把 deck-forge 换成 deck-skeleton）
bun ~/.claude/skills/deck-forge/skeleton/cli.js new my-deck --title "标题"

# 只有 forge 版：从一份现成的 PPT 开始
bun ~/.claude/skills/deck-forge/skeleton/cli.js new my-deck --from 原稿.pptx

cd my-deck
bun skeleton/cli.js serve          # 开本地服务，在浏览器里看稿、改稿、写批注
bun skeleton/cli.js build          # 拼工作版 index.html
bun skeleton/cli.js build --final  # 拼发给别人的对外版
bun skeleton/cli.js check          # 查版面
bun skeleton/cli.js pptx           # 转 PPTX
bun skeleton/cli.js pdf            # 转 PDF
```

新建出来的稿子自带几页示范页，照着改。全部命令和页面的写法，在每个技能自己的说明里：

- HTML 版：[`skill/SKILL.md`](skill/SKILL.md)，页面写法见 [`skill/references/page-conventions.md`](skill/references/page-conventions.md)。
- forge 版：[`skill-forge/SKILL.md`](skill-forge/SKILL.md)，页面写法见 [`skill-forge/references/forge-conventions.md`](skill-forge/references/forge-conventions.md)。

## 版本和升级

- 发过的版本都是标签，像 `v0.25.1`。每一版改了什么、已有的稿子要不要动、怎么验的，写在 [`CHANGELOG.md`](CHANGELOG.md)。
- `main` 和 `versions` 两个分支是开发中的最新，会比最新的标签多一些还没发版的改动。这些改动列在 `CHANGELOG.md` 最上面的「还没发版」。
- 每份稿子自带一份骨架：稿子目录里的 `skeleton/`，版本写在 `skeleton/VERSION`。所以装了新版技能，已有的稿子不会跟着变。要升哪一份，对它跑一次 `upgrade`，它换掉那份稿子的 `skeleton/` 并重拼一次，页面、图片和设置不动：

```sh
bun ~/.claude/skills/deck-forge/skeleton/cli.js upgrade <稿子目录>
```

## 仓库里有什么

- `skill/`：HTML 版技能。`SKILL.md` 是给 Claude Code 读的说明，`references/` 是页面写法，`skeleton/` 是装进每份稿子的程序，`template/` 是新稿子的示范稿。
- `skill-forge/`：forge 版技能，结构一样。
- `src/`：程序源码（TypeScript）。`src/deck/` 是 HTML 版，`src/forge/` 是 forge 版，`src/pptx/` 写 PPTX。两个技能里的 `skeleton/cli.js` 是它打包出来的。
- `native/raster/`：把 SVG 画成图片的 Rust 代码，编成 `src/pptx/raster.wasm`。
- `tests/`：黑盒测试，怎么跑、怎么写见 [`tests/README.md`](tests/README.md)。
- `scripts/`：打包、安装和开发用的小工具。
- `.claude/skills/verify-deck-skeleton/`：在真浏览器里逐项验收页面功能的清单，给 Claude Code 用。

## 开发

```sh
bun install
bun test             # 全部测试；用到浏览器的几组，没有 Chrome 时会跳过
bun run typecheck    # 查类型

# 改了 src/ 以后重新打包，和源码一起提交
bun scripts/bundle.ts skill/skeleton
bun scripts/bundle.ts --forge skill-forge/skeleton
```

- Bun 的版本写在 `package.json` 的 `packageManager`。不同版本打出来的 `cli.js` 可能不一样，所以开发和打包都用这一版。
- 测试和安装脚本都会核对：打包好的程序是不是这份 `src/` 打出来的。
- 只有改 `native/raster/` 才要 Rust。装好后跑 `rustup target add wasm32-unknown-unknown`，再跑 `bun scripts/build-raster.ts`，然后重新打包。
- 改动在从 `versions` 开出来的分支上做，做完合并回 `versions`。`main` 跟着 `versions` 走。
