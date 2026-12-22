import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, hasChrome, REPO, tempDir, until } from "../harness.ts";

const TEMPLATE = join(REPO, "skill-forge", "template");
const SUMMARY = "pages/02-summary.forge";
const STORES = "pages/03-stores.forge";
const NEXT = "pages/05-next.forge";
const KEEP_WHY = "这是原件（模板里搬不过来的东西），只能删";
const MV_NO = "母版视图里不能用，按 M 回到普通视图";
const HELPERS = `(() => {
  const D = window.DECK;
  const own = id => [...D.current().el.querySelectorAll('.b[data-id="' + id + '"]')].find(n => !n.closest('[data-master]')) || null;
  const under = id => [...D.current().el.querySelectorAll('.b[data-id="' + id + '"]')].find(n => n.closest('[data-master]')) || null;
  window.T = {
    go(page) { D.show(D.list().findIndex(s => s.dataset.page === page)); },
    at(id, fx, fy) { const n = own(id) || under(id), r = n.getBoundingClientRect(); return [r.left + r.width * (fx ?? 0.5), r.top + r.height * (fy ?? 0.5)]; },
    k() { const s = D.current().el; return s.getBoundingClientRect().width / s.offsetWidth * 2; },
    key(key, opts) { document.body.dispatchEvent(new KeyboardEvent('keydown', Object.assign({ key, bubbles: true, cancelable: true }, opts || {}))); },
    picked() { return D.shell.sel() ? D.shell.sel().dataset.id : null; },
    status() { return document.querySelector('#sh-status span').textContent; },
    tip() { return document.querySelector('#sh-status .sh-tip').textContent; },
    toast() { return document.getElementById('toast').textContent; },
    rows() { return [...document.querySelectorAll('#sh-left .sh-th')].map(r => (r.querySelector('.sh-lname') || r.querySelector('i')).textContent); },
    cur() { return [...document.querySelectorAll('#sh-left .sh-th')].findIndex(r => r.classList.contains('cur')); },
    row(k) { document.querySelectorAll('#sh-left .sh-th')[k].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })); },
    here() { const s = D.current().el; return s.dataset.layer ? (s.dataset.layer === 'layout' ? s.dataset.name : '母版') : s.dataset.page; },
    master() { return document.body.classList.contains('sh-master'); },
    cmd(tab, label) { [...document.querySelectorAll('#sh-top .sh-tabs button')].find(t => t.textContent === tab).click(); return [...document.querySelectorAll('#sh-top .sh-cmd')].find(b => b.textContent === label); },
    press(tab, label) { const b = this.cmd(tab, label); b.click(); },
    off(tab, label) { return this.cmd(tab, label).hasAttribute('disabled'); },
    lit(tab, label) { return this.cmd(tab, label).classList.contains('on'); },
    menu() { return [...document.querySelectorAll('#sh-menu.open button')].map(b => b.textContent); },
    choose(label) { [...document.querySelectorAll('#sh-menu.open button')].find(b => b.textContent === label).click(); },
    idle() { return !D.ed.waiting() && !document.body.classList.contains('sh-dragging'); },
    style(id) { return (own(id) || under(id)).getAttribute('style'); },
    own(id) { return !!own(id); },
    under(id) { const n = under(id); return n ? (n.closest('[data-master]').dataset.layout || '母版') : null; },
    type(id, text) { const u = own(id).querySelector(':scope > .tb'); D.ed.start(u); getSelection().selectAllChildren(u); document.execCommand('insertText', false, text); D.ed.commit(); },
    field(id) { return (own(id) || under(id)).querySelector('[data-field="page"]').textContent; },
    bg() { return D.current().el.style.background; },
  };
})()`;

const LAYOUTS = {
  内页: {
    bg_color: "#F2F4F1",
    zh: [{ id: "band", rect: "", bbox: [0, 60, 20, 420], fill: "#accent1" }, { id: "kept", keep: 7, name: "原件 7", bbox: [600, 60, 120, 60] }],
    en: [{ id: "band", rect: "", bbox: [0, 60, 20, 420], fill: "#accent1" }, { id: "kept", keep: 7, name: "原件 7", bbox: [600, 60, 120, 60] }],
  },
  封面: { master: false, zh: [{ id: "hero", rect: "", bbox: [0, 0, 960, 120], fill: "#accent3" }], en: [{ id: "hero", rect: "", bbox: [0, 0, 960, 120], fill: "#accent3" }] },
};

let chrome: Chrome;
let session: string;
const run = (js: string) => evaluate(chrome, session, js);

type Deck = { dir: string; stop: () => void };

const text = (dir: string, file: string) => readFileSync(join(dir, file), "utf8");
const raw = (dir: string, file: string) => JSON.parse(text(dir, file));
const files = (dir: string) => Object.fromEntries(["deck.forge", ...readdirSync(join(dir, "pages")).map(f => `pages/${f}`)].map(f => [f, text(dir, f)]));
const layer = (dir: string, name: string | null, lang: string) => (name === null ? raw(dir, "deck.forge").master : raw(dir, "deck.forge").layouts[name])[lang];
const find = (list: Record<string, any>[], id: string): Record<string, any> | undefined => list.find(b => b.id === id);

function layered(dir: string): void {
  const deck = raw(dir, "deck.forge");
  deck.layouts = LAYOUTS;
  writeFileSync(join(dir, "deck.forge"), JSON.stringify(deck, null, 2));
  for (const [file, name] of [[SUMMARY, "内页"], [STORES, "内页"], [NEXT, "封面"]] as const) writeFileSync(join(dir, file), JSON.stringify({ layout: name, ...raw(dir, file) }, null, 2));
}

async function open(prep: (dir: string) => void): Promise<Deck> {
  const dir = tempDir("forge-master-");
  cpSync(TEMPLATE, dir, { recursive: true });
  prep(dir);
  const service = new ForgeService(dir);
  await service.start();
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: req => service.handle(req, "127.0.0.1") });
  await fresh(() => chrome.call("Page.navigate", { url: `http://127.0.0.1:${server.port}/` }, session));
  return { dir, stop: () => server.stop(true) };
}

async function fresh(load: () => Promise<unknown>): Promise<void> {
  await run(`window.oldPage = true`);
  await load();
  await until("新页面拿到改稿状态", () => run(`!window.oldPage && !!window.DECK && !!window.DECK.ed && document.readyState === 'complete' && document.body.classList.contains('sh')`));
  await run(HELPERS);
}

async function withDeck(body: (deck: Deck) => Promise<void>, prep: (dir: string) => void = layered): Promise<void> {
  const deck = await open(prep);
  try {
    await body(deck);
  } finally {
    deck.stop();
  }
}

