import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Chrome, evaluate } from "../../src/deck/chrome.ts";
import { readParcel } from "../../src/forge/parcel.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import {
  builtConfig,
  cleanUp,
  hasChrome,
  openPageAtScreenScale,
  spawn,
  tempDir,
  until,
} from "../harness.ts";
import { Desk, SUMMARY } from "./desks.ts";
import { deck, TITLE } from "./parcels.ts";
import type { Block } from "./service.ts";
import { midReload } from "./ui.ts";

const FILE = `${TITLE}-写批注.html`,
  BAR = "按 C 写批注，写完点「发回批注」",
  UNKEPT = "这个浏览器存不下批注，关掉页面就没了。写完马上点「发回批注」",
  NAME = "deck-editor-name",
  js = JSON.stringify;
const CATCH = `(() => {
  window.saved = [];
  const real = URL.createObjectURL.bind(URL), blobs = new Map();
  URL.createObjectURL = blob => { const url = real(blob); blobs.set(url, blob); return url; };
  HTMLAnchorElement.prototype.click = function () {
    if (this.download) blobs.get(this.href).text().then(text => window.saved.push({ name: this.download, text }));
  };
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.copied = text; } } });
})()`;
const REFUSE = `Storage.prototype.setItem = () => { throw new DOMException('no room', 'QuotaExceededError'); }`;

type Reader = {
  li: Desk;
  base: string;
  key: string;
  url: string;
  asked: string[];
  run: (code: string) => Promise<any>;
  open: () => Promise<void>;
};

afterAll(cleanUp);

