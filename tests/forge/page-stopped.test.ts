import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanUp, hasChrome, spawn, until } from "../harness.ts";
import { block, Hands } from "./hands.ts";

const PAGE = "02-summary",
  TYPED = "我打的标题";

describe.skipIf(!hasChrome())("本地服务停了以后在网页上点一下（真浏览器）", () => {
  let hands: Hands;
  beforeAll(async () => {
    hands = await Hands.open();
  });
  afterAll(async () => {
    await hands?.close();
    cleanUp();
  });

  const says = async (what: string) => {
    const said = new Set<string | false>();
    await until(`说「${what}」`, async () => {
      const now = await hands.ui.shownToast();
      said.add(now);
      return now === what;
    }).catch((e: Error) => {
      throw new Error(`${e.message}，说的是 ${JSON.stringify([...said])}`);
    });
  };
  const type = (words: string) =>
    hands.run(
      `(() => { const u = window.DECK.current().el.querySelector('.b[data-id="title"] > .tb'); window.DECK.ed.start(u); getSelection().selectAllChildren(u); document.execCommand('insertText', false, ${JSON.stringify(words)}); window.DECK.ed.commit(); })()`,
    );
  const asked = () =>
    hands.run(
      `performance.getEntriesByType('resource').some(r => r.name.endsWith('/api/mtime') && r.responseEnd)`,
    );
  const drop = async () => {
    await hands.ui.command("save-discard");
    await hands.ui.command("save-discard");
  };
  const stored = (dir: string, text: string) => {
    const file = join(dir, "review", "comments.json");
    return existsSync(file) && readFileSync(file, "utf8").includes(text);
  };

  test("放弃改动：说没放弃、服务停了，改的字和「保存 1 处」都还在；服务起来再点就换回原样", () =>
    hands.withDeck(async (dir, _base, restart, stop) => {
      const was = block(dir, PAGE, "title").tbox;
      await hands.go("summary");
      await type(TYPED);
      await stop();
      await drop();
      await says("没放弃，本地服务停了。改的还在页面上");
      expect([
        await hands.words("title"),
        await hands.unsaved(),
        await hands.ui.saveButton(),
      ]).toEqual([TYPED, 1, "保存 1 处"]);
      await restart();
      await drop();
      await says("放弃了 1 处改动");
      await until("换回原样", async () => (await hands.words("title")) === was);
      expect([await hands.unsaved(), await hands.ui.saveButton()]).toEqual([0, null]);
    }));

  test("以前删不了页，原因已经排除，这时服务停了：说服务停了，不再报旧的原因；服务起来再点就删掉", () =>
    hands.withDeck(async (dir, _base, restart, stop) => {
      const there = () => hands.run(`window.DECK.list().some(s => s.dataset.page === 'stores')`);
      await hands.go("stores");
      await hands.ui.command("page-delete");
      await until("说删不了", async () =>
        /^没删：.*存档/.test(String(await hands.ui.shownToast())),
      );
      expect(spawn(["git", "init", "-q"], dir).code).toBe(0);
      await stop();
      await hands.ui.command("page-delete");
      await says("没删：本地服务停了");
      expect(await there()).toBe(true);
      await restart();
      await hands.ui.command("page-delete");
      await until("删掉了", async () => !(await there()));
    }));

  test.each([
    ["在改稿", "", (dir: string) => retitle(dir)],
    ["在放映", "?show=1", () => {}],
  ])("批注没存上时服务重开、网页要重新打开（%s）：先存上再重开，批注还在", (_, query, touch) =>
    hands.withDeck(async (dir, base, restart, stop) => {
      if (query) {
        await hands.run(`window.oldPage = true`);
        await hands.chrome.call("Page.navigate", { url: base + query }, hands.session);
        await until("放映页开好", () =>
          hands
            .run(`!window.oldPage && document.readyState === 'complete' && !!window.DECK?.ed`)
            .catch(() => false),
        );
        await hands.marked();
      }
      await hands.run(
        `window.DECK.show(window.DECK.list().findIndex(s => s.dataset.page === 'summary'))`,
      );
      await until("页面问过一次稿子变没变", asked);
      await stop();
      await hands.ui.addComment("title", "标题短一点");
      await says("没存上：本地服务停了");
      touch(dir);
      await restart();
      await until("网页重新打开", () =>
        hands
          .run(`!window.oldPage && document.readyState === 'complete' && !!window.DECK?.ed`)
          .catch(() => false),
      );
      await until("批注存进文件", async () => stored(dir, "标题短一点"));
    }),
  );

  test("批注没存上，服务起来以后不用再写一条就存上", () =>
    hands.withDeck(async (dir, _base, restart, stop) => {
      await hands.go("summary");
      await stop();
      await hands.ui.addComment("title", "标题短一点");
      await says("没存上：本地服务停了");
      await restart();
      await until("批注存进文件", async () => stored(dir, "标题短一点"));
    }));

  test("字体变了、那一次没拿到：下一次接着拿，不一直用旧字体", () =>
    hands.withDeck(async () => {
      await until("页面问过一次稿子变没变", asked);
      await hands.run(
        `(real => { let asked = 0; window.fetch = (path, how) => path === 'api/mtime' ? real(path, how).then(r => r.json()).then(j => Response.json({ ...j, fonts: 'new' })) : path !== 'api/fonts' ? real(path, how) : ++asked === 1 ? Promise.reject(new TypeError('Failed to fetch')) : Promise.resolve(new Response('.new{}')); })(window.fetch)`,
      );
      await until("换上新字体", () =>
        hands.run(`(document.getElementById('live-fonts') || {}).textContent === '.new{}'`),
      );
    }));
});

function retitle(dir: string): void {
  const file = join(dir, "deck.json");
  writeFileSync(
    file,
    JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), title: "换了名字的稿子" }),
  );
}
