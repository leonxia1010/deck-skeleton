import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, copyDemo, hasChrome, REPO, tempDir, until } from "../harness.ts";
import { BUTTON_IDS, editing, midReload, Ui } from "./ui.ts";

const KEYS: Record<string, [string, number]> = {
  Escape: ["Escape", 27],
  Enter: ["Enter", 13],
  "0": ["Digit0", 48],
  ")": ["Digit0", 48],
  "?": ["Slash", 191],
  Tab: ["Tab", 9],
  ArrowDown: ["ArrowDown", 40],
  ArrowRight: ["ArrowRight", 39],
};
const SHIFT = 8,
  META = 4,
  CTRL = 2;
const MESSAGE_ONLY = ["state-master-unavailable"],
  ONLY_IN_A_COPY = ["export-changes"];
const PAGE_MENU = [
  "复制这一页 ⌘D",
  "新建一页 ↩",
  "加一个方案",
  "-",
  "隐藏这一页",
  "从这一页放映 ⌘↩",
  "换版式",
  "给谁看",
  "-",
  "从这一页起新开一节",
  "移动",
  "-",
  "删除这一页 ⌫",
];

let chrome: Chrome, session: string;
const run = (js: string) => evaluate(chrome, session, js);
const ui = new Ui(run);
const here = () => run(`window.DECK.current().name`) as Promise<string>;
const settled = () => until("画完", () => run(`!window.DECK.ed.waiting() && !window.DECK.busy()`));
const go = (page: string) =>
  run(`window.DECK.show(window.DECK.list().findIndex(s => s.dataset.page === '${page}'))`);

async function key(k: string, modifiers = 0, wait = true): Promise<void> {
  const [code, vk] = KEYS[k] ?? [`Key${k.toUpperCase()}`, k.toUpperCase().charCodeAt(0)];
  for (const type of ["rawKeyDown", "keyUp"])
    await chrome.call(
      "Input.dispatchKeyEvent",
      { type, key: k, code, windowsVirtualKeyCode: vk, modifiers },
      session,
    );
  if (wait) await settled();
}
async function mouse(x: number, y: number, button: "left" | "right" = "left"): Promise<void> {
  for (const type of ["mousePressed", "mouseReleased"])
    await chrome.call("Input.dispatchMouseEvent", { type, x, y, button, clickCount: 1 }, session);
}
const middleOf = (id: string) =>
  run(
    `(() => { const r = window.DECK.current().el.querySelector('.b[data-id="${id}"]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`,
  ) as Promise<[number, number]>;

async function withDeck(
  body: (dir: string) => Promise<void>,
  { ip = "127.0.0.1", prep = () => {} }: { ip?: string; prep?: (dir: string) => void } = {},
): Promise<void> {
  const dir = tempDir("forge-frame-");
  copyDemo(dir);
  prep(dir);
  const service = new ForgeService(dir);
  await service.start();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: req => service.handle(req, ip),
  });
  await run(`window.oldPage = true`);
  await chrome.call("Page.navigate", { url: `http://127.0.0.1:${server.port}/` }, session);
  await until("页面开好", () =>
    run(
      `!window.oldPage && !!window.DECK && !!window.DECK.ed && document.readyState === 'complete' && (${editing} || ${ip !== "127.0.0.1"})`,
    ).catch(midReload),
  );
  try {
    await body(dir);
  } finally {
    await run(
      `window.DECK.ed.discard().then(() => (localStorage.removeItem('deck-version:' + window.DECK.id + location.pathname)))`,
    );
    void server.stop(true);
  }
}
const layouts = (dir: string) => {
  const file = join(dir, "deck.forge"),
    deck = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ ...deck, layouts: { 内页: { zh: [], en: [] } } }));
};
const stillWeb = (dir: string) => {
  const file = join(dir, "pages/02-summary.forge"),
    page = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(join(dir, "assets/live.html"), "<!doctype html><p>活的</p>");
  for (const lang of ["zh", "en"])
    page[lang].blocks.push({
      id: "live",
      html: "assets/live.html",
      bbox: [800, 480, 80, 40],
      poster: "assets/logo.svg",
    });
  writeFileSync(file, JSON.stringify(page));
};

