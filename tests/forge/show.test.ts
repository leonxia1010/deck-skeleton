import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { asUri, Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, copyDemo, hasChrome, REPO, spawn, tempDir, until } from "../harness.ts";
import { editing, midReload, Ui } from "./ui.ts";

const CLI = join(REPO, "src", "forge", "cli.ts");
const KEYS: Record<string, [string, number]> = {
  Escape: ["Escape", 27],
  Enter: ["Enter", 13],
  ArrowRight: ["ArrowRight", 39],
  ArrowLeft: ["ArrowLeft", 37],
  Home: ["Home", 36],
  " ": ["Space", 32],
};
const META = 4,
  SHIFT = 8;
const LOCAL = "127.0.0.1",
  ELSEWHERE = "192.168.1.20";
const BAR = [
  "show-prev",
  "show-next",
  "view-overview",
  "comment-panel-toggle",
  "notes-toggle",
  "lang-switch",
  "audience-switch",
  "show-fullscreen",
  "view-shortcuts",
];

let chrome: Chrome, session: string;
const run = (js: string) => evaluate(chrome, session, js);
const ui = new Ui(run);
const here = () => run(`window.DECK.current().name`) as Promise<string>;
const go = (page: string) =>
  run(`window.DECK.show(window.DECK.list().findIndex(s => s.dataset.page === '${page}'))`);
const full = () => run(`!!document.fullscreenElement`) as Promise<boolean>;
const waiting = () =>
  run(`document.querySelectorAll('#stage .slide.on .fz-wait').length`) as Promise<number>;
const count = () =>
  run(`document.querySelector('#fe-bar .fe-count').textContent`) as Promise<string>;
const tiles = () =>
  run(
    `[...document.querySelectorAll('#fe-over .fe-tile')].map(n => [n.querySelector('.fe-tile-name').textContent, n.classList.contains('off'), n.classList.contains('cur')])`,
  ) as Promise<[string, boolean, boolean][]>;
const centre = (css: string) =>
  run(
    `(() => { const n = document.querySelector(${JSON.stringify(css)}); n.scrollIntoView({ block: 'nearest' }); const r = n.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`,
  ) as Promise<[number, number]>;
const boxes = (...all: string[]) =>
  run(
    `${JSON.stringify(all)}.map(css => { const r = document.querySelector(css).getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; })`,
  ) as Promise<{ left: number; top: number; right: number; bottom: number }[]>;

async function key(k: string, modifiers = 0): Promise<void> {
  const [code, vk] =
    KEYS[k] ??
    (/\d/.test(k)
      ? [`Digit${k}`, k.charCodeAt(0)]
      : [`Key${k.toUpperCase()}`, k.toUpperCase().charCodeAt(0)]);
  for (const type of ["rawKeyDown", "keyUp"])
    await chrome.call(
      "Input.dispatchKeyEvent",
      { type, key: k, code, windowsVirtualKeyCode: vk, modifiers },
      session,
    );
}
async function click(css: string, button: "left" | "right" = "left"): Promise<void> {
  const [x, y] = await centre(css);
  for (const type of ["mousePressed", "mouseReleased"])
    await chrome.call("Input.dispatchMouseEvent", { type, x, y, button, clickCount: 1 }, session);
}
async function swipe([x, y]: readonly [number, number], by: number): Promise<void> {
  await run(`(() => {
    const target = document.elementFromPoint(${x}, ${y}), at = x => new Touch({ identifier: 1, target, clientX: x, clientY: ${y} });
    const send = (type, x, touches) => target.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, composed: true, touches, targetTouches: touches, changedTouches: [at(x)] }));
    send("touchstart", ${x}, [at(${x})]);
    if (${by}) send("touchmove", ${x + by}, [at(${x + by})]);
    send("touchend", ${x + by}, []);
  })()`);
}
async function open(url: string, ready: string): Promise<void> {
  await run(`window.oldPage = true`);
  await chrome.call("Page.navigate", { url }, session);
  await until("页面开好", () =>
    run(`!window.oldPage && !!window.DECK && document.readyState === 'complete' && ${ready}`).catch(
      midReload,
    ),
  );
}
async function withDeck(body: () => Promise<void>, { ip = LOCAL, query = "" } = {}): Promise<void> {
  const dir = tempDir("forge-show-");
  copyDemo(dir);
  const service = new ForgeService(dir);
  await service.start();
  const server = Bun.serve({ hostname: LOCAL, port: 0, fetch: req => service.handle(req, ip) });
  try {
    await open(
      `http://${LOCAL}:${server.port}/${query}`,
      ip === LOCAL && !query.includes("show") ? editing : `!!window.DECK.ed`,
    );
    await body();
  } finally {
    await run(
      `window.DECK.ed.discard().then(() => (localStorage.removeItem('deck-version:' + window.DECK.id + location.pathname), document.fullscreenElement && document.exitFullscreen()))`,
    );
    void server.stop(true);
  }
}
async function byHand(body: () => Promise<void>): Promise<void> {
  await chrome.call(
    "Emulation.setTouchEmulationEnabled",
    { enabled: true, maxTouchPoints: 5 },
    session,
  );
  try {
    await body();
  } finally {
    await chrome.call("Emulation.setTouchEmulationEnabled", { enabled: false }, session);
  }
}
const present = async () => {
  await key("Enter", META);
  await until("在放映", async () => !(await ui.editing()));
};

