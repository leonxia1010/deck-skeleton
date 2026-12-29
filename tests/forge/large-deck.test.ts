import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { assemble } from "../../src/forge/build.ts";
import { loadDeck } from "../../src/forge/deck.ts";
import { cleanUp, hasChrome, REPO, tempDir } from "../harness.ts";
import { Desk, Tab } from "./desk.ts";
import { largeDeck, longText, type Shape } from "./large.ts";

describe.skipIf(!hasChrome())("大稿子：活儿跟着改了什么走，不跟着稿子多大走（真浏览器）", () => {
  const browser = process.env.CHROME;
  let chrome: Chrome, session: string, tab: Tab;
  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-large-chrome-"));
    session = await openPage(chrome);
    tab = new Tab(chrome, session);
    await chrome.call("Performance.enable", {}, session);
    process.env.CHROME = join(REPO, "tests", "fake-browser.ts");
  });
  afterAll(async () => {
    if (browser === undefined) delete process.env.CHROME;
    else process.env.CHROME = browser;
    await chrome?.close();
    cleanUp();
  });
  const layouts = async (): Promise<number> => {
    const { metrics } = await chrome.call("Performance.getMetrics", {}, session);
    return metrics.find((m: { name: string }) => m.name === "LayoutCount").value;
  };
  const during = async (run: () => Promise<unknown>): Promise<number> => {
    const before = await layouts();
    await run();
    return (await layouts()) - before;
  };
  const opened = (
    shape: Shape,
    body: () => Promise<void> = async () => {},
    prepare: (dir: string) => void = () => {},
  ): Promise<number> => {
    let taken = 0;
    return Desk.use(
      async desk => {
        await evaluate(chrome, session, "0");
        taken = await during(() => tab.visit(desk.url));
        await tab.settled();
        try {
          await body();
        } finally {
          await tab.run("window.DECK.ed.discard()");
        }
      },
      dir => {
        largeDeck(dir, shape);
        prepare(dir);
      },
    ).then(() => taken);
  };

  test("页数和块数变成四倍，打开时排版的次数不跟着涨", async () => {
    const small = await opened({ pages: 2, blocks: 8 }),
      pages = await opened({ pages: 8, blocks: 8 }),
      blocks = await opened({ pages: 2, blocks: 32 });
    expect(pages).toBeLessThan(small + 20);
    expect(blocks).toBeLessThan(small + 20);
  }, 120_000);

  test("断行只量每行末尾附近的字，不逐字量", async () => {
    await opened({ pages: 1, blocks: 1, words: 4000 }, async () => {
      const { reads, lines } = await tab.run(`(() => {
        const long = window.DECK.current().el.querySelector('.b[data-id="long"]'), own = Range.prototype.getBoundingClientRect;
        let reads = 0;
        Range.prototype.getBoundingClientRect = function () { reads++; return own.call(this); };
        try { window.forgeBreakLines(long); } finally { Range.prototype.getBoundingClientRect = own; }
        return { reads, lines: long.querySelectorAll('br').length + 1 };
      })()`);
      expect(lines).toBeGreaterThan(10);
      expect(reads).toBeLessThan(lines * 6);
    });
  }, 60_000);

  test("挪一块，页上的块都还是原来的节点，只有这一块换了位置；排版次数和页上有多少东西无关", async () => {
    const nudge = async (shape: Shape): Promise<number> => {
      let taken = 0;
      await opened(shape, async () => {
        await tab.pick("k0");
        await tab.run(
          `void (window.look = () => [...window.DECK.current().el.querySelectorAll(':scope > .b[data-id]')].map(n => [n, n.dataset.id, n.style.left]), window.was = window.look())`,
        );
        taken = await during(() => tab.key("ArrowRight"));
        expect(
          await tab.run(
            `window.look().filter(([n], k) => n !== window.was[k][0]).map(([, id]) => id)`,
          ),
        ).toEqual([]);
        expect(
          await tab.run(
            `window.look().filter(([, , left], k) => left !== window.was[k][2]).map(([, id]) => id)`,
          ),
        ).toEqual(["k0"]);
      });
      return taken;
    };
    const alone = await nudge({ pages: 1, blocks: 4 }),
      crowd = await nudge({ pages: 1, blocks: 80, words: 4000 });
    expect(crowd).toBeLessThan(alone + 20);
  }, 60_000);

  test("改过的页和重新打开的页一样", async () => {
    await opened({ pages: 2, blocks: 24, words: 600 }, async () => {
      const look = () =>
          tab.run(
            `[...document.querySelectorAll('#stage > .slide')].map(s => [...s.querySelectorAll('.p')].map(p => p.innerHTML))`,
          ),
        before = await look();
      await tab.pick("k0");
      await tab.key("ArrowRight");
      await tab.pick("k2");
      await tab.key("ArrowDown");
      expect(await look()).toEqual(before);
    });
  }, 60_000);

  test("框窄到放不下项目符号后面的字，也断得开，后面的字照常断行", async () => {
    await opened(
      { pages: 1, blocks: 1 },
      async () => {
        expect(
          await tab.run(
            `['blank', 'after'].map(id => window.DECK.current().el.querySelector('.b[data-id="' + id + '"]').querySelectorAll('br').length > 0)`,
          ),
        ).toEqual([true, true]);
      },
      dir => {
        const side = {
          blocks: [
            {
              id: "blank",
              tbox: { runs: [{ text: "字    字字" }], list: "ul" },
              bbox: [40, 60, 24, 200],
              st: "12pt, #tx1",
            },
            { id: "after", tbox: longText("zh", 60), bbox: [200, 60, 200, 200], st: "12pt, #tx1" },
          ],
        };
        writeFileSync(join(dir, "pages", "001-p1.forge"), JSON.stringify({ zh: side, en: side }));
      },
    );
  }, 60_000);
});

test("页面的样式里没有让浏览器为一次小改动翻遍整页的规则", async () => {
  const dir = tempDir("forge-large-css-");
  largeDeck(dir, { pages: 1, blocks: 1 });
  const [html] = await assemble(loadDeck(dir), null);
  const style = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join("\n");
  expect(style.match(/[^{}]*\bbody:has\([^{}]*/g) ?? []).toEqual([]);
});
