---
name: verify-deck-skeleton
description: 在真浏览器里操作 deck-skeleton 的编辑视图（本地服务 serve.py 起的网页），像用户一样点、拖、打字、保存，再看页面和源文件，证明改动真的生效。改了 skill/skeleton/ 里的 shell.js、edit.js、edit.py、serve.py、build.py、check.py、layout.js，或改了 skill/template/ 的示范页之后，在说「做完了」之前用。也用于复现用户说的「页面上某个操作不对」。
---

# 验证 deck-skeleton

deck-skeleton 是一套 HTML 演示稿的骨架。用户碰到的东西有两样：

- **编辑视图**（主要）：在稿子目录里起 `skeleton/serve.py`，浏览器打开就是。样子照 PowerPoint，能改字、拖位置、改大小、换图、加删列表项和表格行、保存、撤销。
- **命令行**：`new_deck.py` 建稿子，`build.py` 拼装，`check.py` 查版面，`topptx.py` 转 PPT。

单元测试（`python3 -m unittest discover -s tests`）只证明「改源文件」那一半。页面上的手势、提示、撤销、选中框，只有在浏览器里走一遍才算数。

先读 `features/README.md`，再照对应功能那一份做。

## 规矩

- **只操作这次验证自己起的稿子**。用户的真稿子、用户浏览器里开着的标签页、别的端口上的本地服务，一律不碰。
- **这个仓库是公开的**。证据、日志、提交说明里不写客户名和真稿子里的字。提到真稿子只说「研讨稿」「报价稿」。
- 用浏览器之前先跑一次 `ego-browser skill`，照它的说明用。下面的脚本开头已经按它写好。

## Launch：起一份验证用的稿子

```sh
export VERIFY_HOME=<这次会话的临时目录>/verify
sh ${CLAUDE_SKILL_DIR}/scripts/launch.sh <名字> <端口>
```

- `<名字>` 随便起，一次验证一个，比如 `drag`。`<端口>` 选一个没人用的，比如 8811。两次验证用不同的名字和端口就能同时跑。
- 它做的事：没有稿子就用 `new_deck.py` 新建一份中英双语的示范稿；把仓库里现在的 `skill/skeleton/` 同步进稿子；拼装；把这时的样子提交成「验证起点」；起本地服务；等到 `/api/mtime` 有回应才算起好。
- 打印出「起好了」和四个位置（地址、稿子、证据、脚本开头）就是能用了。
- **改了骨架代码以后重跑同一条命令**。它会重新同步、重拼、重启服务，稿子里已经保存的改动留着。
- 要在真稿子的拷贝上验：第三个参数给稿子目录，`launch.sh <名字> <端口> <稿子目录>`。它拷一份再升级骨架，不动原稿。真稿子的位置在 `tests/samples.local.json` 里（键 `sample`、`round1`），从那个路径往上找到有 `deck.json` 的那一层。
- `VERIFY_HOME` 不设时用 `$TMPDIR/verify-deck-skeleton`。
- 要验 TypeScript 写的新程序：前面加 `DECK_IMPL=bun`，和测试一样，不写是 `python`。它把仓库现在的 `src/` 打包成 `cli.js`（加一个截字体用的 `.wasm`）放进稿子的 `skeleton/`，用 `bun skeleton/cli.js build` 拼装、`bun skeleton/cli.js serve` 起服务。打包而不是直接跑 `src/cli.ts`，是因为同事拿到的稿子里就是这样跑的，也不靠仓库的 `node_modules`。改了 `src/` 以后重跑同一条命令。新建、升级、查版面、转 PPT 新程序还没有，照旧走 Python。

## Doctor：这份稿子值不值得操作

```sh
sh ${CLAUDE_SKILL_DIR}/scripts/doctor.sh <名字>
```

只读。查五样：稿子在、服务进程在跑、端口是这个进程的、地址有回应、稿子里的骨架和仓库现在的一样（用新程序时还查 `cli.js` 不比 `src/` 旧）。有一样不行就退出码 1，并说怎么办。页面行为和你刚改的代码对不上时，先跑它。

## Drive：在浏览器里操作

脚本写成一段 JavaScript，接在 `launch.sh` 生成的脚本开头后面，交给 `ego-browser nodejs`：

```sh
R=$VERIFY_HOME/<名字>
cat $R/prelude.js - <<'JS' | ego-browser nodejs 2>&1 | tee $R/evidence/<功能>.log
await open(5);
const p = await point(".card h3", 1);
await drag(p, [60, 80]);
console.log(await where(".card"), "|", await saveState());
await shot("card-moved");
await done();
JS
```

脚本开头给的东西：

