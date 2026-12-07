# 测试

## 两套测试

- `tests/*.test.ts`：黑盒测试，用 `bun test` 跑。只敲命令、只调本地服务的 HTTP 接口、只读写稿子目录里的文件。
- `tests/test_*.py`：旧的 Python 测试，在进程里直接调函数，用 `python3 -m unittest discover -s tests` 跑。搬完以前不删。

## 跑哪一套程序

环境变量 `DECK_IMPL` 选被测的程序，不写就是 `python`：

```sh
DECK_IMPL=python bun test
DECK_IMPL=bun bun test
```

| | python | bun |
|---|---|---|
| 新建 | `python3 -I skill/scripts/new_deck.py <目录> --title … --langs …` | `bun src/cli.ts new <目录> --title … --langs …` |
| 升级 | `python3 -I skill/scripts/new_deck.py --upgrade <目录>` | `bun src/cli.ts upgrade <目录>` |
| 拼装、查版面、转 PPT | 在稿子目录里 `python3 -I skeleton/build.py`、`check.py`、`topptx.py` | 在稿子目录里 `bun src/cli.ts build`、`check`、`pptx` |
| 本地服务 | `python3 -I skeleton/serve.py --port N` | `bun src/cli.ts serve --port N` |
| `.forge` 出 PPTX | `uv run --quiet --project <pptx-forge 目录> pptx-forge …` | `bun src/cli.ts forge …` |

`python3` 用 PATH 上的那个。pptx-forge 的目录照环境变量 `PPTX_FORGE`、`tests/samples.local.json` 的 `pptx_forge` 的顺序找；`DECK_IMPL=python` 时找不到，`forge-*.test.ts` 整组跳过。pptx-forge 的测试搬到了哪里见 `tests/forge-tests.md`。`DECK_IMPL` 写了别的值，一个测试都不跑，直接报错。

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
- 源文件快照：`deck.sources()`，`pages/`、`assets/`、`master.html`、`theme.css`、`deck.json` 逐字节，拿来比恢复前后。
- 命令：`deck.run("build", "--final")` 回 `{ code, out, err }`，不管退出码；`deck.runOk("build")` 退出码不是 0 就报错，回标准输出。命令名用新程序的叫法：`build`、`check`、`pptx`。
- `deck.git(...)` 在稿子目录里跑 git，回标准输出。
- 本地服务：`const s = await deck.serve({ lan })`，端口自己找空的，能应答了才返回。
  - `s.get(path)`、`s.post(path, body)`、`s.put(path, body)` 回 `{ status, body }`，回的是 JSON 就已经解析好。要换请求格式或主机，加第三个参数 `{ kind, host }`。
  - `s.save(edits, by)` 发 `/api/save`，不是 200 就报错。
  - `s.find(page, lang, { text, tag, nth })` 照浏览器的算法算出改字要带的 `at`，再给出那个元素里面的源码 `inner`。`s.at(...)` 只要 `at`。都从 `/api/page` 拿当前的页面。
  - `s.log()` 是服务到现在为止的输出。`s.stop()` 可以提前停。
- `stamped(页面源码)`：`/api/page` 拿到的一页里带编号的元素，按顺序给出编号 `e`、标签、折好空白的字、是不是能在页面上改的一段字（`data-t`）、在不在讲稿里。
- `until("说明", async () => 值或 false)`：等后台的事做完，默认 10 秒，超时报错。
- `builtConfig(html)`：拼出来的网页里 `window.DECK` 那一行，解析好。
- `hasChrome()`：本机有没有 Chrome，找法和 `topptx.py` 一样。要 Chrome 的测试用 `describe.skipIf(!hasChrome())`。
- `upgrade(目录)`：升级一份稿子，回 `{ code, out, err }`。
- 转 PPT：`pptx --keep` 会在输出里写「中间文件在 …」，那个目录里有每种语言的 `.forge`（JSON）和截的图。转出来的 PPTX 用 `tests/pptx.ts` 的 `readPptx` 读回每页的形状、字、讲稿和参考线，`compare(对照, 转出来)` 逐个形状比，回差了的地方。
- 真稿子：`topptx.test.ts` 的 `Sample` 和 `Round1` 从 `tests/samples.local.json`（不进仓库）读真稿子和对照 PPTX 在本机的位置。没有这个文件或文件不在，这两组跳过。真稿子先拷到临时目录再跑命令，原件不动。
- 超时：每个测试和钩子默认 120 秒，`tests/setup.ts` 在每个测试文件开头加上，新文件不用自己设。

## 从一个 Python 测试改过来

- 每个 Python 类写成一个同名的 `describe`，每个 Python 测试写成一个 `test`，名字用中文意思。
- Python 断言了什么，黑盒测试就从外面看到同样的东西：
  - 直接调的函数换成会调它的命令或接口：`build.assemble` 换成跑 `build` 再读出来的网页，`edit.save_many` 换成 `/api/save`，`edit.undo` 换成 `/api/undo`，`archive.timeline` 换成 `/api/archives`。
  - 函数的返回值换成看得见的结果：拼装的标准输出、网页里的 `window.DECK`、改过的文件、`review/` 里的记录、接口的回复。
  - `assertRaises(SystemExit)` 换成命令退出码不是 0，报错的话在标准错误里；接口报错看状态码。
- 实在从外面看不到的，写进 `tests/not-black-box.md`，写明由什么兜着。
- 旧的 `tests/*.py` 不删不改。