const mouse = (type: string, [x, y]: number[]) => chrome.call("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 }, session);
const settled = () => until("预览画完", () => run(`T.idle()`));
async function drag(from: number[], to: number[]): Promise<void> {
  await mouse("mousePressed", from);
  for (let k = 1; k <= 6; k++) await mouse("mouseMoved", [from[0]! + ((to[0]! - from[0]!) * k) / 6, from[1]! + ((to[1]! - from[1]!) * k) / 6]);
  await mouse("mouseReleased", to);
  await settled();
}
async function click(at: number[]): Promise<void> {
  await mouse("mousePressed", at);
  await mouse("mouseReleased", at);
}
const at = (id: string, fx = 0.5, fy = 0.5) => run(`T.at(${JSON.stringify(id)}, ${fx}, ${fy})`) as Promise<number[]>;
const pt = async (n: number) => n * ((await run(`T.k()`)) as number);
const key = async (k: string, opts: Record<string, boolean> = {}) => {
  await run(`T.key(${JSON.stringify(k)}, ${JSON.stringify(opts)})`);
  await settled();
};
const save = async () => {
  await run(`window.DECK.ed.save()`);
  await until("保存完", () => run(`!window.DECK.busy() && window.DECK.unsaved() === 0`));
};
const enter = async (row?: number) => {
  await key("m");
  expect(await run(`T.master()`)).toBe(true);
  if (row !== undefined) await run(`T.row(${row})`);
};

describe.skipIf(!hasChrome())("forge 版母版视图（真浏览器）", () => {
  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-master-chrome-"));
    session = await openPage(chrome);
  });
  afterAll(async () => {
    await chrome?.close();
    cleanUp();
  });

  test("进出：M 键和「视图」里的「母版」；进来先看这一页用的版式；Esc 先取消选中再退出，回到进来前那一页", () =>
    withDeck(async () => {
      await run(`T.go('stores')`);
      expect(await run(`T.status()`)).toBe("第 3 页，共 5 页");
      await enter();
      expect(await run(`T.status()`)).toBe("母版视图　版式「内页」");
      expect(await run(`T.lit('视图', '母版')`)).toBe(true);
      expect(await run(`T.lit('视图', '编辑')`)).toBe(false);
      expect(await run(`T.rows()`)).toEqual(["母版", "内页", "封面"]);
      expect(await run(`T.cur()`)).toBe(1);
      await click(await at("band"));
      expect(await run(`T.picked()`)).toBe("band");
      await key("Escape");
      expect([await run(`T.picked()`), await run(`T.master()`)]).toEqual([null, true]);
      await key("Escape");
      expect(await run(`T.master()`)).toBe(false);
      expect(await run(`T.status()`)).toBe("第 3 页，共 5 页");
      expect(await run(`T.rows()`)).toEqual(["1", "2", "3", "4", "5"]);
      await run(`T.go('sales')`);
      await run(`T.press('视图', '母版')`);
      expect(await run(`T.here()`)).toBe("母版");
      await run(`T.press('视图', '母版')`);
      expect([await run(`T.master()`), await run(`T.here()`)]).toEqual([false, "sales"]);
    }));

  test("左栏：母版在上，版式照 deck.forge 的顺序，点哪张看哪张，上下键走；刷新后还在母版视图", () =>
    withDeck(async () => {
      await run(`T.go('sales')`);
      await enter(2);
      expect(await run(`T.here()`)).toBe("封面");
      expect(await run(`T.status()`)).toBe("母版视图　版式「封面」");
      await key("ArrowUp");
      expect(await run(`T.here()`)).toBe("内页");
      await key("ArrowUp");
      expect([await run(`T.here()`), await run(`T.cur()`)]).toEqual(["母版", 0]);
      await key("ArrowDown");
      await fresh(() => chrome.call("Page.reload", {}, session));
      expect([await run(`T.master()`), await run(`T.here()`)]).toEqual([true, "内页"]);
      await key("Escape");
      expect(await run(`T.here()`)).toBe("sales");
    }));

  test("舞台：母版那张只有母版的块都能选，底色是主题的；版式那张垫着母版点不中，底色是版式的；不显示母版的版式没有母版的块；页码写 ‹#›", () =>
    withDeck(async () => {
      await enter(0);
      for (const id of ["logo", "foot", "page"]) expect(await run(`T.own('${id}')`)).toBe(true);
      expect(await run(`T.field('page')`)).toBe("‹#›");
      expect(await run(`T.bg()`)).toBe("");
      await click(await at("foot"));
      expect(await run(`T.picked()`)).toBe("foot");
      await run(`T.row(1)`);
      expect([await run(`T.under('foot')`), await run(`T.own('foot')`), await run(`T.own('band')`)]).toEqual(["母版", false, true]);
      expect(await run(`T.bg()`)).toContain("rgb(242, 244, 241)");
      await click(await at("foot"));
      expect(await run(`T.picked()`)).toBe(null);
      expect(await run(`T.tip()`)).toBe("这是母版里的，在左边点「母版」改");
      await run(`T.row(2)`);
      expect([await run(`T.under('foot')`), await run(`T.own('hero')`)]).toEqual([null, true]);
    }));

  test("版式那张上拖一块、保存：deck.forge 里这个版式两种语言都挪了，母版、别的版式、页面文件一字没动；保存前 ⌘Z 撤回；保存后从改动历史撤掉", () =>
    withDeck(async deck => {
      const before = files(deck.dir);
      await enter(1);
      const from = await at("band");
      await drag(from, [from[0]! + (await pt(30)), from[1]!]);
      expect(await run(`window.DECK.unsaved()`)).toBe(1);
      await key("z", { metaKey: true });
      expect(await run(`window.DECK.unsaved()`)).toBe(0);
      expect(await run(`T.style('band')`)).toContain("left:0px;");
      await key("z", { metaKey: true, shiftKey: true });
      await save();
      expect(find(layer(deck.dir, "内页", "zh"), "band")).toMatchObject({ bbox: [30, 60, 20, 420] });
      expect(find(layer(deck.dir, "内页", "en"), "band")).toMatchObject({ bbox: [30, 60, 20, 420] });
      const after = files(deck.dir), deckBefore = JSON.parse(before["deck.forge"]!), deckAfter = raw(deck.dir, "deck.forge");
      for (const [file, body] of Object.entries(before)) if (file !== "deck.forge") expect([file, after[file]]).toEqual([file, body]);
      expect(deckAfter.master).toEqual(deckBefore.master);
      expect(deckAfter.layouts.封面).toEqual(deckBefore.layouts.封面);
      expect((await fetch(new URL("api/changes", (await run(`location.href`)) as string)).then(r => r.json())).changes.at(-1)).toMatchObject({ page: "版式 内页", file: "deck.forge", layout: "内页", what: "挪位置" });
      expect(text(deck.dir, "review/changes.md")).toContain("### 版式 内页（deck.forge）");
      await run(`document.querySelector('#sh-top .sh-tabs button:nth-child(5)').click(); [...document.querySelectorAll('#sh-top .sh-cmd')].find(b => b.textContent === '改动历史和存档').click()`);
      await until("改动历史列出来", () => run(`!!document.querySelector('#rv .rv-mark .rv-btn')`));
      expect(await run(`document.querySelector('#rv .rv-mark .rv-hint').textContent`)).toStartWith("版式 内页");
      await run(`[...document.querySelectorAll('#rv .rv-mark .rv-btn')].find(b => b.textContent === '撤掉').click()`);
      await until("撤掉", () => Promise.resolve(text(deck.dir, "deck.forge") === before["deck.forge"]));
      await until("舞台回到原处", () => run(`T.style('band').includes('left:0px;')`));
      expect(await run(`T.master()`)).toBe(true);
    }));

  test("母版那张上改字、删一块，保存后写进 deck.forge 的母版：改字只改这种语言，删一块两种语言一起删", () =>
    withDeck(async deck => {
      const before = files(deck.dir);
      await enter(0);
      await run(`T.type('foot', '云杉咖啡 母版里改的')`);
      await click(await at("logo"));
      expect(await run(`T.picked()`)).toBe("logo");
      await key("Delete");
      expect(await run(`T.own('logo')`)).toBe(false);
      await save();
      expect(find(layer(deck.dir, null, "zh"), "foot")).toMatchObject({ tbox: "云杉咖啡 母版里改的" });
      expect(find(layer(deck.dir, null, "en"), "foot")).toMatchObject({ tbox: "Spruce Coffee  2027 store plan" });
      expect([find(layer(deck.dir, null, "zh"), "logo"), find(layer(deck.dir, null, "en"), "logo")]).toEqual([undefined, undefined]);
      expect(raw(deck.dir, "deck.forge").layouts).toEqual(LAYOUTS);
      for (const [file, body] of Object.entries(before)) if (file !== "deck.forge") expect([file, text(deck.dir, file)]).toEqual([file, body]);
      expect(text(deck.dir, "review/changes.md")).toContain("### 母版（deck.forge）");
    }));

  test("改了母版回到普通视图：每一页、缩略图、总览上那块都在新位置；放映的那份也是", () =>
    withDeck(async () => {
      await run(`T.go('summary')`);
      await enter(0);
      const from = await at("foot");
      await drag(from, [from[0]!, from[1]! - (await pt(40))]);
      await save();
      await key("Escape");
      await key("Escape");
      expect(await run(`T.master()`)).toBe(false);
      const moved = (await run(`T.style('foot')`)) as string;
      expect(moved).toContain("top:928px;");
      expect(await run(`[...document.querySelectorAll('#stage > .slide:not([data-layer]) [data-master][data-id="foot"]')].map(n => n.getAttribute('style') === ${JSON.stringify(moved)})`)).toEqual(Array(6).fill(true));
      expect(await run(`[...document.querySelectorAll('#sh-left .sh-th .slide [data-id="foot"]')].every(n => n.getAttribute('style') === ${JSON.stringify(moved)})`)).toBe(true);
      await run(`document.getElementById('ovb').click()`);
      expect(await run(`[...document.querySelectorAll('#ov .thumb [data-id="foot"]')].map(n => n.getAttribute('style') === ${JSON.stringify(moved)})`)).toEqual(Array(3).fill(true));
      await run(`document.getElementById('ovb').click()`);
    }));

  test("母版、版式改了没保存：挪页面上的东西、撤销这一下、给页面换版式，页上一直是改后的母版和版式；保存后刷新还是这样", () =>
    withDeck(async () => {
      await run(`T.go('stores')`);
      await enter(0);
      const from = await at("foot");
      await drag(from, [from[0]!, from[1]! - (await pt(40))]);
      await run(`T.row(1)`);
      await click(await at("band"));
      await key("Delete");
      await key("m");
      expect(await run(`T.master()`)).toBe(false);
      const moved = (await run(`T.style('foot')`)) as string;
      expect(moved).toContain("top:928px;");
      const seen = async () => [await run(`T.here()`), await run(`T.style('foot')`), await run(`T.under('band')`), await run(`T.under('kept')`)];
      expect(await seen()).toEqual(["stores", moved, null, "内页"]);
      await click(await at("title"));
      await key("ArrowRight");
      expect(await seen()).toEqual(["stores", moved, null, "内页"]);
      await key("z", { metaKey: true });
      expect(await seen()).toEqual(["stores", moved, null, "内页"]);
      await run(`T.go('sales')`);
      await run(`T.press('开始', '版式 ▾')`);
      await run(`T.choose('　内页')`);
      await settled();
      expect(await seen()).toEqual(["sales", moved, null, "内页"]);
      await save();
      await fresh(() => chrome.call("Page.reload", {}, session));
      expect(await seen()).toEqual(["sales", moved, null, "内页"]);
    }));

  test("先挪页面上的东西、再改母版没保存：这一页两样都是改后的", () =>
    withDeck(async () => {
      await run(`T.go('stores')`);
      await click(await at("title"));
      await key("ArrowRight");
      const title = await run(`T.style('title')`);
      await key("Escape");
      await enter(0);
      const from = await at("foot");
      await drag(from, [from[0]!, from[1]! - (await pt(40))]);
      await key("m");
      expect(await run(`T.here()`)).toBe("stores");
      expect(await run(`T.style('title')`)).toBe(title);
      expect(await run(`T.style('foot')`)).toContain("top:928px;");
      await run(`window.DECK.ed.discard()`);
    }));

  test("母版里改字没保存，回到页面上看到的是改后的字", () =>
    withDeck(async () => {
      await run(`T.go('stores')`);
      await enter(0);
      await run(`T.type('foot', '母版里改的页脚')`);
      await key("m");
      expect(await run(`(window.DECK.current().el.querySelector('[data-master][data-id="foot"]') || {}).textContent`)).toBe("母版里改的页脚");
      await run(`window.DECK.ed.discard()`);
    }));

  test("母版里改完一块马上接着改：预览回来不打断正在打的字，保存后是最后打的", () =>
    withDeck(async deck => {
      await enter(0);
      await run(`(() => {
        const unit = () => [...window.DECK.current().el.querySelectorAll('.b[data-id="foot"]')].find(n => !n.closest('[data-master]')).querySelector(':scope > .tb');
        for (const text of ['第一回', '第二回']) { const u = unit(); window.DECK.ed.start(u); getSelection().selectAllChildren(u); document.execCommand('insertText', false, text); if (text === '第一回') window.DECK.ed.commit(); else window.typing = u; }
      })()`);
      await settled();
      expect(await run(`[window.typing.isConnected, window.DECK.ed.cur() && window.DECK.ed.cur().el === window.typing]`)).toEqual([true, true]);
      await run(`document.execCommand('insertText', false, '再加几个字')`);
      await run(`window.DECK.ed.commit()`);
      await settled();
      await save();
      expect(find(layer(deck.dir, null, "zh"), "foot")).toMatchObject({ tbox: "第二回再加几个字" });
    }));

  test("原件只能选和删：拖、方向键、改大小都只给一句提示；删了保存从 deck.forge 里拿掉", () =>
    withDeck(async deck => {
      await enter(1);
      await click(await at("kept"));
      expect(await run(`T.picked()`)).toBe("kept");
      expect(await run(`document.querySelectorAll('#sh-box .sh-h-se').length`)).toBe(0);
      const from = await at("kept");
      await drag(from, [from[0]! + (await pt(30)), from[1]!]);
      expect(await run(`T.tip()`)).toBe(KEEP_WHY);
      await key("ArrowRight");
      expect(await run(`window.DECK.unsaved()`)).toBe(0);
      await run(`T.key('Delete')`);
      await save();
      expect([find(layer(deck.dir, "内页", "zh"), "kept"), find(layer(deck.dir, "内页", "en"), "kept")]).toEqual([undefined, undefined]);
    }));

  test("普通视图里点到母版、版式的东西，提示说去母版视图改", () =>
    withDeck(async () => {
      await run(`T.go('stores')`);
      await click(await at("foot"));
      expect(await run(`T.picked()`)).toBe(null);
      expect(await run(`T.tip()`)).toBe("这是母版里的，按 M 到母版视图里改");
      await click(await at("band"));
      expect(await run(`T.tip()`)).toBe("这是版式「内页」里的，按 M 到母版视图里改");
      const [x, y] = await at("band");
      await chrome.call("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 2 }, session);
      await chrome.call("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 2 }, session);
      expect(await run(`T.toast()`)).toBe("这是版式「内页」里的，按 M 到母版视图里改");
    }));

  test("给页面选版式：「开始」里的「版式」列出版式和「无」，换了马上画，⌘Z 撤回，保存只改页面文件的 layout", () =>
    withDeck(async deck => {
      const before = raw(deck.dir, SUMMARY), others = files(deck.dir);
      await run(`T.go('summary')`);
      await run(`T.press('开始', '版式 ▾')`);
      expect(await run(`T.menu()`)).toEqual(["✓ 内页", "　封面", "　无"]);
      await run(`T.choose('　封面')`);
      await settled();
      expect([await run(`T.under('hero')`), await run(`T.under('band')`), await run(`T.under('foot')`)]).toEqual(["封面", null, null]);
      expect(await run(`!!document.querySelector('#sh-left .sh-th.cur .slide [data-id="hero"]')`)).toBe(true);
      expect(await run(`window.DECK.unsaved()`)).toBe(1);
      await key("z", { metaKey: true });
      expect([await run(`T.under('band')`), await run(`window.DECK.unsaved()`)]).toEqual(["内页", 0]);
      await run(`T.press('开始', '版式 ▾')`);
      await run(`T.choose('　无')`);
      await settled();
      expect([await run(`T.under('band')`), await run(`T.under('foot')`)]).toEqual([null, "母版"]);
      await save();
      const { layout, ...rest } = before;
      expect(layout).toBe("内页");
      expect(raw(deck.dir, SUMMARY)).toEqual(rest);
      for (const [file, body] of Object.entries(others)) if (file !== SUMMARY) expect([file, text(deck.dir, file)]).toEqual([file, body]);
      await run(`T.press('开始', '版式 ▾')`);
      expect(await run(`T.menu()`)).toEqual(["　内页", "　封面", "✓ 无"]);
      await run(`T.choose('　内页')`);
      await settled();
      await save();
      expect(raw(deck.dir, SUMMARY)).toEqual({ ...rest, layout: "内页" });
      const listed = (await fetch(new URL("api/changes", (await run(`location.href`)) as string)).then(r => r.json())).changes;
      expect(listed.map((c: { what: string; label: string; page: string }) => [c.what, c.label, c.page])).toEqual([["换版式", "「内页」→「无」", "summary"], ["换版式", "「无」→「内页」", "summary"]]);
      await enter();
      expect(await run(`T.off('开始', '版式 ▾')`)).toBe(true);
    }));

  test("母版视图里放映、总览、讲稿栏、新建批注都是灰的，按键只给一句提示；讲稿栏出来以后还原", () =>
    withDeck(async () => {
      await run(`window.DECK.setNotes(true)`);
      await enter();
      expect(await run(`document.body.classList.contains('nt-open')`)).toBe(false);
      for (const [tab, label] of [["视图", "总览"], ["视图", "放映"], ["放映", "从头放"], ["放映", "从这一页放"], ["视图", "讲稿栏"], ["审阅", "新建批注"]]) expect([label, await run(`T.off('${tab}', '${label}')`)]).toEqual([label, true]);
      expect(await run(`[...document.querySelectorAll('#sh-top .sh-go, #sh-status .sh-seg button')].map(b => b.textContent + (b.disabled ? '灰' : ''))`)).toEqual(["▶ 放映灰", "编辑", "总览灰", "放映灰"]);
      for (const k of ["o", "n", "c"]) {
        await key(k);
        expect([k, await run(`T.toast()`)]).toEqual([k, MV_NO]);
      }
      await key("M", { metaKey: true, shiftKey: true });
      expect(await run(`T.toast()`)).toBe(MV_NO);
      expect(await run(`document.getElementById('ov').classList.contains('open') || document.body.classList.contains('rv-pick')`)).toBe(false);
      await key("Enter", { metaKey: true });
      expect(await run(`document.body.classList.contains('sh')`)).toBe(true);
      await key("m");
      expect(await run(`document.body.classList.contains('nt-open')`)).toBe(true);
    }));

  test("讲者窗口开着时进母版视图：讲者窗口停在进来前那一页，那边翻页这边也不跟；退出后两边又对上", () =>
    withDeck(async () => {
      await run(`T.go('stores')`);
      await run(`(() => {
        const f = document.createElement('iframe');
        document.body.appendChild(f);
        window.pv = f.contentWindow;
        window.told = [];
        window.pv.addEventListener('message', e => window.told.push(e.data.index));
        dispatchEvent(new MessageEvent('message', { source: window.pv, data: { kind: 'deck-pv', deck: window.DECK.id, type: 'hello' } }));
      })()`);
      const told = () => until("讲者窗口收到", () => run(`window.told.length && window.told`)) as Promise<number[]>;
      expect(await told()).toEqual([2]);
      await enter();
      for (const row of [0, 2, 1]) await run(`T.row(${row})`);
      await run(`dispatchEvent(new MessageEvent('message', { source: window.pv, data: { kind: 'deck-pv', deck: window.DECK.id, type: 'go', index: 0, lang: 'zh' } }))`);
      expect([await run(`T.here()`), await run(`T.master()`)]).toEqual(["内页", true]);
      await Bun.sleep(300);
      expect(await told()).toEqual([2]);
      await key("m");
      expect(await run(`T.here()`)).toBe("stores");
      await until("退出后讲者窗口跟回来", () => run(`window.told.at(-1) === 2 && window.told.length === 2`));
      await run(`T.go('sales')`);
      await until("普通视图里照旧跟着翻", () => run(`window.told.at(-1) === 3`));
    }));

  test("母版视图里改字撞车：只给「用我的」「用文件里的」，不给写成意见；字一直在，用我的写进文件；普通视图里照旧能写成意见", () =>
    withDeck(async deck => {
      const clash = async (file: string, edit: (r: Record<string, any>) => void) => {
        const r = raw(deck.dir, file);
        edit(r);
        writeFileSync(join(deck.dir, file), JSON.stringify(r, null, 1));
        await run(`window.DECK.ed.save()`);
        const box = await until("冲突框", () => run(`(() => { const b = document.getElementById('ed-box'); return b.classList.contains('open') && b.textContent; })()`));
        return [box, await run(`[...document.querySelectorAll('#ed-box button')].map(b => b.textContent)`)];
      };
      await enter(0);
      await run(`T.type('foot', '母版里我改的')`);
      const [box, buttons] = await clash("deck.forge", r => (find(r.master.zh, "foot")!.tbox = "AI 改的页脚"));
      expect(box).toContain("文件里现在是：AI 改的页脚");
      expect(buttons).toEqual(["用我的", "用文件里的"]);
      expect(await run(`window.DECK.current().el.querySelector('.b[data-id="foot"]').textContent`)).toBe("母版里我改的");
      await run(`[...document.querySelectorAll('#ed-box button')].find(b => b.textContent === '用我的').click()`);
      await until("用我的写进文件", () => Promise.resolve(find(layer(deck.dir, null, "zh"), "foot")!.tbox === "母版里我改的"));
      await key("m");
      await run(`T.go('stores')`);
      await run(`T.type('sub', '页面上我改的')`);
      const [, onPage] = await clash(STORES, r => (find(r.zh.blocks, "sub")!.tbox = "AI 改的副标题"));
      expect(onPage).toEqual(["用我的", "用文件里的", "写成一条意见给 AI"]);
      await run(`[...document.querySelectorAll('#ed-box button')].find(b => b.textContent === '用文件里的').click()`);
      await until("用文件里的", () => run(`window.DECK.unsaved() === 0`));
    }));

  test("母版视图里右栏批注进不去：标题不写第几页，对整份稿子说一句和新建批注是灰的，点页面批注不打开；退出后都回来", () =>
    withDeck(async () => {
      await run(`T.go('stores')`);
      await run(`window.DECK.addMark('element', 'fix', '标题', window.DECK.current().el.querySelector('.b[data-id="title"]'), '标题再短一点')`);
      await run(`window.DECK.rvEsc()`);
      const panel = () => run(`(() => { const p = document.getElementById('rv'); return [p.querySelector('.rv-head b').textContent, p.querySelector('.rv-whole').disabled, p.querySelector('.rv-new').disabled]; })()`);
      const card = () => run(`(() => { const c = document.getElementById('rv-card'); return c.classList.contains('open') ? c.textContent : null; })()`) as Promise<string | null>;
      expect(await panel()).toEqual(["第 3 页", false, false]);
      await enter();
      expect(await panel()).toEqual(["母版视图", true, true]);
      await run(`[...document.querySelectorAll('#rv .rv-seg button')].find(b => b.textContent.startsWith('全部')).click()`);
      await click((await run(`(() => { const r = document.querySelector('#rv .rv-th').getBoundingClientRect(); return [r.left + 20, r.top + r.height / 2]; })()`)) as number[]);
      expect([await card(), await run(`T.toast()`), await run(`T.here()`)]).toEqual([null, MV_NO, "内页"]);
      await chrome.call("Input.dispatchKeyEvent", { type: "keyDown", key: "m", text: "m" }, session);
      await chrome.call("Input.dispatchKeyEvent", { type: "keyUp", key: "m" }, session);
      expect(await panel()).toEqual(["第 3 页", false, false]);
      await run(`document.querySelector('#rv .rv-th').click()`);
      const opened = await card();
      expect(opened).toContain("标题再短一点");
      expect(opened).not.toContain("原来挂的地方");
    }));

  const nameAt = (k: number) => run(`(() => { const r = document.querySelectorAll('#sh-left .sh-th')[${k}].querySelector('.sh-lname').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`) as Promise<number[]>;
  const naming = () => run(`(() => { const i = document.querySelector('#sh-left .sh-lname > input'); return i && document.activeElement === i ? i.value : null; })()`);
  const typeName = async (name: string, end: "Enter" | "Escape") => {
    await chrome.call("Input.insertText", { text: name }, session);
    await chrome.call("Input.dispatchKeyEvent", { type: "keyDown", key: end, code: end, windowsVirtualKeyCode: end === "Enter" ? 13 : 27 }, session);
    await chrome.call("Input.dispatchKeyEvent", { type: "keyUp", key: end, code: end, windowsVirtualKeyCode: end === "Enter" ? 13 : 27 }, session);
    await settled();
  };
  const dblclick = async ([x, y]: number[]) => {
    for (const clickCount of [1, 2]) {
      await chrome.call("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount }, session);
      await chrome.call("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount }, session);
    }
  };
  const saved = () => run(`document.querySelector('#sh-top .sh-save').textContent`);
  const renamedText = (body: string, from: string, to: string) => body.replace(`"${from}": {`, `"${to}": {`);

  test("给版式改名：双击左栏的名字改，回车确认；没保存时左栏、「版式 ▾」、状态栏、页面上的提示都是新名字；⌘Z 撤回、⇧⌘Z 重做；⌘S 写进 deck.forge 和用它的页面；刷新还在；从改动历史撤掉逐字节回去", () =>
    withDeck(async deck => {
      const before = files(deck.dir);
      await run(`T.go('stores')`);
      await enter();
      await dblclick(await nameAt(1));
      expect(await naming()).toBe("内页");
      await typeName("正文页", "Enter");
      expect(await naming()).toBe(null);
      expect(await run(`T.rows()`)).toEqual(["母版", "正文页", "封面"]);
      expect(await run(`T.status()`)).toBe("母版视图　版式「正文页」");
      expect([await saved(), await run(`document.querySelectorAll('#sh-left .sh-th')[1].classList.contains('dirty')`)]).toEqual(["有 1 处没保存", true]);
      expect(files(deck.dir)).toEqual(before);
      await key("m");
      await run(`T.press('开始', '版式 ▾')`);
      expect(await run(`T.menu()`)).toEqual(["✓ 正文页", "　封面", "　无"]);
      await key("Escape");
      await click(await at("band"));
      expect(await run(`T.tip()`)).toBe("这是版式「正文页」里的，按 M 到母版视图里改");
      await key("z", { metaKey: true });
      expect([await run(`T.master()`), await run(`T.rows()`), await run(`T.status()`), await run(`window.DECK.unsaved()`)]).toEqual([true, ["母版", "内页", "封面"], "母版视图　版式「内页」", 0]);
      await key("z", { metaKey: true, shiftKey: true });
      expect([await run(`T.rows()`), await run(`T.status()`)]).toEqual([["母版", "正文页", "封面"], "母版视图　版式「正文页」"]);
      await key("s", { metaKey: true });
      await until("保存完", () => run(`!window.DECK.busy() && window.DECK.unsaved() === 0`));
      const after = { ...before, "deck.forge": renamedText(before["deck.forge"]!, "内页", "正文页"), [SUMMARY]: before[SUMMARY]!.replace('"layout": "内页"', '"layout": "正文页"'), [STORES]: before[STORES]!.replace('"layout": "内页"', '"layout": "正文页"') };
      expect(files(deck.dir)).toEqual(after);
      expect(await saved()).toBe("已保存");
      await fresh(() => chrome.call("Page.reload", {}, session));
      expect([await run(`T.master()`), await run(`T.here()`), await run(`T.rows()`)]).toEqual([true, "正文页", ["母版", "正文页", "封面"]]);
      await run(`T.press('审阅', '改动历史和存档')`);
      await until("改动历史列出来", () => run(`!!document.querySelector('#rv .rv-mark .rv-btn')`));
      expect(await run(`document.querySelector('#rv .rv-mark .rv-quote').textContent`)).toBe("版式改名　「内页」→「正文页」");
      await run(`document.querySelector('#rv .rv-mark .rv-btn').click()`);
      await until("撤掉", () => Promise.resolve(JSON.stringify(files(deck.dir)) === JSON.stringify(before)));
      await until("左栏回到原名", () => run(`T.rows().join() === '母版,内页,封面'`));
      await key("m");
      await run(`T.go('summary')`);
      await run(`T.press('开始', '版式 ▾')`);
      await run(`T.choose('　封面')`);
      await settled();
      await save();
      expect(raw(deck.dir, SUMMARY).layout).toBe("封面");
    }));

  test("「开始」里的「重命名」和右键也能改；Esc 不改，点别处算改；母版那张不能改；重名、空名字不改，说清楚；名字里的 <、&、引号照字显示", () =>
    withDeck(async deck => {
      await enter(0);
      expect(await run(`T.off('开始', '重命名')`)).toBe(true);
      await dblclick(await nameAt(0));
      expect(await naming()).toBe(null);
      await run(`T.row(2)`);
      expect(await run(`T.off('开始', '重命名')`)).toBe(false);
      await run(`T.press('开始', '重命名')`);
      expect(await naming()).toBe("封面");
      await typeName("随便", "Escape");
      expect([await run(`T.rows()`), await run(`window.DECK.unsaved()`)]).toEqual([["母版", "内页", "封面"], 0]);
      await run(`T.press('开始', '重命名')`);
      await typeName("内页", "Enter");
      expect([await run(`T.toast()`), await run(`T.rows()`), await run(`window.DECK.unsaved()`)]).toEqual(["已经有叫「内页」的版式了，换一个名字", ["母版", "内页", "封面"], 0]);
      await run(`T.press('开始', '重命名')`);
      await typeName("   ", "Enter");
      expect([await run(`T.toast()`), await run(`T.rows()`)]).toEqual(["版式的新名字是空的，写一个名字", ["母版", "内页", "封面"]]);
      const [x, y] = await nameAt(1);
      await chrome.call("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "right", buttons: 2, clickCount: 1 }, session);
      await chrome.call("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "right", buttons: 0, clickCount: 1 }, session);
      expect([await run(`T.menu()`), await run(`T.here()`)]).toEqual([["新建版式", "复制版式", "重命名版式", "删除版式"], "内页"]);
      await run(`T.choose('重命名版式')`);
      const odd = `<i>"甲&乙"</i>`;
      await chrome.call("Input.insertText", { text: odd }, session);
      await click(await at("band"));
      await settled();
      expect(await naming()).toBe(null);
      expect(await run(`T.rows()`)).toEqual(["母版", odd, "封面"]);
      expect(await run(`document.querySelectorAll('#sh-left .sh-lname')[1].children.length`)).toBe(0);
      expect(await run(`T.status()`)).toBe(`母版视图　版式「${odd}」`);
      await save();
      expect(Object.keys(raw(deck.dir, "deck.forge").layouts)).toEqual([odd, "封面"]);
      expect(raw(deck.dir, SUMMARY).layout).toBe(odd);
    }));

  test("改名没保存时别的程序改了 deck.forge 别处和用它的页面：保存时改名照样写，外面改的都留着，不弹冲突", () =>
    withDeck(async deck => {
      await enter(1);
      await run(`T.press('开始', '重命名')`);
      await typeName("正文页", "Enter");
      const outside = raw(deck.dir, "deck.forge");
      outside.layouts.封面.zh[0].fill = "#accent2";
      writeFileSync(join(deck.dir, "deck.forge"), JSON.stringify(outside, null, 2));
      const page = raw(deck.dir, STORES);
      find(page.zh.blocks, "sub")!.tbox = "AI 改的副标题";
      writeFileSync(join(deck.dir, STORES), JSON.stringify(page, null, 2));
      await save();
      expect(await run(`document.getElementById('ed-box').classList.contains('open')`)).toBe(false);
      const now = raw(deck.dir, "deck.forge");
      expect([Object.keys(now.layouts), now.layouts.封面.zh[0].fill]).toEqual([["正文页", "封面"], "#accent2"]);
      expect([raw(deck.dir, STORES).layout, find(raw(deck.dir, STORES).zh.blocks, "sub")!.tbox]).toEqual(["正文页", "AI 改的副标题"]);
    }));

  const rightClick = async (k: number) => {
    const [x, y] = await nameAt(k);
    await chrome.call("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "right", buttons: 2, clickCount: 1 }, session);
    await chrome.call("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "right", buttons: 0, clickCount: 1 }, session);
  };
  const pick = async (label: string) => {
    await run(`T.choose(${JSON.stringify(label)})`);
    await settled();
  };
  const press = async (label: string) => {
    await run(`T.press('开始', ${JSON.stringify(label)})`);
    await settled();
  };
  const look = async () => [await run(`T.rows()`), await run(`T.here()`), await run(`T.cur()`)];
  const hover = async (k: number) => {
    await chrome.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 700, y: 400 }, session);
    const [x, y] = await nameAt(k);
    await chrome.call("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, session);
    return run(`document.elementFromPoint(${x}, ${y}).closest('.sh-th').title`);
  };
  const assign = async (page: string, label: string) => {
    await run(`T.go(${JSON.stringify(page)})`);
    await run(`T.press('开始', '版式 ▾')`);
    await pick(label);
  };

  test("新建版式：右键在选中的后面加一个，左栏选中它、直接能改名，回车定名；还没保存「版式 ▾」里就能选到；⌘Z 一步步退回去，⇧⌘Z 再走一遍；⌘S 才写文件，刷新还在", () =>
    withDeck(async deck => {
      const before = files(deck.dir);
      await enter(0);
      await rightClick(1);
      await pick("新建版式");
      expect(await naming()).toBe("版式 1");
      expect([await run(`T.cur()`), await run(`T.here()`)]).toEqual([2, "版式 1"]);
      await typeName("过渡页", "Enter");
      expect(await look()).toEqual([["母版", "内页", "过渡页", "封面"], "过渡页", 2]);
      expect([await run(`T.under('logo')`), await run(`document.querySelectorAll('.slide.on .b:not([data-master])').length`)]).toEqual(["母版", 0]);
      expect([await saved(), files(deck.dir)]).toEqual(["有 2 处没保存", before]);
      await key("m");
      await assign("stores", "　过渡页");
      expect(await run(`T.under('band')`)).toBe(null);
      for (const [rows, unsaved] of [[["母版", "内页", "过渡页", "封面"], 2], [["母版", "内页", "版式 1", "封面"], 1], [["母版", "内页", "封面"], 0]] as const) {
        await key("z", { metaKey: true });
        if (!(await run(`T.master()`))) await enter();
        expect([await run(`T.rows()`), await run(`window.DECK.unsaved()`)]).toEqual([rows, unsaved]);
      }
      expect(await run(`T.here()`)).toBe("内页");
      for (const _ of [1, 2]) await key("z", { metaKey: true, shiftKey: true });
      expect(await look()).toEqual([["母版", "内页", "过渡页", "封面"], "过渡页", 2]);
      await key("z", { metaKey: true, shiftKey: true });
      expect([await run(`T.master()`), await run(`T.here()`)]).toEqual([false, "stores"]);
      await save();
      expect(Object.keys(raw(deck.dir, "deck.forge").layouts)).toEqual(["内页", "过渡页", "封面"]);
      expect([raw(deck.dir, "deck.forge").layouts.过渡页, raw(deck.dir, STORES).layout]).toEqual([{ zh: [], en: [] }, "过渡页"]);
      await enter(2);
      await fresh(() => chrome.call("Page.reload", {}, session));
      expect(await look()).toEqual([["母版", "内页", "过渡页", "封面"], "过渡页", 2]);
    }));

  test("在母版上新建排在最后；Esc 也留下；名字取没用过的「版式 N」；母版的右键只有「新建版式」；在普通视图里这几个按钮是灰的；英文那一份也有", () =>
    withDeck(async deck => {
      expect(await run(`['新建', '复制', '删除'].map(l => T.off('开始', l))`)).toEqual([true, true, true]);
      await enter(0);
      expect(await run(`['新建', '复制', '删除'].map(l => T.off('开始', l))`)).toEqual([false, true, true]);
      await rightClick(0);
      expect(await run(`T.menu()`)).toEqual(["新建版式"]);
      await pick("新建版式");
      await typeName("不要这个名字", "Escape");
      expect(await look()).toEqual([["母版", "内页", "封面", "版式 1"], "版式 1", 3]);
      await run(`T.row(0)`);
      await press("新建");
      await press("新建");
      expect(await naming()).toBe("版式 3");
      expect(await look()).toEqual([["母版", "内页", "封面", "版式 1", "版式 2", ""], "版式 3", 5]);
      await key("l");
      await save();
      expect(Object.keys(raw(deck.dir, "deck.forge").layouts)).toEqual(["内页", "封面", "版式 1", "版式 2", "版式 3"]);
      await run(`window.DECK.show(4, 'en')`);
      expect([await run(`T.here()`), await run(`document.querySelectorAll('#stage .slide[data-layer][lang="en"]').length`)]).toEqual(["版式 2", 6]);
    }));

  test("复制版式：副本排在原来的后面、选中它，画面和原来一样，名字是「原名 副本」，重了加序号；在副本里改的不影响原来的；刚在原版式里打的字也带过去", () =>
    withDeck(async deck => {
      await enter(2);
      await run(`T.type('word', '新打的字')`);
      await rightClick(2);
      await pick("复制版式");
      expect(await look()).toEqual([["母版", "内页", "封面", "封面 副本"], "封面 副本", 3]);
      expect(await run(`document.querySelector('.slide.on').textContent`)).toContain("新打的字");
      const ids = await run(`[...document.querySelectorAll('.slide.on .b[data-id]')].map(n => n.dataset.id)`) as string[];
      expect(ids).toHaveLength(2);
      expect(ids.filter(id => ["hero", "word"].includes(id))).toEqual([]);
      await run(`T.row(2)`);
      await press("复制");
      expect(await look()).toEqual([["母版", "内页", "封面", "封面 副本 2", "封面 副本"], "封面 副本 2", 3]);
      await run(`T.row(4)`);
      await drag(await at(ids[0]!), await at(ids[0]!, 0.5, 0.9));
      await save();
      const layouts = raw(deck.dir, "deck.forge").layouts;
      expect(Object.keys(layouts)).toEqual(["内页", "封面", "封面 副本 2", "封面 副本"]);
      const hero = (name: string) => layouts[name].zh[0].bbox;
      expect(hero("封面")).toEqual([0, 0, 960, 120]);
      expect(hero("封面 副本 2")).toEqual([0, 0, 960, 120]);
      expect(hero("封面 副本")).not.toEqual([0, 0, 960, 120]);
      expect(["封面", "封面 副本", "封面 副本 2"].map(name => layouts[name].zh[1].tbox)).toEqual(["新打的字", "新打的字", "新打的字"]);
      expect(layouts["封面 副本"].master).toBe(false);
    }, dir => {
      layered(dir);
      const prep = raw(dir, "deck.forge");
      prep.layouts.封面.zh.push({ id: "word", tbox: "封面字", bbox: [40, 200, 300, 30] });
      prep.layouts.封面.en.push({ id: "word", tbox: "Cover", bbox: [40, 200, 300, 30] });
      writeFileSync(join(dir, "deck.forge"), JSON.stringify(prep, null, 2));
    }));

  test("删除版式：有页面用的删不掉，说第几页在用，没保存的换版式也算；没人用的直接删，左栏选中相邻的，删光了回到母版；马上选不到它；撤销回到原来的位置，文件一字不差", () =>
    withDeck(async deck => {
      await enter(1);
      expect([await hover(0), await hover(1), await hover(2)]).toEqual(["", "第 2、3 页在用", "第 5 页在用"]);
      await rightClick(1);
      await pick("删除版式");
      expect([await run(`T.toast()`), await run(`window.DECK.unsaved()`)]).toEqual(["第 2、3 页在用「内页」，删不了。先给它们换版式", 0]);
      await key("m");
      await assign("summary", "　封面");
      await assign("stores", "　无");
      await enter(1);
      expect([await hover(1), await hover(2)]).toEqual(["没有页面在用", "第 2、5 页在用"]);
      const saving = files(deck.dir);
      await press("删除");
      expect(await look()).toEqual([["母版", "封面"], "封面", 1]);
      await press("删除");
      expect(await run(`T.toast()`)).toBe("第 2、5 页在用「封面」，删不了。先给它们换版式");
      await key("m");
      await run(`T.go('sales')`);
      await run(`T.press('开始', '版式 ▾')`);
      expect(await run(`T.menu()`)).toEqual(["　封面", "✓ 无"]);
      await key("Escape");
      await key("z", { metaKey: true });
      expect(await look()).toEqual([["母版", "内页", "封面"], "内页", 1]);
      await key("z", { metaKey: true, shiftKey: true });
      expect(await look()).toEqual([["母版", "封面"], "封面", 1]);
      await key("m");
      await assign("summary", "　无");
      await assign("next", "　无");
      await enter(1);
      await press("删除");
      expect(await look()).toEqual([["母版"], "母版", 0]);
      expect(files(deck.dir)).toEqual(saving);
      await save();
      expect(raw(deck.dir, "deck.forge").layouts).toEqual({});
      expect([SUMMARY, STORES, NEXT].map(f => raw(deck.dir, f).layout)).toEqual([undefined, undefined, undefined]);
      const gone = text(deck.dir, "deck.forge");
      await run(`T.press('审阅', '改动历史和存档')`);
      await until("改动历史列出来", () => run(`!!document.querySelector('#rv .rv-mark .rv-btn')`));
      expect(await run(`document.querySelector('#rv .rv-mark .rv-quote').textContent`)).toBe("删除版式　「封面」");
      await run(`document.querySelector('#rv .rv-mark .rv-btn').click()`);
      await until("左栏里又有封面", () => run(`T.rows().join() === '母版,封面'`));
      expect(await run(`T.here()`)).toBe("封面");
      expect(text(deck.dir, "deck.forge")).not.toBe(gone);
    }));

  test("起名到一半点别的：点「新建」先定下打的名字；点「↶ 撤销」先退名字；左栏一直对得上", () =>
    withDeck(async () => {
      await enter(2);
      await press("新建");
      await chrome.call("Input.insertText", { text: "甲" }, session);
      await press("新建");
      expect(await naming()).toBe("版式 1");
      expect(await look()).toEqual([["母版", "内页", "封面", "甲", ""], "版式 1", 4]);
      await chrome.call("Input.insertText", { text: "乙" }, session);
      await press("↶ 撤销");
      expect(await look()).toEqual([["母版", "内页", "封面", "甲", "版式 1"], "版式 1", 4]);
      await press("↶ 撤销");
      expect(await look()).toEqual([["母版", "内页", "封面", "甲"], "甲", 3]);
      await run(`window.DECK.ed.discard()`);
      await settled();
      expect([await run(`T.rows()`), await run(`window.DECK.unsaved()`)]).toEqual([["母版", "内页", "封面"], 0]);
    }));

  test("没保存时别的程序也建了同名的版式：不碰它那个，我建的照样存进去；我接着做的改名、换版式还落在我建的那个上", () =>
    withDeck(async deck => {
      await enter(1);
      await press("新建");
      await typeName("我的", "Enter");
      await key("m");
      await assign("sales", "　我的");
      const outside = raw(deck.dir, "deck.forge");
      outside.layouts["版式 1"] = { zh: [{ id: "theirs", rect: "", bbox: [0, 0, 10, 10] }], en: [] };
      writeFileSync(join(deck.dir, "deck.forge"), JSON.stringify(outside, null, 2));
      await save();
      const layouts = raw(deck.dir, "deck.forge").layouts;
      expect(Object.keys(layouts).sort()).toEqual(["内页", "封面", "我的", "版式 1"].sort());
      expect([layouts["版式 1"].zh[0].id, layouts.我的.zh, raw(deck.dir, "pages/04-sales.forge").layout]).toEqual(["theirs", [], "我的"]);
      await enter();
      expect((await run(`T.rows()`) as string[]).sort()).toEqual(["母版", "内页", "封面", "我的", "版式 1"].sort());
      await press("新建");
      expect(await naming()).toBe("版式 2");
      await run(`window.DECK.ed.discard()`);
      await settled();
    }));

  test("四十几个版式：左栏能滚，选中的那个滚到看得见；「版式 ▾」列得下全部，打开就看得见打勾的那个；空版式上只有母版", () =>
    withDeck(async () => {
      const inside = (what: string, box: string) => run(`(() => { const a = (${what}).getBoundingClientRect(), b = document.querySelector('${box}').getBoundingClientRect(); return a.top >= b.top - 1 && a.bottom <= b.bottom + 1; })()`);
      await enter(0);
      expect(await run(`T.rows().length`)).toBe(43);
      expect(await run(`(() => { const l = document.getElementById('sh-left'); return l.scrollHeight > l.clientHeight; })()`)).toBe(true);
      const last = `document.querySelectorAll('#sh-left .sh-th')[42]`;
      expect(await inside(last, "#sh-left")).toBe(false);
      await run(`window.DECK.show(42)`);
      expect([await run(`T.here()`), await inside(last, "#sh-left")]).toEqual(["空版式 40", true]);
      expect([await run(`T.under('logo')`), await run(`document.querySelectorAll('.slide.on .b:not([data-master])').length`)]).toEqual(["母版", 0]);
      await run(`window.DECK.show(41)`);
      await press("删除");
      expect([await run(`T.rows().length`), await run(`T.here()`), await inside(`document.querySelector('#sh-left .cur')`, "#sh-left")]).toEqual([42, "空版式 40", true]);
      await key("z", { metaKey: true });
      expect([await run(`T.here()`), await inside(`document.querySelector('#sh-left .cur')`, "#sh-left")]).toEqual(["空版式 39", true]);
      await key("m");
      await run(`T.go('cover')`);
      await run(`T.press('开始', '版式 ▾')`);
      expect(await run(`T.menu().length`)).toBe(43);
      expect(await run(`document.getElementById('sh-menu').getBoundingClientRect().bottom <= innerHeight`)).toBe(true);
      expect(await inside(`[...document.querySelectorAll('#sh-menu button')].find(b => b.textContent === '✓ 空版式 40')`, "#sh-menu")).toBe(true);
    }, dir => {
      layered(dir);
      const deck = raw(dir, "deck.forge");
      for (let n = 1; n <= 40; n++) deck.layouts[`空版式 ${n}`] = { zh: [], en: [] };
      writeFileSync(join(dir, "deck.forge"), JSON.stringify(deck, null, 2));
      writeFileSync(join(dir, "pages/01-cover.forge"), JSON.stringify({ ...raw(dir, "pages/01-cover.forge"), layout: "空版式 40" }));
    }));

  test("版式名带换行（模板里常见）：点进改名再回车，没改就不算改动；复制、给页面选都认得它", () =>
    withDeck(async deck => {
      await enter(3);
      await press("重命名");
      await chrome.call("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }, session);
      await settled();
      expect([await naming(), await run(`window.DECK.unsaved()`)]).toEqual([null, 0]);
      await press("复制");
      expect(await run(`T.here()`)).toBe("竖排\n文本 副本");
      await key("m");
      await assign("sales", "　竖排\n文本");
      await save();
      expect(raw(deck.dir, "pages/04-sales.forge").layout).toBe("竖排\n文本");
      expect(Object.keys(raw(deck.dir, "deck.forge").layouts)).toEqual(["内页", "封面", "竖排\n文本", "竖排\n文本 副本"]);
    }, dir => {
      layered(dir);
      const deck = raw(dir, "deck.forge");
      deck.layouts["竖排\n文本"] = { zh: [], en: [] };
      writeFileSync(join(dir, "deck.forge"), JSON.stringify(deck, null, 2));
    }));

  test("没有版式的稿子也能进，只有一张母版；连母版都没写的，看到一张空母版", () =>
    withDeck(async () => {
      await enter();
      expect(await run(`T.rows()`)).toEqual(["母版"]);
      expect(await run(`T.status()`)).toBe("母版视图　母版");
      expect(await run(`window.DECK.current().el.querySelectorAll('.b').length`)).toBe(3);
    }, () => {}).then(() =>
      withDeck(async () => {
        await enter();
        expect(await run(`T.rows()`)).toEqual(["母版"]);
        expect(await run(`window.DECK.current().el.querySelectorAll('.b').length`)).toBe(0);
        await key("m");
        expect(await run(`T.master()`)).toBe(false);
      }, dir => {
        const deck = raw(dir, "deck.forge");
        delete deck.master;
        writeFileSync(join(dir, "deck.forge"), JSON.stringify(deck));
      })));
});