describe.skipIf(!hasChrome())("只有浏览器的人写批注（真浏览器）", () => {
  let chrome: Chrome;
  beforeAll(() => {
    chrome = Chrome.open(tempDir("forge-review-page-"));
  });
  afterAll(async () => {
    await chrome?.close();
  });

  async function reading(
    body: (reader: Reader, session: string) => Promise<void>,
    { early = "", args = [] as string[] } = {},
  ): Promise<void> {
    const li = new Desk(deck(), "小李");
    li.does("build", "--review", "--by", "小李", ...args);
    const html = readFileSync(join(li.dir, FILE), "utf8"),
      { base } = builtConfig(html).review,
      asked: string[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: req => {
        const { pathname } = new URL(req.url);
        if (pathname !== "/favicon.ico") asked.push(`${req.method} ${pathname}`);
        return pathname === "/"
          ? new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } })
          : new Response("", { status: 404 });
      },
    });
    const session = await openPageAtScreenScale(chrome),
      run = (code: string) => evaluate(chrome, session, code),
      url = `http://127.0.0.1:${server.port}/`,
      key = `deck-review:${base}`;
    await chrome.call(
      "Emulation.setDeviceMetricsOverride",
      { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false },
      session,
    );
    await chrome.call(
      "Page.addScriptToEvaluateOnNewDocument",
      { source: `${CATCH};${early}` },
      session,
    );
    const open = async () => {
      await run(`window.oldPage = true`);
      await chrome.call("Page.navigate", { url }, session);
      await until("网页开好", () =>
        run(
          `!window.oldPage && !!window.DECK?.shell && document.readyState === 'complete' && !!document.querySelector('#fe-banner')`,
        ).catch(midReload),
      );
    };
    try {
      await open();
      await body({ li, base, key, url, asked, run, open }, session);
    } finally {
      await run(`(localStorage.removeItem(${js(key)}), localStorage.removeItem(${js(NAME)}))`);
      void server.stop(true);
    }
  }

  const press = async (session: string, key: string) => {
    for (const type of [key === "Enter" ? "keyDown" : "rawKeyDown", "keyUp"])
      await chrome.call(
        "Input.dispatchKeyEvent",
        {
          type,
          key,
          code: key.length === 1 ? `Key${key.toUpperCase()}` : key,
          ...(key === "Enter" && type === "keyDown" ? { text: "\r" } : {}),
          windowsVirtualKeyCode: key === "Enter" ? 13 : key.toUpperCase().charCodeAt(0),
        },
        session,
      );
  };
  const types = (session: string, text: string) =>
    chrome.call("Input.insertText", { text }, session);
  const clicks = async ({ run }: Reader, session: string, node: string) => {
    const [x, y] = await run(
      `(() => { const r = ${node}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`,
    );
    for (const type of ["mousePressed", "mouseReleased"])
      await chrome.call(
        "Input.dispatchMouseEvent",
        { type, x, y, button: "left", clickCount: 1 },
        session,
      );
  };
  const one = (css: string) => `document.querySelector(${js(css)})`;
  const labelled = (box: string, label: string) =>
    `[...document.querySelectorAll(${js(`${box} button`)})].find(b => b.textContent === ${js(label)})`;
  const go = ({ run }: Reader, page: string) =>
    run(`window.DECK.show(window.DECK.list().findIndex(s => s.dataset.page === ${js(page)}))`);
  const bar = ({ run }: Reader) =>
    run(
      `(b => b.classList.contains('open') ? b.querySelector('.fe-said').textContent : '')(${one("#fe-banner")})`,
    ) as Promise<string>;
  const toast = ({ run }: Reader) =>
    run(`${one("#toast")}.classList.contains('open') ? ${one("#toast")}.textContent : ''`);
  const stored = async ({ run, key }: Reader) =>
    JSON.parse((await run(`localStorage.getItem(${js(key)}) || '{}'`)) as string);
  const texts = (state: Block, page: string): string[] =>
    (state.pages?.[page]?.marks ?? []).map((one: Block) => one.msgs[0].text);
  const keeps = (reader: Reader, page: string, ...words: string[]) =>
    until(`${page} 上存了「${words.join("」「")}」`, async () =>
      expectSame(texts(await stored(reader), page), words),
    );
  const expectSame = (a: unknown, b: unknown) => js(a) === js(b);

  async function writes(reader: Reader, session: string, page: string, id: string, text: string) {
    await go(reader, page);
    await press(session, "c");
    await clicks(
      reader,
      session,
      `window.DECK.current().el.querySelector('.b[data-id="${id}"]:not([data-master])')`,
    );
    await until("批注框开了", () => reader.run(`!!${one(".fe-cbox.open textarea")}`));
    await types(session, text);
  }
  async function signs(reader: Reader, session: string, box: string, name: string) {
    await clicks(reader, session, one(`${box} input`));
    await reader.run(`${one(`${box} input`)}.select()`);
    await types(session, name);
  }
  const sends = async (reader: Reader, session: string) => {
    await clicks(reader, session, labelled("#fe-banner", "发回批注"));
    await until("对话框开了", () => reader.run(`!!${one("#fe-modal.open")}`));
  };
  async function saves(reader: Reader, session: string): Promise<{ name: string; text: string }> {
    await clicks(reader, session, labelled("#fe-modal", "存成文件"));
    return until("存了文件", () => reader.run(`window.saved.at(-1)`));
  }

  test("开页：条上那句话和按钮在，改稿的、要服务的一样都没有，也没去问过服务", () =>
    reading(async (reader, session) => {
      const { run, asked } = reader;
      await until("条开了", async () => (await bar(reader)) === BAR);
      expect(await run(`!!${labelled("#fe-banner", "发回批注")}`)).toBe(true);
      await run(`${one("#fe-bar [data-cmd=comment-panel-toggle]")}.click()`);
      await until("批注栏开了", () => run(`!!${one("#rv.open .fe-list")}`));
      const words = await run(`document.body.innerText`);
      for (const gone of ["交给 AI", "本地服务", "保存", "退出放映", "编辑"])
        expect(words).not.toContain(gone);
      expect(await run(`!!${one("#fe")} || !!${one("body.sh")}`)).toBe(false);
      await run(`${one('#rv [title="更多"]')}.click()`);
      expect(
        await run(`[...document.querySelectorAll('#fe-pop.open .fe-mi')].map(n => n.textContent)`),
      ).toEqual(["复制全部批注"]);
      await press(session, "g");
      expect(await run(`document.body.classList.contains('guides')`)).toBe(false);
      await Bun.sleep(1500);
      expect(asked).toEqual(["GET /"]);
    }));

  test("没有服务写一条，存成文件；那一页挪了位置以后收进来：还在它的页和它的块上，写着他的名字", () =>
    reading(async (reader, session) => {
      const { li, run, base, open } = reader;
      await writes(reader, session, "summary", "title", "标题短一点");
      await signs(reader, session, ".fe-cbox", "王总");
      await press(session, "Enter");
      expect(await run(`document.activeElement === ${one(".fe-cbox textarea")}`)).toBe(true);
      await press(session, "Enter");
      await keeps(reader, "summary", "标题短一点");
      await open();
      await writes(reader, session, "next", "title", "加一行联系人");
      expect(await run(`${one(".fe-cbox input")}.value`)).toBe("王总");
      await press(session, "Enter");
      await keeps(reader, "next", "加一行联系人");
      expect(Object.keys(await stored(reader)).sort()).toEqual([
        "all",
        "choices",
        "deck",
        "pages",
        "v",
      ]);

      await sends(reader, session);
      expect(
        await run(
          `(m => [m.querySelector('h3').textContent, m.querySelector('label').textContent, m.querySelector('input').value, [...m.querySelectorAll('.fe-foot button')].map(b => b.textContent)])(${one("#fe-modal")})`,
        ),
      ).toEqual(["发回批注", "你的名字", "王总", ["复制成文字", "存成文件"]]);
      const { name, text } = await saves(reader, session);
      expect(name).toBe(`${TITLE}-王总的批注.deck`);
      expect(await toast(reader)).toBe("存好了，把这个文件发回去");
      expect(await run(`!!${one("#fe-modal.open")}`)).toBe(false);

      writeFileSync(join(li.dir, name), text);
      expect(readParcel(new TextEncoder().encode(text)).manifest.header).toEqual({
        v: 1,
        kind: "comments",
        ts: expect.any(String),
        by: "王总",
        title: "云杉咖啡 2027 年开店计划",
        skeleton: "dev",
        base,
        baseBy: "小李",
        after: [],
      });
      spawn(["mv", SUMMARY, "pages/09-summary.forge"], li.dir);
      expect(li.does("take", name).out).toBe("收到王总的 2 条批注，在第 4、5 页\n");

      const service = new ForgeService(li.dir);
      await service.start();
      const server = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: req => service.handle(req, "127.0.0.1"),
      });
      try {
        await chrome.call("Page.navigate", { url: `http://127.0.0.1:${server.port}/` }, session);
        await until("我的稿子开好", () =>
          run(`!!window.DECK?.ed && document.body.classList.contains('sh')`).catch(midReload),
        );
        await go(reader, "summary");
        const pinned = await until("图钉画好", () =>
          run(`(() => {
            const pin = document.querySelector('.fe-pins .fe-pin');
            if (!pin) return null;
            pin.click();
            const card = document.querySelector('#rv .fe-cc.on'), mark = document.querySelector('.fe-pins .fe-mark');
            if (!card || !mark) return null;
            const box = window.DECK.current().el.querySelector('.b[data-id="title"]').getBoundingClientRect(), on = mark.getBoundingClientRect();
            return {
              at: window.DECK.current().index + 1,
              tab: document.querySelector('.fe-tab.on').dataset.tab,
              by: card.querySelector('b').textContent,
              lost: card.textContent.includes('找不到了'),
              on: Math.abs(box.left - on.left) + Math.abs(box.top - on.top) < 12,
            };
          })()`),
        );
        expect(pinned).toEqual({ at: 5, tab: "people", by: "王总", lost: false, on: true });
      } finally {
        await open();
        void server.stop(true);
      }
    }));

  test("还没按回车就点「发回批注」：那一句也在里面；没写名字存不了文件，能复制成文字", () =>
    reading(async (reader, session) => {
      const { run } = reader;
      await clicks(reader, session, labelled("#fe-banner", "发回批注"));
      await until("说还没写", async () => (await toast(reader)) === "还没有写批注");
      expect(await run(`!!${one("#fe-modal.open")}`)).toBe(false);
      await writes(reader, session, "stores", "title", "写了没按回车");
      await sends(reader, session);
      await keeps(reader, "stores", "写了没按回车");
      expect(await run(`${labelled("#fe-modal", "存成文件")}.disabled`)).toBe(true);
      await clicks(reader, session, labelled("#fe-modal", "复制成文字"));
      const copied = await until("复制了", () => run(`window.copied`));
      expect(copied).toContain("## 第 3 页 stores");
      expect(copied).toContain("写了没按回车");
      await sends(reader, session);
      await signs(reader, session, "#fe-modal", "赵/总");
      const { name, text } = await saves(reader, session),
        { header, comments } = readParcel(new TextEncoder().encode(text)).manifest;
      expect([name, header.by]).toEqual([`${TITLE}-赵-总的批注.deck`, "赵/总"]);
      expect((comments as Block).pages.stores.marks[0].msgs[0]).toMatchObject({
        by: "赵/总",
        text: "写了没按回车",
      });
      await sends(reader, session);
      await signs(reader, session, "#fe-modal", "赵总");
      await press(session, "Enter");
      const again = await until("按回车又存了一份", () => run(`window.saved[1]`));
      expect(JSON.parse(again.text).comments).toEqual(comments);
    }));

  test("浏览器存不下：条上马上说，批注和名字还在页上，照样存得成文件", () =>
    reading(
      async (reader, session) => {
        const { run } = reader;
        await until("条开了", async () => (await bar(reader)) === BAR);
        await writes(reader, session, "summary", "title", "存不下的一条");
        await signs(reader, session, ".fe-cbox", "王总");
        await clicks(reader, session, one(".fe-cbox textarea"));
        await press(session, "Enter");
        await until("说存不下", async () => (await bar(reader)) === UNKEPT);
        expect(await run(`!!${one("#fe-banner.fe-warning .fe-i-warning")}`)).toBe(true);
        await sends(reader, session);
        expect(await run(`${one("#fe-modal input")}.value`)).toBe("王总");
        const { name, text } = await saves(reader, session);
        expect(name).toBe(`${TITLE}-王总的批注.deck`);
        expect(texts(JSON.parse(text).comments, "summary")).toEqual(["存不下的一条"]);
      },
      { early: REFUSE },
    ));

  test("同一个文件开了两个标签，各写各的：两边的都在", () =>
    reading(async (reader, session) => {
      const { run, url, key } = reader,
        there = await openPageAtScreenScale(chrome),
        other = { ...reader, run: (code: string) => evaluate(chrome, there, code) };
      await chrome.call("Page.navigate", { url }, there);
      await until("另一个标签开好", () =>
        other.run(`!!window.DECK?.shell && !!${one("#fe-banner.open")}`).catch(midReload),
      );
      await writes(reader, session, "summary", "title", "这边写的");
      await press(session, "Enter");
      await keeps(reader, "summary", "这边写的");
      await writes(other, there, "summary", "sub", "那边写的");
      await press(there, "Enter");
      await until(
        "两条都存了",
        async () =>
          texts(JSON.parse(await run(`localStorage.getItem(${js(key)})`)), "summary").length === 2,
      );
      expect(texts(await stored(reader), "summary").sort()).toEqual(
        ["这边写的", "那边写的"].sort(),
      );
    }));

  test("英文页上：条、按钮和对话框都是英文", () =>
    reading(async (reader, session) => {
      const { run } = reader;
      await run(`window.DECK.show(1, "en")`);
      await until(
        "条换成英文",
        async () => (await bar(reader)) === "Press C to comment, then click “Send comments back”",
      );
      await writes(reader, session, "summary", "title", "Shorter title");
      await clicks(reader, session, labelled("#fe-banner", "Send comments back"));
      await until("对话框开了", () => run(`!!${one("#fe-modal.open")}`));
      expect(await run(`${one("#fe-modal")}.textContent`)).not.toMatch(/[\u4e00-\u9fff]/);
    }));
});
