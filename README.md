# deck-skeleton：HTML 演示稿骨架技能（开发仓库）

一句话：这里是骨架技能的开发仓库。`skill/` 里是装出去给 Claude Code 用的技能本体，其余是开发用的东西。

状态：现在是 v0.17.0（2026-12-08）。程序已从 Python 换成 TypeScript，用 Bun 跑，整套工具不再要 Python。各版本做了什么见 `CHANGELOG.md`。

技能名 `deck-skeleton` 是暂名，Leon 可以改。改名要同时改 `scripts/release.sh` 里的两个默认路径。

## 目录

- `skill/`：技能本体（`SKILL.md`、骨架代码、打包好的 `skeleton/cli.js`）。发布时只装这一个目录。
- `src/`：程序源码（TypeScript）。`bun scripts/bundle.ts skill/skeleton` 把它打包成 `skill/skeleton/cli.js`。
- `native/raster/`：把 SVG 画成图片的 Rust 代码，编出 `src/pptx/raster.wasm`。
- `tests/`：黑盒测试，怎么跑、怎么写见 `tests/README.md`。
- `scripts/release.sh`：把某个版本装到安装目录。
- `docs/`：功能对照表、设计记录。
- `CHANGELOG.md`：每个版本改了什么。

## 开发要装什么

- **Bun**：版本写在 `package.json` 的 `packageManager`，现在是 1.4.5。不同版本的 Bun 打出的 `cli.js` 可能不一样，所以开发和打包都用这个版本。换 Bun 时重新打包，并一起改这一行。装好后在仓库里跑 `bun install`。
- **git**：新建稿子要用。
- **Chrome**：查版面、转 PPT 要用。测试里要 Chrome 的几组，没有 Chrome 就跳过，并打一行说跳过了哪几组。
- **officecli**（可以不装）：装了，转 PPT 后顺手校验 PPTX，测试里校验那几项也会跑；没装就跳过。
- **Rust 和 wasm32 目标**：只有改 `native/raster/` 才要。装好 Rust 后跑 `rustup target add wasm32-unknown-unknown`，再跑 `bun scripts/build-raster.ts`。它编出 `src/pptx/raster.wasm`，再打包一次才进 `skill/skeleton/`。

跑测试：`bun test`。查类型：`bun run typecheck`。

## 版本管理

类比：这个仓库是厨房，安装目录是端上桌的菜。厨房里做到一半的东西不上桌，上桌的每一道都有编号，不好吃就换回上一道。

1. **正在用的和正在改的分开。** Leon 用的是安装目录 `~/Documents/DevSpace/Skills/06-slides/deck-skeleton/`，`~/.claude/skills/deck-skeleton` 软链到它。安装目录只由 `scripts/release.sh` 从版本标签导出，不手改。所以这个仓库改到一半，不影响正在做的稿子。
2. **一次提交只做一件事。** 说明写清改了什么。提交前看 `git status`，只加自己这次改的文件。
3. **能用的版本打标签**，格式 `v0.次.修`。改了页面写法或稿子目录结构、旧稿子要跟着动的，升「次」；其余升「修」。打标签的同一次提交里在 `CHANGELOG.md` 写一段：改了什么，已有的稿子要不要动、怎么动。
4. **回上一版**就是拿旧标签再装一次。新版不如旧版时先回去，再查原因。
5. **稿子记下自己用的骨架版本。** 用骨架建的每份稿子，骨架代码和稿子内容分开放，稿子目录里有一个文件写着骨架版本。升级骨架只换骨架那一份，不碰内容。
6. **两条线各管各的仓库。** 这个仓库只归骨架这条线改。方法论和故事线在 `~/Documents/DevSpace/Projects/deck-method/`，从这边只读不写。

## 发布命令

```sh
# 先试跑，看会动哪些文件（不改任何东西）
scripts/release.sh v0.2.0 --dry-run

# 正式装。第一次装之前先告诉 Leon 装到哪
scripts/release.sh v0.2.0

# 回上一版：拿旧标签再装一次
scripts/release.sh v0.1.0
```

脚本的保护，下面几种情况直接拒绝：

- 标签不存在。
- 标签里没有 `skill/SKILL.md`。
- 安装目录有内容，但不是它装的。
- 标签里的 `skill/skeleton/cli.js` 不是这个标签的 `src/` 打出来的。所以打标签前先跑 `bun scripts/bundle.ts skill/skeleton` 并提交。
- 标签的 `skill/skeleton/` 里有旧文件：打包不再产出、`src/` 里也没有哪里按名字读的。

标签里记着打包用的 Bun 版本（`package.json` 的 `packageManager`）。本机 Bun 和它不同时，逐字节核对做不了。脚本只提示包是哪个版本打的、要核对该装哪个版本，然后接着装，不拦。没记版本的旧标签照旧核对。

软链只在不存在时新建，已有的不动。安装目录现在装的就是这个脚本装的。

装 forge 版的技能（`skill-forge/`，装成 `deck-forge`）：`DECK_SKELETON_SKILL=skill-forge scripts/release.sh <版本标签>`。检查和上面一样，对的是 `skill-forge/`。
