# 测试

## 怎么跑

```sh
bun test
```

一个接一个跑完全部测试，在作者的电脑上要一个小时上下。平时只跑改到的那几个文件，比如 `bun test tests/newdeck.test.ts`。

要跑一大片时加 `--parallel=3`，三个测试文件分到三个进程同时跑：

- 不开浏览器跑全部文件，量过两次：10 分钟出头跑完，同样这些测试各自花的时间加起来是 28 分钟。其中 85 个文件和一个接一个跑的那次对过，每个文件过了几项、没过几项都一样。
- 要浏览器的测试也能这样跑。量过一次：23 个文件分两个进程经 ego lite 跑，197 项全过。
- 进程数没有往上试：作者的电脑是 16 GB 内存，平时就差不多用满，所以取的 3。一个测试文件只在一个进程里跑，最长的那个文件自己要 5 分半，进程再多，总时间也短不过它。

多数是黑盒测试：只敲命令、只调本地服务的 HTTP 接口、只读写稿子目录里的文件。另有一半左右的测试文件直接引 `src/` 里的函数，只看函数给出的结果。黑盒测试被测的是仓库里的 `src/cli.ts`：

| | 命令 |
|---|---|
| 新建 | `bun src/cli.ts new <目录> --title … --langs …` |
| 升级 | `bun src/cli.ts upgrade <目录>` |
| 拼装、查版面、转 PPT | 在稿子目录里 `bun src/cli.ts build`、`check`、`pptx` |
| 本地服务 | `bun src/cli.ts serve --port N` |
| `.forge` 出 PPTX | `bun src/cli.ts forge …` |

稿子里带的是打包好的 `skill/skeleton/cli.js`。`bundle.test.ts` 查这几样：

- 它是不是现在的 `src/` 打出来的。改了 `src/` 以后跑 `bun scripts/bundle.ts skill/skeleton` 再提交。
- 用它新建一份稿子，再用稿子里的那份拼装，都不出错。
- `skill/skeleton` 里有没有旧文件：打包不再产出、`src/` 里也没有哪里按名字读的，就算旧文件。
- `package.json` 的 `packageManager` 是不是跑测试的这个 Bun。换了 Bun 重新打包时，一起改这一行。发版脚本靠它判断本机 Bun 和打包时的是不是同一个。

`tests/parser.test.ts` 对的是 `tests/parser-expected.json`：老的 Python 程序当时给出的结果，Python 那边的原文在 v0.15.0 标签里。

## 写一个黑盒测试

工具都在 `tests/harness.ts`。

```ts
import { expect, test } from "bun:test";
import { newDeck, ZH } from "./harness.ts";

test("页面上改一个字", async () => {
  await using deck = newDeck();
  const s = await deck.serve();
  const { at, inner } = await s.find("text", ZH, { text: "不用图片或符号字符冒充项目符号" });
  const out = await s.save([{ page: "text", lang: ZH, at, html: "改过的" }]);
  expect(out.saved).toEqual([0]);
  expect(deck.page("text")).toContain("<li>改过的</li>");
});
```

- `await using deck = newDeck({ title, langs, name })`：在临时目录里建一份稿子，默认标题「测试」、语言 `zh-Hans,en`、目录名「稿子」。测试结束时停掉它的本地服务，删掉临时目录，测试失败也一样。
  - 每种参数只真正新建一次，之后每个测试拿一份拷贝。
  - `deck.tmp` 是稿子的上一层目录，测试自己用。
  - 自己要临时目录用 `tempDir()`。删它之前先杀掉路径落在里面的 officecli 常驻进程（`officecli __resident-serve__`，校验 PPTX 后留下，`officecli close` 关不掉）。每个测试文件跑完，没删的也一起删。
  - 被测程序的 `TMPDIR` 指到 `deck.tmp` 下面，字体缓存、存档预览这些临时文件随稿子一起删。
- 文件：`deck.read(rel)`、`deck.bytes(rel)`、`deck.write(rel, 内容)`、`deck.has(rel)`、`deck.remove(rel)`、`deck.rename(from, to)`、`deck.json(rel)`。
- 页面按名字找：`deck.pageFile("text")` 给 `pages/02-text.html`，`deck.page("text")` 读它，`deck.swap("text", 旧, 新, 次数)` 换掉前几处，少于这个次数就报错。
- 设置：`deck.config()` 读 `deck.json`，`deck.setConfig({ pageNumber: true })` 合进去再写回。
- 源文件快照：`deck.sources()`，`pages/`、`assets/`、`master.html`、`tokens.css`、`theme.css`、`deck.json` 逐字节，拿来比恢复前后。
- 命令：`deck.run("build", "--final")` 回 `{ code, out, err }`，不管退出码；`deck.runOk("build")` 退出码不是 0 就报错，回标准输出。命令名：`build`、`check`、`pptx`、`tokens`。
- `deck.git(...)` 在稿子目录里跑 git，回标准输出。
- 本地服务：`const s = await deck.serve({ lan, env, port })`，不给 `port` 就自己找空的端口，能应答了才返回。停掉以后在原来的端口上再起一个：`deck.serve({ port: s.port })`。`env` 合进服务的环境变量，比如把 `PATH` 指到一个假的 `open`。
  - `s.get(path)`、`s.post(path, body)`、`s.put(path, body)` 回 `{ status, body }`，回的是 JSON 就已经解析好。要换请求格式或主机，加第三个参数 `{ kind, host }`。
  - `s.save(edits, by)` 发 `/api/save`，不是 200 就报错。
  - `s.find(page, lang, { text, tag, nth })` 照浏览器的算法算出改字要带的 `at`，再给出那个元素里面的源码 `inner`。`s.at(...)` 只要 `at`。都从 `/api/page` 拿当前的页面。
  - `s.log()` 是服务到现在为止的输出。`s.stop()` 可以提前停。
