import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { asUri, Chrome, evaluate, openPage } from "../src/deck/chrome.ts";
import { CLI, cleanUp, hasChrome, REPO, spawn, tempDir, until } from "./harness.ts";

afterAll(cleanUp);

const PINK = "rgb(224, 33, 138)";
const KINDS = [
  {
    kind: "老版",
    cli: CLI,
    langs: "zh-Hans,en",
    lines: [
      ["", 75, 0, 2, 1080],
      ["", 1843, 0, 2, 1080],
      ["标题", 75, 68, 1770, 62],
      ["", 75, 130, 1770, 74],
      ["内容", 75, 294, 1770, 701],
      ["页脚", 75, 1005, 1770, 36],
    ],
    zh: [
      ["H", "隐藏或显示辅助按钮"],
      ["G", "显示或隐藏出血线"],
      ["?", "打开或关闭这张说明"],
    ],
    en: [
      ["H", "Hide or show controls"],
      ["G", "Show or hide bleed guides"],
      ["?", "Open or close this list"],
    ],
    notes: ["--presenter", "稿子-presenter.html"],
  },
  {
    kind: "forge 版",
    cli: join(REPO, "src", "forge", "cli.ts"),
    langs: "zh,en",
    lines: [
      ["", 112, 0, 2, 1080],
      ["", 1808, 0, 2, 1080],
      ["", 0, 104, 1920, 2],
      ["", 0, 984, 1920, 2],
    ],
    zh: [
      ["H", "藏起工具条"],
      ["G", "出血线"],
      ["?", "快捷键"],
    ],
    en: [
      ["H", "Hide or show controls"],
      ["G", "Bleed guides"],
      ["?", "Shortcuts"],
    ],
    notes: ["--with-notes", "稿子-with-notes.html"],
  },
];

for (const { kind, cli, langs, lines, zh: zhRows, en: enRows, notes } of KINDS)
  describe.skipIf(!hasChrome())(`${kind}的出血线（真浏览器）`, () => {
    let chrome: Chrome, session: string, deck: string;
    const run = (js: string) => evaluate(chrome, session, js);
    const build = (...args: string[]) => {
      const done = spawn([process.execPath, "skeleton/cli.js", "build", ...args], deck);
      expect([done.code, done.err]).toEqual([0, ""]);
    };
    const open = async (name: string) => {
      await chrome.call("Page.navigate", { url: asUri(join(deck, name)) }, session);
      await until("页面拼好", () =>
        run(`document.readyState === 'complete' && !!window.DECK && !!window.DECK.current`),
      );
    };
    const key = (k: string, on = "document.body") =>
      run(
        `(${on}.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true })), 0)`,
      );
    const drawn = () =>
      run(
        `[...document.querySelectorAll('#guides i')].filter(i => i.offsetParent).map(i => [i.textContent, i.offsetLeft, i.offsetTop, i.offsetWidth, i.offsetHeight])`,
      );
    const help = async () => {
      await key("?");
      const rows = (await run(
        `[...document.querySelectorAll('#kbp p, #fe-modal.open .fe-shortcuts p')].map(p => ['kbd', 'span'].map(tag => p.querySelector(tag).textContent))`,
      )) as string[][];
      await key("?");
      return rows;
    };

    beforeAll(async () => {
      chrome = Chrome.open(tempDir("guides-chrome-"));
      session = await openPage(chrome);
      deck = join(tempDir("guides-"), "稿子");
      const done = spawn(
        [process.execPath, cli, "new", deck, "--title", "测试", "--langs", langs],
        REPO,
      );
      expect([done.code, done.err]).toEqual([0, ""]);
    });
    afterEach(() => run("sessionStorage.clear()"));
    afterAll(async () => {
      await chrome?.close();
    });

    test("工作版按 G 出来，再按收起；位置、颜色和字照旧，压在页面内容上面", async () => {
      await open("index.html");
      expect(await drawn()).toEqual([]);
      await key("g");
      expect(await drawn()).toEqual(lines);
      expect(
        await run(
          `[...new Set([...document.querySelectorAll('#guides i')].flatMap(i => { const s = getComputedStyle(i); return ['Top', 'Left', 'Bottom'].filter(k => parseFloat(s['border' + k + 'Width'])).map(k => s['border' + k + 'Color']); }))]`,
        ),
      ).toEqual([PINK]);
      expect(
        await run(`(() => {
      const line = document.querySelector('#guides i'), r = line.getBoundingClientRect();
      const cover = document.createElement('div');
      cover.style.cssText = 'position:absolute;inset:0;z-index:5';
      window.DECK.current().el.appendChild(cover);
      document.getElementById('guides').style.pointerEvents = 'auto';
      return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2).closest('#guides');
    })()`),
      ).toBe(true);
      await key("G");
      expect(await drawn()).toEqual([]);
    });

    test("在输入框里打字、总览开着时，按 G 不出线", async () => {
      await open("index.html");
      await run(`(document.body.appendChild(document.createElement('input')).id = 'typing', 0)`);
      await key("g", "document.getElementById('typing')");
      expect(await drawn()).toEqual([]);
      await key("o");
      await key("g");
      await key("o");
      expect(await drawn()).toEqual([]);
      await key("g");
      expect(await drawn()).toEqual(lines);
    });

    test("键盘说明里 G 那一行在 H 和 ? 之间，中英文各是各的话", async () => {
      await open("index.html");
      const zh = await help();
      const at = zh.findIndex(r => r[0] === "G");
      expect(zh.slice(at - 1, at + 2)).toEqual(zhRows);
      expect((kind === "老版" ? zh.slice(at + 2) : zh).flatMap(r => r[0]!.split("，"))).toEqual(
        expect.arrayContaining(["C", "N", "P"]),
      );
      expect(zh.filter(r => r[0] === "G").length).toBe(1);
      await key("l");
      expect((await help()).slice(at - 1, at + 2)).toEqual(enRows);
    });

    test("对外版和带讲稿的那份按 G 没反应，说明里没有 G", async () => {
      for (const [flag, name] of [["--final", "稿子.html"], notes] as const) {
        build(flag);
        await open(name);
        await key("g");
        expect(
          await run(
            `[!!document.getElementById('guides'), document.body.classList.contains('guides')]`,
          ),
        ).toEqual([false, false]);
        const keys = (await help()).map(r => r[0]);
        expect(keys).toContain("H");
        expect(keys).not.toContain("G");
      }
    });

    test("旧骨架的稿子升级以后，用稿子自己的骨架重拼，G 照样出线", async () => {
      const skeleton = join(deck, "skeleton");
      for (const name of readdirSync(skeleton))
        if (name !== "VERSION") rmSync(join(skeleton, name), { recursive: true });
      expect(spawn(["git", "commit", "-qam", "旧骨架"], deck).code).toBe(0);
      const done = spawn([process.execPath, cli, "upgrade", deck], REPO);
      expect([done.code, done.err]).toEqual([0, ""]);
      build();
      await open("index.html");
      await key("g");
      expect(await drawn()).toEqual(lines);
    });
  });