| 名字 | 做什么 |
| --- | --- |
| `open(页号, 语言)` | 打开编辑视图的那一页。语言不写是中文，英文写 `"en"`。会开始记页面上的脚本错误 |
| `point(选择器, 第几个, 横向偏移)` | 当前页上那个元素里的一个屏幕坐标，默认靠左 40 像素、竖向居中 |
| `click(坐标)` `drag(坐标, [横, 竖])` | 真鼠标事件。`drag` 的位移是屏幕像素，分 8 步挪 |
| `dbl(坐标)` `shiftClick(坐标)` | 双击；按住 Shift 点一下 |
| `dragTo(起点, 终点)` | 从一个屏幕坐标按住拖到另一个，分 10 步。拉框多选用它 |
| `onText(选择器, 第几个, 横向比例, 竖向比例)` | 那一段字看得见的字上的一个点（不是整行的框），默认字的正中。点一行、按住一行拖用它 |
| `at(横, 竖)` | 页面像素（1920×1080）换成屏幕坐标。从空白处起拉框用它 |
| `inkOf(选择器)` | 这些字看得见的那一块的位置，`横,竖,宽,高`，页面像素 |
| `picked()` | 选中几样、各是什么标签：`选中 2 样[p,p]`；打字时前面加 `打字中<p>` |
| `guides()` | 拖的时候显示着的红色对齐线有几条 |
| `ribbon(字)` `menuItem(字)` | 工具条上某个按钮、弹出菜单里某一项的坐标 |
| `key("Meta+z")` `type("字")` | 真键盘事件 |
| `handle("se")` | 选中框八个圆点之一的坐标：`nw n ne e se s sw w` |
| `where(选择器)` | 这些元素在页面上的位置和大小，单位是页面像素（1920×1080），格式 `横,竖,宽,高` |
| `saveState()` | 标题栏的保存状态：`已保存`、`有 N 处没保存`、`正在保存…` |
| `toast()` `status()` | 页面中间弹出的提示；底部状态栏的字 |
| `selected()` | `打字中<p>`、`选中<div>`、`什么都没选` |
| `save()` | 按 `⌘S` 并等 1.5 秒 |
| `errors()` | 打开以后页面上出过的脚本错误，应该是 `[]` |
| `shot(名字)` | 截图存进证据目录 |
| `done()` | 关掉这次验证开的标签页。每段脚本最后都要调 |

页面上认东西用这些，不用坐标猜：

- 当前页：`.slide.on`。能打字的一段：`.slide.on [data-t][data-e]`。
- 选中的东西带 class `sh-sel`（多选时几样都带），正在打字的那段带 `ed-cur`，改了没保存的那段带 `ed-dirty`。
- 选中一样时外面是 `#sh-box`；选中几样时每样外面一个 `#sh-marks i`。拉框时的虚线框 `#sh-lasso`，拖动时的红色对齐线 `#sh-guides i`。
- 点法：点一下选中整块（卡片、框、图、竖线）；再点里面的一行选中这一行；再点一下进去打字。双击字直接打字。不在任何框里的字（老写法的页面、标题）点一下就打字。`Esc` 往外退一层。
- 选中框 `#sh-box`，圆点 `#sh-box .sh-h-se` 这类。
- 保存状态 `.sh-save`，提示 `#toast.open`，状态栏 `#sh-status`，右栏 `#rv`，右栏里的位置大小输入框 `#rv input.sh-num`。
- 示范稿的页号：1 封面、2 文字、3 表格、4 图表、5 卡片。

## Evidence：什么算证明

证据放在 `$VERIFY_HOME/<名字>/evidence/`。一次证明要有三样：

1. **动作和动作之后的状态**：脚本打印的 `where`、`saveState`、`selected`、`toast`，用 `tee` 存成 `<功能>.log`。只有最后一张截图不算。
2. **源文件真的变了，而且只变了该变的**：

   ```sh
   git -C $R/deck diff --stat -- pages assets > $R/evidence/<功能>.stat
   git -C $R/deck diff -- pages assets > $R/evidence/<功能>.diff
   tail -20 $R/deck/review/changes.md > $R/evidence/<功能>.changes.md
   ```

   页面上显示对了不等于写进去了。保存以后一定看 `git diff`。
3. **截图**：`shot("名字")`。读图前先缩小或裁出要看的那一块。

标准：

- 走用户真的会走的路：真鼠标、真键盘、真保存。不直接调 `D.ed.set`、不直接打 `/api/save`。
- `errors()` 不是 `[]` 就不算过。
- 撤销类的证明要做到「再保存一次以后 `git diff` 是空的」。
- 在真稿子拷贝上验时，证据里只留数字和标签名，不留稿子里的字。`.diff` 文件不存，只存 `.stat`。

## Cleanup：收尾

```sh
sh ${CLAUDE_SKILL_DIR}/scripts/cleanup.sh <名字>
```

只停 `launch.sh` 记下的那个进程（先核对它确实是 `skeleton/serve.py` 或 `skeleton/cli.js serve`），删掉稿子和日志。**证据目录留着**，命令最后会列出里面的文件。脚本里忘了 `done()` 留下的标签页，用 `ego-browser` 的任务空间关掉，不要关用户的标签页。

## Helpers

| 文件 | 用法 |
| --- | --- |
| `scripts/launch.sh` | `sh launch.sh <名字> <端口> [稿子目录]`，可以反复跑 |
| `scripts/doctor.sh` | `sh doctor.sh <名字>`，只读，退出码 0 是可以用 |
| `scripts/cleanup.sh` | `sh cleanup.sh <名字>`，留证据 |
| `scripts/prelude.js` | 不直接用。`launch.sh` 把地址和证据目录写在它前面，生成 `$VERIFY_HOME/<名字>/prelude.js` |

## 隔离

- 每次验证有自己的稿子目录和端口，可以几份同时跑。
- 一份稿子同一时间只让一段脚本操作。两段脚本同时点同一个页面，保存会互相打架。
- 端口被别的程序占着时 `launch.sh` 直接报错，不会去停别人的进程。