- `stamped(页面源码)`：`/api/page` 拿到的一页里带编号的元素，按顺序给出编号 `e`、标签、折好空白的字、是不是能在页面上改的一段字（`data-t`）、在不在讲稿里。
- `until("说明", async () => 值或 false)`：等后台的事做完，默认 10 秒，超时报错。
- `builtConfig(html)`：拼出来的网页里 `window.DECK` 那一行，解析好。
- `hasChrome()`：本机有没有 Chrome，直接问 `src/deck/chrome.ts` 的 `findChrome`。
- 测试用哪个浏览器由 `tests/setup.ts` 定：设了环境变量 `CHROME` 就用它；没设、本机有 `ego-browser` 就走 `tests/ego-chrome.ts` 转到 ego lite；两样都没有就不启动任何浏览器，要浏览器的测试会失败。测试不会自己去找本机的 Chrome。
- 窗口被盖住或收起来时，ego lite 收到一帧没有变化的画面会跳过不画，截图就一直等不到回应。所以 `tests/ego-chrome.ts` 截图时同时开着录屏：录屏要取每一帧，浏览器就得画出来。这样还是偶尔会等不到（量到过 480 张里 1 张），所以截图 2 秒没回应就重截一次，时限逐次放宽到 4、8、15 秒；只开重截、不开录屏时，60 张里 52 张第一次等不到，重截一次都截到了。同一个页面的指令在 ego lite 里是排队的，卡住的那张没超时之前，别的指令插不进去。`ego-chrome.test.ts` 看着这件事。
- 测试默认不启动 LibreOffice：`tests/setup.ts` 把没设的 `SOFFICE` 指到一个不存在的程序，导入模板的清单里就写「没和原模板对照过」。要真的对照的测试用 `office()` 找本机那个，照产品自己的找法，再传给被测程序的 `SOFFICE`；找不到就用 `skipping` 跳过并写明。
- 假浏览器 `tests/fake-browser.ts`：把被测程序的 `CHROME` 指到它，`BROWSERS` 指到一个文件，每开一次往里写一行进程号。截图永远回同一张小图，网页里有 `tests/never.ts` 的那句话就一直加载不完。测浏览器开了几次、停没停，用它，不用真的。
- `skipping(文件名, { 组名: 跳过的原因 })`：原因不是空的组，在一行里打出来，原样回给你，接着写 `describe.skipIf(!!SKIP.组名)`。要 Chrome、要真稿子的组都这样写，跳过了看得见。
- `upgrade(目录)`：升级一份稿子，回 `{ code, out, err }`。
- 转 PPT：`pptx --keep` 会在输出里写「中间文件在 …」，那个目录里有每种语言的 `.forge`（JSON）和截的图。转出来的 PPTX 用 `tests/pptx.ts` 的 `readPptx` 读回每页的形状、字、讲稿和参考线，`compare(对照, 转出来)` 逐个形状比，回差了的地方。
- 真稿子：`topptx.test.ts` 的 `Sample` 和 `Round1` 从 `tests/samples.local.json`（不进仓库）读真稿子和对照 PPTX 在本机的位置。在 worktree 里跑时，这份清单不在 worktree 里，就读主仓库的那份（`scripts/decks.ts` 的 `SAMPLES`）。清单或清单里的文件不在，这两组跳过，并打一行说跳过了哪组、为什么。真稿子先拷到临时目录再跑命令，原件不动。
- 老稿子：`tests/fixtures/forge/old-deck/` 是 0.22.0 建的一份小稿子，`drawn/` 是 0.22.0 画出来的网页和 PPTX。`old-deck.test.ts` 升级它，再画一遍，和 `drawn/` 比。有意改了画法，跑 `bun tests/forge/old-deck.ts` 重存 `drawn/`，看 `git diff` 里是不是只有想改的。要用别的版本画，后面写那一版的 `cli.js`。
- 超时：每个测试和钩子默认 120 秒，`tests/setup.ts` 在每个测试文件开头加上，新文件不用自己设。