describe.skipIf(!hasChrome())("forge 版的总览和放映（真浏览器）", () => {
  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-show-chrome-"));
    session = await openPage(chrome);
    await chrome.call(
      "Emulation.setDeviceMetricsOverride",
      { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false },
      session,
    );
  });
  afterAll(async () => {
    await chrome?.close();
    cleanUp();
  });

  test("总览：点第 4 页回到编辑，停在第 4 页；Esc 关掉，停在原来那页", () =>
    withDeck(async () => {
      await key("o");
      expect(await tiles()).toEqual([
        ["2027 年开店计划", false, true],
        ["2027 年开 12 家店，重心放在华东", false, false],
        ["上半年先开 7 家，上海和深圳打头", false, false],
        ["新店让 2027 年销售额多出近三成", false, false],
        ["三月前签下上海四个铺位", false, false],
      ]);
      await click("#fe-over .fe-tile:nth-child(4)");
      expect([await ui.overviewShown(), await ui.editing(), await here()]).toEqual([
        false,
        true,
        "sales",
      ]);
      await key("o");
      await key("Escape");
      expect([await ui.overviewShown(), await ui.editing(), await here()]).toEqual([
        false,
        true,
        "sales",
      ]);
    }));

  test("总览里右键隐藏一页、换给谁看、换语言，图跟着变；隐藏的页点得开", () =>
    withDeck(async () => {
      await key("o");
      await click("#fe-over .fe-tile:nth-child(3)", "right");
      await ui.contextCommand("page-hide");
      await until("第 3 页变灰", async () => (await tiles())[2]![1]);
      expect(await tiles()).toMatchObject([
        ["2027 年开店计划", false, false],
        ["2027 年开 12 家店，重心放在华东", false, false],
        ["上半年先开 7 家，上海和深圳打头", true, true],
        ["新店让 2027 年销售额多出近三成", false, false],
        ["三月前签下上海四个铺位", false, false],
      ]);
      await key("l");
      await until("换成英文", async () => /[a-z]/.test((await tiles())[0]![0]));
      await click("#fe-over .fe-tile:nth-child(3)");
      expect([await ui.overviewShown(), await here()]).toEqual([false, "stores"]);
    }));

  test("⌘↩ 从这一页放，占满屏幕；点工具条翻页，逐项出来；Esc 回到编辑，停在放到的那一页", () =>
    withDeck(async () => {
      await go("summary");
      await present();
      await until("占满屏幕", full);
      expect([await count(), await waiting(), await ui.buttonsSeen()]).toEqual([
        "2 / 5",
        15,
        [...BAR, "show-exit"],
      ]);
      for (const left of [10, 5, 0]) {
        await click("#fe-bar [data-cmd=show-next]");
        expect(await waiting()).toBe(left);
      }
      await click("#fe-bar [data-cmd=show-next]");
      expect(await count()).toBe("3 / 5");
      await click("#fe-bar [data-cmd=show-prev]");
      expect([await count(), await waiting()]).toEqual(["2 / 5", 0]);
      await key(" ");
      await key("Escape");
      await until("回到编辑", () => ui.editing());
      await until("不占满屏幕了", async () => !(await full()));
      expect(await here()).toBe("stores");
    }));

  test("⇧⌘↩ 从头放；数字加回车跳页，Esc 先取消数字；放映里开总览点一页接着放", () =>
    withDeck(async () => {
      await go("sales");
      await key("Enter", META | SHIFT);
      await until("在放映", async () => !(await ui.editing()));
      expect(await here()).toBe("cover");
      await key("4");
      expect(await run(`document.querySelector('#fe-jump.open').textContent`)).toBe(
        "第 4 页，按回车跳过去",
      );
      await key("Escape");
      expect([
        await run(`document.querySelector('#fe-jump.open')`),
        await ui.editing(),
        await here(),
      ]).toEqual([null, false, "cover"]);
      await key("4");
      await key("Enter");
      expect(await here()).toBe("sales");
      await key("o");
      expect(await ui.overviewShown()).toBe(true);
      await click("#fe-over .fe-tile:nth-child(3)");
      expect([await ui.overviewShown(), await ui.editing(), await count()]).toEqual([
        false,
        false,
        "3 / 5",
      ]);
      await key("o");
      await key("Escape");
      expect([await ui.overviewShown(), await ui.editing(), await count()]).toEqual([
        false,
        false,
        "3 / 5",
      ]);
    }));

  test("浏览器不给全屏：照样放映，说一句怎么办；网址加 ?nofs 不去要全屏", async () => {
    await withDeck(async () => {
      await run(
        `document.documentElement.requestFullscreen = () => Promise.reject(new TypeError('no'))`,
      );
      await present();
      await until(
        "说一句",
        async () => (await ui.shownToast()) === "这个浏览器不能全屏，把窗口放大来放",
      );
      await click("#fe-bar [data-cmd=show-next]");
      expect(await count()).toBe("2 / 5");
    });
    await withDeck(
      async () => {
        await run(
          `(window.asked = 0, document.documentElement.requestFullscreen = () => (window.asked++, Promise.resolve()))`,
        );
        await present();
        expect(await run(`window.asked`)).toBe(0);
        await key("f");
        expect(await run(`window.asked`)).toBe(1);
      },
      { query: "?nofs" },
    );
  });

  test("H 藏起工具条、再按找回来；讲稿和批注开着时页面让开，不被盖住；退出放映再进，工具条还在", () =>
    withDeck(async () => {
      await present();
      await key("h");
      expect([await ui.buttonsSeen(), await ui.shownToast()]).toEqual([
        [],
        "工具条藏起来了，按 H 找回来",
      ]);
      await key("h");
      expect(await ui.buttonsSeen()).toEqual([...BAR, "show-exit"]);
      await key("n");
      await click("#fe-bar [data-cmd=comment-panel-toggle]");
      await until("批注开着", async () => (await ui.tabOn()) === "批注");
      const [page, notes, panel, bar] = await boxes("#stage", "#nt", "#rv", "#fe-bar");
      expect([
        page!.bottom <= notes!.top,
        page!.right <= panel!.left,
        notes!.bottom <= bar!.top,
        bar!.right <= panel!.left,
      ]).toEqual([true, true, true, true]);
      expect(await run(`document.querySelector('.fe-tab.on').textContent`)).toBe("留言");
      await key("h");
      await key("Escape");
      await until("回到编辑", () => ui.editing());
      await present();
      expect(await ui.buttonsSeen()).toEqual([...BAR, "show-exit"]);
    }));

  test("触屏：放映时左右滑、点两边翻页；在工具条、讲稿、批注上滑不翻；编辑时在页面上滑也不翻", () =>
    withDeck(async () => {
      await go("stores");
      await byHand(async () => {
        await swipe([700, 450], -200);
        expect(await here()).toBe("stores");
        await run(`window.DECK.shell.set('show')`);
        await swipe([700, 450], -200);
        expect(await here()).toBe("sales");
        await swipe([500, 450], 200);
        expect(await here()).toBe("stores");
        await swipe([1200, 450], 0);
        expect(await here()).toBe("sales");
        await swipe([80, 450], 0);
        expect(await here()).toBe("stores");
        await key("n");
        await ui.command("show-bar-comments");
        await until("批注开着", async () => (await ui.tabOn()) === "批注");
        for (const css of ["#fe-bar .fe-count", "#nt .nt-body", "#rv .fe-list"]) {
          await swipe(await centre(css), -120);
          expect([css, await here()]).toEqual([css, "stores"]);
        }
      });
    }));

  test("别的电脑打开：横条说清为什么不能改；能翻页、看总览、写留言；没有改稿的东西", () =>
    withDeck(
      async () => {
        await until(
          "横条出来",
          async () =>
            (await ui.warning()) ===
            "要改，在开服务的那台电脑上用 127.0.0.1 或 localhost 打开。这里能看、能批注",
        );
        expect([await ui.hasToolbar(), await ui.buttonsSeen()]).toEqual([false, BAR]);
        await click("#fe-bar [data-cmd=show-next]");
        expect(await here()).toBe("summary");
        await key("Escape");
        expect(await ui.overviewShown()).toBe(true);
        await click("#fe-over .fe-tile:nth-child(2)", "right");
        expect(await ui.menuWords()).toEqual([]);
        await click("#fe-over .fe-tile:nth-child(4)");
        expect([await ui.overviewShown(), await here()]).toEqual([false, "sales"]);
        await run(
          `(() => { const t = window.DECK.current().el.querySelector('.b[data-id="title"] .tb'); t.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); })()`,
        );
        expect(await run(`document.querySelectorAll('[contenteditable]').length`)).toBe(0);
        await key("?", SHIFT);
        expect(
          (await ui.shortcutsListed()).filter(
            id =>
              !/^(show-|page-first-last|view-|comment-new|notes-|presenter-open|lang-|audience-)/.test(
                id,
              ),
          ),
        ).toEqual([]);
        await key("Escape");
        await click("#fe-bar [data-cmd=comment-panel-toggle]");
        await run(
          `(() => { const words = document.querySelector('#rv .fe-whole'); words.value = '这页留到最后讲'; words.dispatchEvent(new Event('input')); })()`,
        );
        await click("#rv .fe-list-foot .fe-send");
        await until("留言写上了", async () =>
          (await run(`document.querySelector('#rv .fe-list').textContent`)).includes(
            "这页留到最后讲",
          ),
        );
        const [x, y] = (await run(
          `(() => { const r = document.querySelector('#fe-banner .fe-square').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`,
        )) as [number, number];
        const mouse = (type: string) =>
          chrome.call(
            "Input.dispatchMouseEvent",
            { type, x, y, button: "left", clickCount: 1 },
            session,
          );
        await mouse("mousePressed");
        await run(`window.DECK.show(0)`);
        await mouse("mouseReleased");
        expect(await ui.warning()).toBe(null);
      },
      { ip: ELSEWHERE },
    ));

  test("直接打开 index.html：横条说没开本地服务；网址加 ?show 时不出横条，Esc 是总览", async () => {
    const dir = tempDir("forge-show-file-");
    copyDemo(dir);
    expect(spawn([process.execPath, CLI, "build", dir], dir).code).toBe(0);
    const file = asUri(join(dir, "index.html"));
    await open(file, "!!window.DECK.ed");
    await until(
      "横条出来",
      async () => (await ui.warning()) === "没开本地服务，这里只能看。批注只存在这个浏览器里",
    );
    expect(await ui.buttonsSeen()).toEqual(BAR);
    await withDeck(
      async () => {
        expect([await ui.warning(), await ui.editing()]).toEqual([null, false]);
        await key("Escape");
        expect([await ui.overviewShown(), await ui.editing()]).toEqual([true, false]);
      },
      { query: "?show" },
    );
  });

  test("讲者窗口：左上这一页、右上下一页、下面讲稿，互不盖住；写着第几页和还有几样没出来", () =>
    withDeck(async () => {
      const name = await run(`'deck-pv:' + window.DECK.id`),
        url = await run(`location.href.split('#')[0]`);
      await run(`window.name = ${JSON.stringify(name)}`);
      try {
        await open(`${url}?pv#2`, "!!document.querySelector('.fe-pv-at')");
        await until(
          "写着第几页",
          async () =>
            (await run(`document.querySelector('.fe-pv-at').textContent`)) ===
            "第 2 页，共 5 页，还有 15 样没出来",
        );
        const [page, next, notes, foot] = await boxes(
          "#stage",
          ".pv-next",
          ".pv-notes",
          ".pv-foot",
        );
        expect([
          page!.right < next!.left,
          page!.bottom <= notes!.top,
          next!.bottom <= notes!.top,
          notes!.bottom <= foot!.top,
          foot!.bottom <= 900,
          notes!.right <= 1262,
        ]).toEqual([true, true, true, true, true, true]);
        await key("ArrowRight");
        await until(
          "出了一样",
          async () =>
            (await run(`document.querySelector('.fe-pv-at').textContent`)) ===
            "第 2 页，共 5 页，还有 10 样没出来",
        );
      } finally {
        await run(`window.name = ''`);
        await open(url, editing);
      }
    }));
});
