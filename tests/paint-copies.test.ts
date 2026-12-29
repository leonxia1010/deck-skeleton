import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { asUri, Chrome, evaluate, openPage } from "../src/deck/chrome.ts";
import { cleanUp, hasChrome, newDeck, tempDir, until, ZH } from "./harness.ts";
import { RED_TO_BLUE, shadeAt } from "./shade.ts";

afterAll(cleanUp);

const DRAWN = `<svg data-paint width="200" height="200" style="position:absolute;right:120px;bottom:160px"><defs><linearGradient id="warm"><stop offset="0" stop-color="#FF0000"/><stop offset="1" stop-color="#0000FF"/></linearGradient></defs><rect width="200" height="200" fill="url(#warm)"/></svg>`;
const FOOT = `<p class="foot">`;

describe.skipIf(!hasChrome())(
  "旧版：页面里自己画的 SVG 渐变，这一页的小图里也画得出来（真浏览器）",
  () => {
    let chrome: Chrome, session: string;
    const run = (js: string) => evaluate(chrome, session, js);

    beforeAll(async () => {
      chrome = Chrome.open(tempDir("deck-paint-chrome-"));
      session = await openPage(chrome);
    });
    afterAll(async () => {
      await chrome?.close();
    });

    async function shows(css: string): Promise<void> {
      let got = "";
      await until(
        css,
        async () => (got = await shadeAt(chrome, session, css)) === RED_TO_BLUE,
        8,
      ).catch(() => {});
      expect([css, got]).toEqual([css, RED_TO_BLUE]);
    }
    async function opened(url: string, ready: string): Promise<void> {
      await chrome.call("Page.navigate", { url }, session);
      await until(
        "网页开好",
        () =>
          run(
            `document.readyState === 'complete' && !!window.DECK && !!window.DECK.current && ${ready}`,
          ).catch(() => false),
        40,
      );
    }

    test("总览里的小图、编辑视图左边的缩略图、讲者视图里的下一页，都不是当前页", async () => {
      await using deck = newDeck();
      deck.swap("text", FOOT, DRAWN + FOOT);
      expect(deck.run("build").code).toBe(0);
      const page = asUri(deck.path("index.html"));
      await opened(`${page}#2/${ZH}`, "true");
      await shows("#stage .slide.on [data-paint] rect");
      await run(`window.DECK.show(0)`);
      await run(`document.getElementById('ovb').click()`);
      await shows("#ov .thumb [data-paint] rect");
      const server = await deck.serve();
      await opened(`${server.url}/`, "!!document.querySelector('#sh-left [data-paint]')");
      expect(await run(`window.DECK.current().index`)).toBe(0);
      await shows("#sh-left [data-paint] rect");
      await run(`window.name = 'deck-pv:' + window.DECK.id`);
      await opened(`${server.url}/?show#1/${ZH}`, "!!document.querySelector('.pv-next .slide')");
      expect(await run(`document.querySelector('.pv-next .slide').dataset.page`)).toBe("text");
      await shows(".pv-next [data-paint] rect");
      await run(`window.name = ''`);
    }, 120_000);
  },
);