describe.skipIf(!hasChrome())("forge 版的外框（真浏览器）", () => {
  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-frame-chrome-"));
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

  test("左栏收起来页面就变宽，展开又变回去，按钮上看得出收着还是开着；刷新以后还是收着的", () =>
    withDeck(async () => {
      const wide = await ui.pageWidth(),
        filled = () =>
          run(
            `document.querySelector('[data-cmd=view-rail-toggle] .fe-pane').getBoundingClientRect().width > 1`,
          );
      expect(await filled()).toBe(true);
      await ui.command("view-rail-toggle");
      await until("左栏收好", async () => !(await ui.railShown()) && !(await filled()));
      expect([await ui.isOn("view-rail-toggle"), (await ui.pageWidth()) > wide]).toEqual([
        false,
        true,
      ]);
      const wider = await ui.pageWidth();
      await run(`window.oldPage = true`);
      await chrome.call("Page.reload", {}, session);
      await until("刷新完", () =>
        run(`!window.oldPage && !!window.DECK && !!window.DECK.ed && ${editing}`).catch(midReload),
      );
      expect([await ui.railShown(), await ui.pageWidth()]).toEqual([false, wider]);
      expect(await filled()).toBe(false);
      await ui.command("view-rail-toggle");
      await until("左栏展开、页面变回去", async () => (await ui.pageWidth()) === wide);
      expect([await ui.railShown(), await filled()]).toEqual([true, true]);
    }));

  test("右边面板和左栏开合是滑的，滑完的位置和不滑时一样；系统设了减少动效就不滑", () =>
    withDeck(async () => {
      const press = (button: string, width: string) =>
        run(
          `(document.querySelector('[data-cmd=${button}]').click(), getComputedStyle(document.body).getPropertyValue('${width}'), document.getAnimations().some(a => a.transitionProperty === '${width}'))`,
        ) as Promise<boolean>;
      const flip = () => press("comment-panel-toggle", "--fe-side"),
        fold = () => press("view-rail-toggle", "--fe-rail");
      const placed = () =>
        run(
          `(() => { const panel = document.getElementById('rv'), box = panel.getBoundingClientRect(); return [getComputedStyle(panel).display === 'none' ? null : Math.round(box.left), Math.round(window.DECK.current().el.getBoundingClientRect().width)]; })()`,
        ) as Promise<[number | null, number]>;
      const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
      const shut = await placed();
      expect([await flip(), shut[0]]).toEqual([false, null]);
      const open = await placed();
      expect([open[0], open[1] < shut[1]]).toEqual([1280 - 8 - 370, true]);
      expect([await flip(), await placed()]).toEqual([false, shut]);
      await chrome.call(
        "Emulation.setEmulatedMedia",
        { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] },
        session,
      );
      try {
        expect(await flip()).toBe(true);
        await until("面板滑到位", async () => same(await placed(), open));
        expect(await flip()).toBe(true);
        await until("面板滑走", async () => same(await placed(), shut));
        expect(await fold()).toBe(true);
        await until(
          "左栏收好",
          async () => !(await ui.railShown()) && (await placed())[1] > shut[1],
        );
        expect(await fold()).toBe(true);
        await until("左栏展开", async () => same(await placed(), shut));
      } finally {
        await chrome.call("Emulation.setEmulatedMedia", {}, session);
      }
    }));

  test("缩略图上的「⋯」和右键打开的是同一份菜单；选了几页，菜单说的是几页", () =>
    withDeck(async () => {
      await ui.command("page-context-menu");
      const dots = await ui.menuWords();
      await key("Escape");
      expect(await ui.menuWords()).toEqual([]);
      const { x, y } = await ui.thumbBox(0);
      await mouse(x, y, "right");
      expect([dots, await ui.menuWords()]).toEqual([PAGE_MENU, PAGE_MENU]);
      await key("Escape");
      await key("a", META);
      await ui.command("page-context-menu");
      expect((await ui.menuWords()).filter(word => word.includes("这 5 页"))).toEqual([
        "复制这 5 页 ⌘D",
        "隐藏这 5 页",
        "删除这 5 页 ⌫",
      ]);
      expect(await ui.pickedPages()).toEqual([1, 2, 3, 4, 5]);
    }));

  test("母版视图里的「⋯」和右键也是同一份菜单；横条说几页跟着变，点「回到」就回来", () =>
    withDeck(
      async () => {
        await go("stores");
        await key("m");
        expect(await ui.masterBanner()).toBe("在改母版，4 页跟着变");
        await run(`window.DECK.show(1)`);
        expect(await ui.masterBanner()).toBe("在改版式「内页」，还没有页在用");
        await ui.command("layout-context-menu");
        const dots = await ui.menuWords();
        await key("Escape");
        const { x, y } = await ui.thumbBox(1);
        await mouse(x, y, "right");
        expect([dots, await ui.menuWords()]).toEqual([
          ["新建版式", "复制版式", "重命名版式", "-", "删除版式"],
          dots,
        ]);
        await key("Escape");
        expect(await ui.faceOf("master-leave")).toBe("回到第 3 页");
        await ui.command("master-leave");
        expect([await ui.inMaster(), await here()]).toEqual([false, "stores"]);
      },
      { prep: layouts },
    ));

  test("按 Esc：先关菜单，再取消选中，什么都没选就去总览，再按回来；按方向键不翻页", () =>
    withDeck(async () => {
      await go("summary");
      await run(
        `window.DECK.shell.select(window.DECK.current().el.querySelector('.b[data-id="title"]'))`,
      );
      await ui.command("menu-view");
      await key("Escape");
      expect([await ui.menuWords(), await ui.picked(), await ui.overviewShown()]).toEqual([
        [],
        "title",
        false,
      ]);
      await key("Escape");
      expect([await ui.picked(), await ui.overviewShown()]).toEqual([null, false]);
      await key("ArrowRight");
      await key("ArrowDown");
      expect(await here()).toBe("summary");
      await key("Escape");
      expect(await ui.overviewShown()).toBe(true);
      await key("Escape");
      expect([await ui.overviewShown(), await ui.editing(), await here()]).toEqual([
        false,
        true,
        "summary",
      ]);
    }));

  test("打开时先是编辑器的空框：页面还没读完，稿子内容就已经藏着，等编辑器装好一起出来", () =>
    withDeck(async () => {
      const { identifier } = await chrome.call(
        "Page.addScriptToEvaluateOnNewDocument",
        {
          source: `window.seen = []; new MutationObserver((_, watch) => { const stage = document.getElementById('stage'); if (!stage) return; const look = [getComputedStyle(stage).visibility, !!document.getElementById('fe-top')].join(); if (window.seen.at(-1) !== look) window.seen.push(look); if (look === 'visible,true') watch.disconnect(); }).observe(document, { childList: true, subtree: true });`,
        },
        session,
      );
      try {
        await run(`window.oldPage = true`);
        await chrome.call("Page.reload", {}, session);
        const seen = (await until("编辑器出来", async () => {
          const now = (await run(`JSON.stringify(window.seen ?? [])`).catch(midReload)) as string;
          return !!now && now.includes("visible,true") && (JSON.parse(now) as string[]);
        })) as string[];
        expect([seen[0], seen.at(-1), seen.includes("visible,false")]).toEqual([
          "hidden,false",
          "visible,true",
          false,
        ]);
        await until("页面开好", () => run(`!window.oldPage && ${editing}`));
      } finally {
        await chrome.call("Page.removeScriptToEvaluateOnNewDocument", { identifier }, session);
      }
    }));

  test("缩放：加减号一次到下一个整数档、菜单、⇧0 和 ⌘0；放大以后滚轮能挪页面，挪不出边；点中的还是眼前那一块", () =>
    withDeck(async () => {
      const fit = await ui.pageWidth();
      expect(await ui.faceOf("menu-zoom")).toBe(`${Math.round((fit / 1920) * 100)}%`);
      const stops = [10, 25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400],
        up = stops.find(stop => stop > (fit / 1920) * 100 + 0.5)!,
        down = stops.findLast(stop => stop < up)!;
      const shown = async () => [await ui.faceOf("menu-zoom"), Math.round(await ui.pageWidth())];
      await ui.command("view-zoom-in");
      expect(await shown()).toEqual([`${up}%`, Math.round(19.2 * up)]);
      await ui.command("view-zoom-out");
      expect(await shown()).toEqual([`${down}%`, Math.round(19.2 * down)]);
      await key(")", SHIFT);
      expect([
        await ui.pageWidth(),
        await ui.faceOf("menu-zoom"),
        await ui.isOn("view-zoom-full"),
      ]).toEqual([1920, "100%", true]);
      await go("summary");
      const left = () =>
          run(`window.DECK.current().el.getBoundingClientRect().left`) as Promise<number>,
        was = await left();
      await chrome.call(
        "Input.dispatchMouseEvent",
        { type: "mouseWheel", x: 640, y: 360, deltaX: -120, deltaY: 0 },
        session,
      );
      await until("页面跟着滚轮挪", async () => (await left()) === was + 120);
      await chrome.call(
        "Input.dispatchMouseEvent",
        { type: "mouseWheel", x: 640, y: 360, deltaX: -9000, deltaY: -9000 },
        session,
      );
      const room = await run(`document.querySelector('#fe-room').getBoundingClientRect().left`);
      await until("挪到头停住", async () => Math.abs((await left()) - room - 32) < 1);
      await mouse(...(await middleOf("title")));
      expect(await ui.picked()).toBe("title");
      await ui.command("view-fit");
      expect([await ui.pageWidth(), await ui.isOn("view-fit")]).toEqual([fit, true]);
      await key(")", SHIFT);
      await key("0", META);
      expect(await ui.pageWidth()).toBe(fit);
    }));

  test("触摸板捏合、张开，或按住 Ctrl 滚滚轮：页面跟着缩放，指着的那一点不动，缩到最小就停", () =>
    withDeck(async () => {
      await key(")", SHIFT);
      const at = [640, 360] as const;
      const box = async () =>
          JSON.parse(
            (await run(
              `(r => JSON.stringify([r.left, r.top, r.width]))(window.DECK.current().el.getBoundingClientRect())`,
            )) as string,
          ) as [number, number, number],
        pinch = (deltaY: number) =>
          chrome.call(
            "Input.dispatchMouseEvent",
            { type: "mouseWheel", x: at[0], y: at[1], deltaX: 0, deltaY, modifiers: CTRL },
            session,
          );
      const [left, top, width] = await box(),
        under = [(at[0] - left) / width, (at[1] - top) / width] as const;
      await pinch(-20);
      const [l, t, w] = await until("张开就放大", async () => {
        const now = await box();
        return now[2] > width + 1 && now;
      });
      expect(w / width).toBeCloseTo(Math.exp(0.2), 2);
      expect(Math.abs(l + under[0] * w - at[0])).toBeLessThan(1);
      expect(Math.abs(t + under[1] * w - at[1])).toBeLessThan(1);
      expect(await ui.faceOf("menu-zoom")).toBe(`${Math.round(w / 19.2)}%`);
      for (let k = 0; k < 14; k++) await pinch(30);
      await until("捏合缩到最小", async () => Math.round((await box())[2]) === 192);
      await pinch(30);
      expect(Math.round((await box())[2])).toBe(192);
    }));

  test("语言和给谁看：按钮上写着现在的，点开列出全部；按 L、V 一个个换；不在第一个版本时顶上有牌子，点它回去", () =>
    withDeck(async () => {
      expect([
        await ui.faceOf("lang-switch"),
        await ui.faceOf("audience-switch"),
        await ui.faceOf("audience-first"),
      ]).toEqual(["中文", "对内", null]);
      await ui.command("lang-switch");
      expect(await ui.menuRows()).toEqual([
        { id: "lang-switch", label: "中文", ticked: true },
        { id: "lang-switch", label: "EN", ticked: false },
      ]);
      await ui.command("lang-switch");
      await ui.command("language", "EN");
      expect([await run(`window.DECK.current().lang`), await ui.faceOf("lang-switch")]).toEqual([
        "en",
        "EN",
      ]);
      await key("l");
      expect(await ui.faceOf("lang-switch")).toBe("中文");
      await ui.command("audience-switch");
      expect((await ui.menuRows()).map(row => row.label)).toEqual(["对内", "对外"]);
      await ui.command("audience-switch");
      await ui.command("audience", "对外");
      expect([
        await run(`window.DECK.version()`),
        await ui.faceOf("audience-switch"),
        await ui.faceOf("audience-first"),
      ]).toEqual(["external", "对外", "对外"]);
      expect(await ui.toast()).toMatch(/^对外｜\d 页$/);
      await ui.command("audience-first");
      expect([await ui.faceOf("audience-switch"), await ui.faceOf("audience-first")]).toEqual([
        "对内",
        null,
      ]);
      await key("v");
      expect(await ui.faceOf("audience-switch")).toBe("对外");
      await key("v");
      expect(await ui.faceOf("audience-switch")).toBe("对内");
    }));

  test("没改过时顶栏没有保存和撤销；改了出现「保存 1 处」，能放弃，要点两次；存不上时横条说原因", () =>
    withDeck(async () => {
      const seen = async () =>
        (await ui.buttonsSeen()).filter(id => ["undo", "redo", "save", "menu-save"].includes(id));
      expect([await seen(), await ui.saveButton()]).toEqual([[], null]);
      const change = () =>
        run(
          `(() => { const u = window.DECK.current().el.querySelector('.b[data-id="title"] > .tb'); window.DECK.ed.start(u); getSelection().selectAllChildren(u); document.execCommand('insertText', false, '改了'); window.DECK.ed.commit(); })()`,
        );
      await go("summary");
      await change();
      expect([await ui.saveButton(), await seen()]).toEqual([
        "保存 1 处",
        ["undo", "redo", "save", "menu-save"],
      ]);
      await ui.command("save-discard");
      expect([await ui.saveButton(), await ui.menuWords()]).toEqual([
        "保存 1 处",
        ["保存 ⌘S", "再点一次就放弃 1 处"],
      ]);
      await ui.command("save-discard");
      await until("改动放弃了", async () => (await ui.saveButton()) === null);
      await change();
      await run(
        `(() => { const real = window.fetch; window.fetch = (path, how) => how && how.method === 'POST' ? Promise.reject(new Error('断了')) : real(path, how); window.mend = () => { window.fetch = real; }; })()`,
      );
      await key("s", META);
      expect([await ui.warning(), await ui.saveButton()]).toEqual([
        "没存上，本地服务停了。改的还在页面上",
        "1 处没存上",
      ]);
      await run(`window.mend()`);
      await run(
        `[...document.querySelectorAll('#fe-banner button')].find(b => b.textContent === '再存一次').click()`,
      );
      await until("存好了", async () => (await ui.saveButton()) === null);
      expect(await ui.warning()).toBe(null);
    }));

  test("右边的卡片：属性和批注两个开关各开各的，再点一次收起来；改动历史从菜单里开", () =>
    withDeck(async () => {
      expect(await ui.tabOn()).toBe(null);
      await ui.command("view-right-toggle");
      expect([
        await ui.tabOn(),
        await ui.isOn("view-right-toggle"),
        await ui.isOn("comment-panel-toggle"),
      ]).toEqual(["属性", true, false]);
      await ui.command("comment-panel-toggle");
      expect([
        await ui.tabOn(),
        await ui.isOn("view-right-toggle"),
        await ui.isOn("comment-panel-toggle"),
      ]).toEqual(["批注", false, true]);
      await ui.openPanel("history");
      expect([await ui.tabOn(), await ui.findShown()]).toEqual(["历史", false]);
      await ui.command("comment-panel-toggle");
      await ui.command("comment-panel-toggle");
      expect(await ui.tabOn()).toBe(null);
    }));

  test("改动历史顶上能写自己的名字，保存以后每条改动写着是谁改的", () =>
    withDeck(async dir => {
      await ui.openPanel("history");
      await run(
        `(() => { const name = document.querySelector('#rv .fe-who input'); name.value = '  小周 '; name.dispatchEvent(new Event('change')); })()`,
      );
      await go("summary");
      await ui.command("page-hide");
      await settled();
      await key("s", META);
      await until("存好了", async () => (await ui.saveButton()) === null);
      const { applied } = JSON.parse(readFileSync(join(dir, "review/changes.json"), "utf8"));
      expect(applied.map((change: { by: string }) => change.by)).toEqual(["小周"]);
      await run(`localStorage.removeItem('deck-editor-name')`);
    }));

  test("右键页面上的一块：列出能做的；右键空白处没有菜单", () =>
    withDeck(async () => {
      await go("summary");
      await mouse(...(await middleOf("title")), "right");
      expect([await ui.picked(), await ui.menuWords()]).toEqual([
        "title",
        ["改字 ↩", "写批注 ⇧⌘M", "问 AI /", "-", "删掉 ⌫"],
      ]);
      await key("Escape");
      const [x, y] = await run(
        `(() => { const r = window.DECK.current().el.getBoundingClientRect(); return [r.left + 6, r.bottom - 6]; })()`,
      );
      await mouse(x, y, "right");
      expect(await ui.menuWords()).toEqual([]);
    }));

  test("打印：一页一张，只有现在这种语言、现在这个版本、没隐藏的页，外框和没保存的记号都不印；浏览器插件往页面上加了东西也不多出一页", () =>
    withDeck(async () => {
      const paper = async () => {
        const { data } = await chrome.call(
            "Page.printToPDF",
            { preferCSSPageSize: true, printBackground: true },
            session,
          ),
          pdf = Buffer.from(data, "base64").toString("latin1");
        return [
          (pdf.match(/\/Type\s*\/Page\b(?!s)/g) ?? []).length,
          /\/MediaBox\s*\[\s*0 0 (\d+)(?:\.\d+)? (\d+)/.exec(pdf)?.slice(1).map(Number),
        ];
      };
      expect(await paper()).toEqual([5, [1440, 810]]);
      await go("stores");
      await ui.command("page-hide");
      await settled();
      expect((await paper())[0]).toBe(4);
      await run(
        `(document.documentElement.append(Object.assign(document.createElement('div'), { id: 'from-an-extension' })), document.body.append(document.createElement('div')))`,
      );
      expect((await paper())[0]).toBe(4);
      await run(`document.getElementById('from-an-extension').remove()`);
      await run(`dispatchEvent(new Event('beforeprint'))`);
      await chrome.call("Emulation.setEmulatedMedia", { media: "print" }, session);
      expect(
        await run(
          `['#fe', '#toast', '#fe-banner'].map(css => getComputedStyle(document.querySelector(css)).display)`,
        ),
      ).toEqual(["none", "none", "none"]);
      await chrome.call("Emulation.setEmulatedMedia", { media: "screen" }, session);
      await run(`dispatchEvent(new Event('afterprint'))`);
      expect(await run(`document.querySelectorAll('.fe-paper').length`)).toBe(0);
    }));

  test("别的电脑打开：没有外框，能看、能放映、能写批注，横条说清为什么不能改", () =>
    withDeck(
      async () => {
        expect([await ui.hasToolbar(), await ui.editing(), await ui.canComment()]).toEqual([
          false,
          false,
          true,
        ]);
        expect(await ui.buttonsSeen()).toEqual([
          "show-prev",
          "show-next",
          "view-overview",
          "comment-panel-toggle",
          "notes-toggle",
          "lang-switch",
          "audience-switch",
          "show-fullscreen",
          "view-shortcuts",
        ]);
        expect(await ui.warning()).toBe(
          "要改，在开服务的那台电脑上用 127.0.0.1 或 localhost 打开。这里能看、能批注",
        );
        await key("ArrowRight");
        expect(await here()).toBe("summary");
        await key("Escape");
        expect(await ui.overviewShown()).toBe(true);
        await key("Escape");
        expect(await ui.overviewShown()).toBe(false);
        await ui.command("show-bar-comments");
        expect(
          await run(
            `(() => { const r = document.querySelector('#rv').getBoundingClientRect(), p = window.DECK.current().el.getBoundingClientRect(); return [innerWidth - r.right, r.top, innerHeight - r.bottom, p.right <= r.left, document.querySelectorAll('#rv .fe-new, #rv .fe-whole').length]; })()`,
          ),
        ).toEqual([8, 10, 9, true, 2]);
        await ui.command("show-bar-comments");
      },
      { ip: "192.168.1.20" },
    ));

  test("命令表里每个编号都点得到：有按钮的在真网页上找得到按钮，只有按键的在快捷键说明里写着", () =>
    withDeck(
      async () => {
        const table = [
          ...readFileSync(join(REPO, "src/forge/front/commands.ts"), "utf8").matchAll(
            /^  "([\w-]+)": \{/gm,
          ),
        ].map(found => found[1]!);
        const seen = new Set<string>();
        const look = async () => (await ui.buttonsSeen()).forEach(id => seen.add(id));
        const walk = async () => (await ui.commands()).forEach(id => seen.add(id));
        await walk();
        await ui.command("ask-open");
        await look();
        await key("Escape");
        await ui.command("page-layout-menu");
        await key("Escape");
        await run(
          `(() => { const D = window.DECK; D.show(1); const u = D.current().el.querySelector('.b[data-id="title"] > .tb'); D.ed.start(u); getSelection().selectAllChildren(u); document.execCommand('insertText', false, '改了'); })()`,
        );
        if (await ui.tabOn()) await ui.command("view-right-toggle");
        await ui.command("text-color-menu");
        await look();
        await key("Escape", 0, false);
        await run(`window.DECK.ed.commit()`);
        await run(`window.DECK.setVersion('external')`);
        await walk();
        await run(
          `(() => { const D = window.DECK; D.shell.select([...D.current().el.querySelectorAll('.b[data-id]:not([data-master])')].filter(b => !b.parentElement.closest('.b')).slice(0, 4)); })()`,
        );
        await ui.command("align-menu");
        await look();
        for (const [page, id] of [
          ["cover", "mark"],
          ["next", "steps"],
          ["stores", "stores"],
          ["stores", "foot"],
          ["summary", "live"],
          ["summary", "c1"],
        ] as const) {
          await go(page);
          await ui.pickLayer(id);
          await look();
        }
        await ui.command("fill-menu");
        await look();
        await key("Escape");
        if (await ui.tabOn()) await ui.command("view-right-toggle");
        await look();
        await key("Escape");
        await mouse(...(await middleOf("title")), "right");
        await look();
        await key("Escape");
        await key("Escape");
        await ui.command("page-new-dialog");
        await look();
        await key("Escape");
        await ui.command("section-new");
        await key("Enter");
        await ui.command("page-find");
        await look();
        await key("Escape");
        await ui.command("find-open");
        await ui.fillFind("店", "");
        await until("查到了", () => ui.replaceAllLabel());
        await look();
        await key("Escape");
        await key("m");
        await run(`window.DECK.show(1)`);
        await walk();
        await key("m");
        await key("?", SHIFT);
        await look();
        const listed = await ui.shortcutsListed();
        await key("?", SHIFT);
        expect(await ui.shortcutsOpen()).toBe(false);
        await ui.setView("show");
        await look();
        await ui.command("show-exit");
        expect(BUTTON_IDS.filter(id => !seen.has(id))).toEqual([]);
        const keysOnly = table.filter(id => !seen.has(id));
        expect(
          table.filter(id => !seen.has(id) && !listed.includes(id) && !ONLY_IN_A_COPY.includes(id)),
        ).toEqual(MESSAGE_ONLY);
        if (process.env.SHOW_COMMANDS)
          console.log(
            `命令表 ${table.length} 个；有按钮 ${table.length - keysOnly.length} 个；只有按键 ${keysOnly.length} 个：${keysOnly.join("、")}`,
          );
      },
      { prep: dir => (layouts(dir), stillWeb(dir)) },
    ));
});
