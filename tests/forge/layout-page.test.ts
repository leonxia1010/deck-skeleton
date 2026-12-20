import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, hasChrome, REPO, tempDir, until } from "../harness.ts";

const TEMPLATE = join(REPO, "skill-forge", "template");
const SUMMARY = "pages/02-summary.forge";
const STORES = "pages/03-stores.forge";
const NEXT = "pages/05-next.forge";
const SHAPES = "pages/06-shapes.forge";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const HELPERS = `(() => {
  const D = window.DECK;
  const node = id => [...D.current().el.querySelectorAll('.b[data-id="' + id + '"]')].find(n => !n.closest('[data-master]'));
  window.T = {
    go(page, lang) { const list = D.list(lang || D.current().lang); D.show(list.findIndex(s => s.dataset.page === page), lang || D.current().lang); },
    at(id, fx, fy) { const n = node(id), r = (n.querySelector(':scope > svg') && n.dataset.kind === 'line' ? n.querySelector('svg') : n).getBoundingClientRect(); return [r.left + r.width * (fx ?? 0.5), r.top + r.height * (fy ?? 0.5)]; },
    handle(d) { const h = document.querySelector('#sh-box .sh-h-' + d); const r = h.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; },
    ends() { return [...document.querySelectorAll('#sh-box > i')].map(h => { const r = h.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }); },
    k() { const s = D.current().el; return s.getBoundingClientRect().width / s.offsetWidth * 2; },
    key(key, shift) { document.body.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey: !!shift, metaKey: false, bubbles: true, cancelable: true })); },
    picked() { return D.shell.sel() ? D.shell.sel().dataset.id : null; },
    box() { const b = document.getElementById('sh-box'); return b.style.display === 'block'; },
    marks() { return document.querySelectorAll('#sh-marks i').length; },
    left(id) { return node(id).getBoundingClientRect().left; },
    toast() { return document.getElementById('toast').textContent; },
    idle() { return !D.ed.waiting() && !document.body.classList.contains('sh-dragging'); },
  };
})()`;

let chrome: Chrome;
let session: string;
const run = (js: string) => evaluate(chrome, session, js);

type Deck = { dir: string; stop: () => void };

const SHAPES_PAGE = (lang: string) => ({
  blocks: [
    { id: "title", tbox: lang === "zh" ? "线和组" : "Lines and groups", bbox: [56, 52, 800, 36], st: "@title" },
    { id: "arrow", line: "120,200->320,300", stroke: "#tx1", line_width: 2, line_ends: ["none", "triangle"] },
    { id: "pair", group: [{ id: "pair-a", rect: "", bbox: [420, 180, 120, 60], fill: "#accent3" }, { id: "pair-b", rect: "", bbox: [560, 180, 120, 60], fill: "#accent4" }] },
    { id: "tilt", rect: "", bbox: [720, 300, 160, 60], rot: 90, fill: "#accent2" },
    { id: "free", rect: "", bbox: [100, 400, 80, 40], fill: "#accent5" },
    { id: "pic", image: "assets/logo.svg", bbox: [420, 300, 80, 80] },
    { id: "spun", local_coord: true, bbox: [600, 420, 120, 60], rot: 30, group: [{ id: "spun-a", rect: "", bbox: [0, 0, 60, 60], fill: "#accent1" }] },
  ],
  notes: [],
});

async function open(page: (lang: string) => object = SHAPES_PAGE): Promise<Deck> {
  const dir = tempDir("forge-layout-");
  cpSync(TEMPLATE, dir, { recursive: true });
  writeFileSync(join(dir, SHAPES), JSON.stringify({ zh: page("zh"), en: page("en") }, null, 2));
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

async function withPage(body: (deck: Deck) => Promise<void>, page?: (lang: string) => object): Promise<void> {
  const deck = await open(page);
  try {
    await body(deck);
  } finally {
    deck.stop();
  }
}

const raw = (dir: string, file: string) => JSON.parse(readFileSync(join(dir, file), "utf8"));
const block = (dir: string, file: string, lang: string, id: string) => {
  const find = (list: any[]): any => list.map(b => (b.id === id ? b : Array.isArray(b.group) ? find(b.group) : null)).find(Boolean) ?? null;
  return find(raw(dir, file)[lang].blocks);
};
const mouse = (type: string, [x, y]: number[], modifiers = 0) =>
  chrome.call("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, modifiers }, session);
async function drag(from: number[], to: number[], modifiers = 0): Promise<void> {
  await mouse("mousePressed", from, modifiers);
  for (let k = 1; k <= 6; k++) await mouse("mouseMoved", [from[0]! + ((to[0]! - from[0]!) * k) / 6, from[1]! + ((to[1]! - from[1]!) * k) / 6], modifiers);
  await mouse("mouseReleased", to, modifiers);
  await settled();
}
async function click(at: number[], modifiers = 0): Promise<void> {
  await mouse("mousePressed", at, modifiers);
  await mouse("mouseReleased", at, modifiers);
}
const settled = () => until("预览画完", () => run(`T.idle()`));
const save = async () => {
  await run(`window.DECK.ed.save()`);
  await until("保存完", () => run(`!window.DECK.busy() && window.DECK.unsaved() === 0`));
};
const at = (id: string, fx?: number, fy?: number) => run(`T.at(${JSON.stringify(id)}, ${fx ?? 0.5}, ${fy ?? 0.5})`) as Promise<number[]>;
const pt = async (n: number) => n * (await run(`T.k()`));
const pick = async (id: string) => {
  for (let k = 0; k < 3 && (await run(`T.picked()`)) !== id; k++) await click(await at(id));
  expect(await run(`T.picked()`)).toBe(id);
};
const nudge = async (key: string, times = 1) => {
  for (let k = 0; k < times; k++) {
    await run(`T.key(${JSON.stringify(key)}, true)`);
    await settled();
  }
};
const boxes = (ids: string[]) => run(`JSON.stringify(${JSON.stringify(ids)}.map(id => [...document.querySelectorAll('#stage > .slide[data-page="shapes"] .b[data-id="' + id + '"]')].map(n => n.getAttribute('style') + (n.querySelector('svg path') || n).getAttribute('fill'))))`) as Promise<string>;
const fillWith = async (name: string) => {
  await run(`(() => { document.querySelectorAll('#sh-top .sh-tabs button')[0].click(); [...document.querySelectorAll('#sh-top .sh-cmd')].find(x => x.textContent === '填充 ▾').click(); [...document.querySelectorAll('#sh-menu button')].find(x => x.textContent === ${JSON.stringify(name)}).click(); })()`);
  await settled();
};
const apart = (change: (b: Record<string, any>) => void) => (lang: string) => {
  const page = SHAPES_PAGE(lang);
  if (lang === "en") change(page.blocks.find(b => b.id === "free")!);
  return page;
};

describe.skipIf(!hasChrome())("forge 版页面上挪、删、加（真浏览器）", () => {
  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-layout-chrome-"));
    session = await openPage(chrome);
  });
  afterAll(async () => {
    await chrome?.close();
    cleanUp();
  });

  test("拖一块：两种语言原来一样就一起动，保存前 ⌘Z 撤回，重做，保存后刷新还在", () =>
    withPage(async deck => {
      await run(`T.go('summary', 'zh')`);
      const from = await at("c1", 0.5, 0.9);
      await drag(from, [from[0]! + (await pt(30)), from[1]!]);
      expect(await run(`T.picked()`)).toBe("c1");
      expect(await run(`window.DECK.unsaved()`)).toBe(1);
      expect(block(deck.dir, SUMMARY, "zh", "c1").bbox).toEqual([56, 140, 272, 300]);
      await run(`window.DECK.ed.undo()`);
      await settled();
      expect(await run(`window.DECK.unsaved()`)).toBe(0);
      await run(`window.DECK.ed.redo()`);
      await settled();
      await save();
      expect(block(deck.dir, SUMMARY, "zh", "c1").bbox).toEqual([86, 140, 272, 300]);
      expect(block(deck.dir, SUMMARY, "en", "c1").bbox).toEqual([86, 140, 272, 300]);
      await fresh(() => chrome.call("Page.reload", {}, session));
      await run(`T.go('summary', 'en')`);
      expect(await run(`document.querySelector('.slide.on .b[data-id="c1"]').style.left`)).toBe("172px");
    }));

  test("拖角改大小、方向键挪、贴到出血线", () =>
    withPage(async deck => {
      await run(`T.go('shapes', 'zh')`);
      await click(await at("free"));
      expect(await run(`T.box()`)).toBe(true);
      const se = (await run(`T.handle('se')`)) as number[];
      await drag(se, [se[0]! + (await pt(40)), se[1]! + (await pt(10))]);
      await run(`T.key('ArrowRight'); T.key('ArrowDown', true)`);
      await settled();
      const mid = await at("free");
      await drag(mid, [mid[0]! - (await pt(46)), mid[1]!]);
      await save();
      expect(block(deck.dir, SHAPES, "zh", "free").bbox).toEqual([56, 410, 120, 50]);
    }));

  test("关掉自动对齐就不贴线，刷新后还记得；按住 ⌥ 拖这一次也不贴", () =>
    withPage(async deck => {
      const button = `[...document.querySelectorAll('#sh-top .sh-cmd')].find(x => x.textContent === '自动对齐')`;
      const lit = `(() => { document.querySelectorAll('#sh-top .sh-tabs button')[0].click(); return ${button}.classList.contains('on'); })()`;
      const left = async (n: number, modifiers = 0) => {
        const mid = await at("free");
        await drag(mid, [mid[0]! - (await pt(n)), mid[1]!], modifiers);
      };
      await run(`T.go('shapes', 'zh')`);
      await click(await at("free"));
      expect(await run(lit)).toBe(true);
      await run(`${button}.click()`);
      await left(43);
      await save();
      expect(block(deck.dir, SHAPES, "zh", "free").bbox).toEqual([57, 400, 80, 40]);
      await fresh(() => chrome.call("Page.reload", {}, session));
      await run(`T.go('shapes', 'zh')`);
      await click(await at("free"));
      expect(await run(lit)).toBe(false);
      await run(`${button}.click()`);
      expect(await run(lit)).toBe(true);
      await left(-20, 1);
      await left(22, 1);
      await save();
      expect(block(deck.dir, SHAPES, "zh", "free").bbox).toEqual([55, 400, 80, 40]);
      await left(-20, 1);
      await left(18);
      await save();
      expect(block(deck.dir, SHAPES, "zh", "free").bbox).toEqual([56, 400, 80, 40]);
    }));

  test("⇧ 点两块一起拖，再左对齐；拉框选中", () =>
    withPage(async deck => {
      await run(`T.go('summary', 'zh')`);
      await click(await at("c2", 0.5, 0.9));
      await click(await at("c3", 0.5, 0.9), 8);
      expect(await run(`T.marks()`)).toBe(2);
      const from = await at("c2", 0.5, 0.9);
      await drag(from, [from[0]!, from[1]! + (await pt(60))]);
      expect(await run(`T.marks()`)).toBe(2);
      await run(`(() => { const all = [...document.querySelectorAll('#sh-top .sh-tabs button')]; all[0].click(); const b = [...document.querySelectorAll('#sh-top .sh-cmd')].find(x => x.textContent === '对齐 ▾'); b.click(); [...document.querySelectorAll('#sh-menu button')].find(x => x.textContent === '左对齐').click(); })()`);
      await settled();
      await save();
      const [c2, c3] = ["c2", "c3"].map(id => block(deck.dir, SUMMARY, "zh", id).bbox);
      expect([c2[0], c3[0], c2[1] === c3[1], c2[1] > 140]).toEqual([344, 344, true, true]);

      const corner = await at("c1", 0, 0);
      const end = await at("c1", 1, 1);
      await drag([corner[0]! - 6, corner[1]! - 6], [end[0]! + 6, end[1]! + 6]);
      expect(await run(`T.marks()`)).toBeGreaterThan(1);
    }));

  test("删一块两种语言一起没，保存前 ⌘Z 回来；换填充；放弃回到保存时的样子", () =>
    withPage(async deck => {
      await run(`T.go('summary', 'zh')`);
      await click(await at("c3", 0.5, 0.9));
      await run(`T.key('Delete')`);
      await settled();
      expect(await run(`!!document.querySelector('.slide.on .b[data-id="c3"]')`)).toBe(false);
      await run(`window.DECK.ed.undo()`);
      await settled();
      expect(await run(`!!document.querySelector('.slide.on .b[data-id="c3"]')`)).toBe(true);
      await click(await at("c3", 0.5, 0.9));
      await run(`T.key('Backspace')`);
      await settled();
      await click(await at("c2", 0.5, 0.9));
      await run(`(() => { const b = [...document.querySelectorAll('#sh-top .sh-cmd')].find(x => x.textContent === '填充 ▾'); b.click(); [...document.querySelectorAll('#sh-menu button')].find(x => x.textContent === 'accent2').click(); })()`);
      await settled();
      await save();
      expect(block(deck.dir, SUMMARY, "en", "c3")).toBeNull();
      expect(block(deck.dir, SUMMARY, "zh", "c2").fill).toBe("#accent2");
      expect(block(deck.dir, SUMMARY, "en", "c2").fill).toBe("#accent2");

      await click(await at("c1", 0.5, 0.9));
      await run(`T.key('ArrowLeft', true)`);
      await settled();
      await run(`window.DECK.ed.discard()`);
      await settled();
      expect(await run(`window.DECK.unsaved()`)).toBe(0);
      expect(await run(`document.querySelector('.slide.on .b[data-id="c1"]').style.left`)).toBe("112px");
    }));

  test("格式栏里加一段、挪一段、删一段；表格边上加一行删一行，两种语言一起", () =>
    withPage(async deck => {
      await run(`T.go('next', 'zh')`);
      await click(await at("steps", 0.5, 0.1));
      await run(`window.DECK.right.open('fm')`);
      const panel = (label: string, n = 0) => run(`(() => { const b = [...document.querySelectorAll('#rv .sh-cmd')].filter(x => x.textContent === ${JSON.stringify(label)})[${n}]; b.click(); })()`);
      await panel("＋ 加一条");
      await settled();
      await panel("↓", 0);
      await settled();
      await panel("删", 2);
      await settled();
      await save();
      const steps = block(deck.dir, NEXT, "zh", "steps").tbox.map((p: { text: string }) => p.text);
      expect(steps).toEqual(["二月签下上海四个铺位，深圳三个进入谈判", "一月底前定下 12 家店的预算", ""]);
      expect(block(deck.dir, NEXT, "en", "steps").tbox).toHaveLength(3);

      await run(`T.go('stores', 'zh')`);
      await click(await at("stores", 0.5, 0.5));
      await run(`document.querySelectorAll('#sh-box .sh-rowbtn')[2].querySelector('button').click()`);
      await settled();
      await run(`document.querySelectorAll('#sh-box .sh-rowbtn')[1].querySelectorAll('button')[1].click()`);
      await settled();
      await save();
      expect(block(deck.dir, STORES, "zh", "stores").table.map((r: { tr: string[] }) => r.tr[0])).toEqual(["城市", "深圳", "", "杭州", "苏州", "广州", "合计"]);
      expect(block(deck.dir, STORES, "en", "stores").table.map((r: { tr: string[] }) => r.tr[0])).toEqual(["City", "Shenzhen", "", "Hangzhou", "Suzhou", "Guangzhou", "Total"]);
      const listed = (await run(`fetch('api/changes').then(r => r.json())`)) as { changes: { what: string }[] };
      expect(listed.changes.map(c => c.what)).toEqual(["加一段", "挪一段", "删一段", "加一行", "删一行"]);
    }));

  test("加、删、挪一段或一行以后在别处打字，⌘Z 两次页面和文件都回到原样，⇧⌘Z 两次又回来", () =>
    withPage(async deck => {
      const files = [NEXT, STORES].map(f => readFileSync(join(deck.dir, f), "utf8"));
      const texts = (page: string, id: string) => run(`[...document.querySelectorAll('.slide.on .b[data-id="${id}"] ${page === "next" ? ".tb .p" : "tr > :first-child .cell"}')].map(n => n.textContent).join('|')`) as Promise<string>;
      const cases = [["next", "steps", "＋ 加一条", 0], ["next", "steps", "删", 0], ["next", "steps", "↓", 0], ["stores", "stores", "＋ 加一行", 0], ["stores", "stores", "删", 1], ["stores", "stores", "↓", 1]] as const;
      for (const [page, id, label, n] of cases) {
        await run(`T.go('${page}', 'zh')`);
        await click(await at(id, 0.5, 0.1));
        await run(`window.DECK.right.open('fm')`);
        const start = await texts(page, id);
        await run(`[...document.querySelectorAll('#rv .sh-cmd')].filter(x => x.textContent === ${JSON.stringify(label)})[${n}].click()`);
        await settled();
        const unit = page === "next" ? "> .tb" : '.cell[data-cell="3,0"]';
        await run(`(() => { const u = document.querySelector('.slide.on .b[data-id="${id}"] ${unit}'); window.DECK.ed.start(u); const r = document.createRange(); r.selectNodeContents(u.querySelector('.p') || u); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r); document.execCommand('insertText', false, '改'); window.DECK.ed.commit(); })()`);
        const typed = await texts(page, id);
        for (let k = 0; k < 2; k++) {
          await run(`window.DECK.ed.undo()`);
          await settled();
        }
        expect([label, await texts(page, id), await run(`window.DECK.unsaved()`)]).toEqual([label, start, 0]);
        for (let k = 0; k < 2; k++) {
          await run(`window.DECK.ed.redo()`);
          await settled();
        }
        expect([label, await texts(page, id)]).toEqual([label, typed]);
        await run(`window.DECK.ed.discard()`);
        await settled();
      }
      expect([NEXT, STORES].map(f => readFileSync(join(deck.dir, f), "utf8"))).toEqual(files);
    }));

  test("换图：图存进 assets/，两种语言一起换；保存后提示补来源", () =>
    withPage(async deck => {
      await run(`T.go('shapes', 'zh')`);
      await run(`(() => {
        const n = document.querySelector('.slide.on .b[data-id="pic"]'), bytes = Uint8Array.from(atob(${JSON.stringify(PNG)}), c => c.charCodeAt(0));
        const dt = new DataTransfer();
        dt.items.add(new File([bytes], '新图.png', { type: 'image/png' }));
        n.querySelector('img').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
      })()`);
      await until("换图进了没保存的改动", () => run(`window.DECK.unsaved() === 1`));
      await settled();
      await save();
      expect(block(deck.dir, SHAPES, "zh", "pic").image).toBe("assets/新图.png");
      expect(block(deck.dir, SHAPES, "en", "pic").image).toBe("assets/新图.png");
      expect(existsSync(join(deck.dir, "assets", "新图.png"))).toBe(true);
      expect(await run(`T.toast()`)).toContain("assets/来源.md");
    }));

  test("线拖一头、组整个拖、转过 90 度的块拉宽", () =>
    withPage(async deck => {
      await run(`T.go('shapes', 'zh')`);
      await click(await at("arrow", 0.5, 0.5));
      expect(await run(`T.picked()`)).toBe("arrow");
      const [, tip] = (await run(`T.ends()`)) as number[][];
      await drag(tip!, [tip![0]! + (await pt(40)), tip![1]! - (await pt(100))]);
      await click(await at("pair-a"));
      expect(await run(`T.picked()`)).toBe("pair");
      const g = await at("pair-a");
      await drag(g, [g[0]! + (await pt(20)), g[1]!]);
      await click(await at("tilt"));
      const e = (await run(`T.handle('e')`)) as number[];
      await drag(e, [e[0]!, e[1]! + (await pt(20))]);
      await save();
      expect(block(deck.dir, SHAPES, "zh", "arrow").line).toBe("120,200->360,200");

      const [zh, en] = ["zh", "en"].map(lang => block(deck.dir, SHAPES, lang, "pair").group.map((b: { bbox: number[] }) => b.bbox[0]));
      expect([zh![1]! - zh![0]!, Math.abs(zh![0]! - 440) <= 1, en]).toEqual([140, true, zh]);
      expect(block(deck.dir, SHAPES, "zh", "tilt").bbox).toEqual([710, 310, 180, 60]);
      await click(await at("spun-a"));
      expect(await run(`T.picked()`)).toBe("spun");
      expect(await run(`document.querySelector('#sh-status .sh-tip').textContent`)).toContain("动的是整个组");
    }));

  test("只在中文里连挪两下、英文原来差 10：第二下两种语言一样了一起动，保存后的文件和刷新后的页面都和保存前一样", () =>
    withPage(async deck => {
      await run(`T.go('shapes', 'zh')`);
      await pick("free");
      await nudge("ArrowRight", 2);
      const shown = await boxes(["free"]);
      await save();
      expect(["zh", "en"].map(lang => block(deck.dir, SHAPES, lang, "free").bbox)).toEqual([[120, 400, 80, 40], [120, 400, 80, 40]]);
      expect(await boxes(["free"])).toBe(shown);
      await fresh(() => chrome.call("Page.reload", {}, session));
      expect(await boxes(["free"])).toBe(shown);
    }, apart(b => (b.bbox = [110, 400, 80, 40]))));

  test("中文挪、英文挪到和中文一样、中文再挪：保存后两种语言都在最后挪到的地方", () =>
    withPage(async deck => {
      await run(`T.go('shapes', 'zh')`);
      await pick("free");
      await nudge("ArrowRight");
      await run(`T.go('shapes', 'en')`);
      await pick("free");
      await nudge("ArrowLeft", 9);
      await run(`T.go('shapes', 'zh')`);
      await pick("free");
      await nudge("ArrowRight");
      const shown = await boxes(["free"]);
      await save();
      expect(["zh", "en"].map(lang => block(deck.dir, SHAPES, lang, "free").bbox)).toEqual([[120, 400, 80, 40], [120, 400, 80, 40]]);
      expect(await boxes(["free"])).toBe(shown);
      const listed = (await run(`fetch('api/changes').then(r => r.json())`)) as { changes: { lang: string; block: string }[] };
      expect(listed.changes.map(c => c.lang + " " + c.block)).toEqual(["zh free", "en free", "zh free"]);
    }, apart(b => (b.bbox = [200, 400, 80, 40]))));

  test("挪组里一块、挪整组、再挪那一块：保存后组里另一块和保存前页面上一样", () =>
    withPage(async deck => {
      await run(`T.go('shapes', 'zh')`);
      await pick("pair-a");
      await nudge("ArrowRight");
      await run(`T.key('Escape')`);
      await click(await at("pair-a"));
      expect(await run(`T.picked()`)).toBe("pair");
      await nudge("ArrowRight");
      await pick("pair-a");
      await nudge("ArrowRight");
      const shown = await boxes(["pair-a", "pair-b"]);
      await save();
      expect(block(deck.dir, SHAPES, "zh", "pair").group.map((b: { bbox: number[] }) => b.bbox)).toEqual([[450, 180, 120, 60], [570, 180, 120, 60]]);
      expect(await boxes(["pair-a", "pair-b"])).toBe(shown);
    }));

  test("组里一块往左、整组往下、那一块再往左：另一块只往下，不被拉宽", () =>
    withPage(async deck => {
      await run(`T.go('shapes', 'zh')`);
      await pick("pair-a");
      await nudge("ArrowLeft");
      await run(`T.key('Escape')`);
      await click(await at("pair-a"));
      expect(await run(`T.picked()`)).toBe("pair");
      await nudge("ArrowDown");
      await pick("pair-a");
      await nudge("ArrowLeft");
      await save();
      expect(block(deck.dir, SHAPES, "zh", "pair").group.map((b: { bbox: number[] }) => b.bbox)).toEqual([[400, 190, 120, 60], [560, 190, 120, 60]]);
    }));

  test("填充两种语言原来不一样：中文换、英文换成另一种、中文再换，保存后两种语言都是最后换的颜色", () =>
    withPage(async deck => {
      for (const [lang, name] of [["zh", "accent3"], ["en", "accent4"], ["zh", "accent5"]] as const) {
        await run(`T.go('shapes', '${lang}')`);
        await pick("free");
        await fillWith(name);
      }
      const shown = await boxes(["free"]);
      await save();
      expect(["zh", "en"].map(lang => block(deck.dir, SHAPES, lang, "free").fill)).toEqual(["#accent5", "#accent5"]);
      expect(await boxes(["free"])).toBe(shown);
    }, apart(b => (b.fill = "#accent3"))));

  test("连着挪同一块十下：历史里是一条，撤掉这一条文件一个字不差回到原样", () =>
    withPage(async deck => {
      const before = readFileSync(join(deck.dir, SHAPES), "utf8");
      await run(`T.go('shapes', 'zh')`);
      await pick("free");
      await nudge("ArrowDown", 10);
      await save();
      expect(block(deck.dir, SHAPES, "en", "free").bbox).toEqual([100, 500, 80, 40]);
      const listed = (await run(`fetch('api/changes').then(r => r.json())`)) as { changes: { id: string }[] };
      expect(listed.changes).toHaveLength(1);
      expect(await run(`fetch('api/undo', { method: 'POST', body: JSON.stringify({ id: ${JSON.stringify(listed.changes[0]?.id)} }) }).then(r => r.status)`)).toBe(200);
      expect(readFileSync(join(deck.dir, SHAPES), "utf8")).toBe(before);
    }));

  test("没写 bbox 的路径和折线：选框是画出来的范围，空白处点得中下面的块，挪了保存刷新还在", () =>
    withPage(async deck => {
      await run(`T.go('shapes', 'zh')`);
      const under = await run(`(() => { const p = document.querySelector('.slide.on .b[data-id="zig"] svg path'); const at = p.getPointAtLength(p.getTotalLength() / 3).matrixTransform(p.getScreenCTM()); return [at.x, at.y]; })()`) as number[];
      await click(under);
      expect(await run(`T.picked()`)).toBe("zig");
      await click(await at("tri", 0.95, 0.9));
      expect(await run(`T.picked()`)).toBe("tri");
      const drawnBox = `(() => { const r = document.querySelector('.slide.on .b[data-id="tri"] svg path').getBoundingClientRect(), b = document.getElementById('sh-box').getBoundingClientRect(); return [b.left + 4 - r.left, b.top + 4 - r.top, b.width - 10 - r.width, b.height - 10 - r.height].map(Math.round).join(); })()`;
      expect(await run(drawnBox)).toBe("0,0,0,0");
      await run(`T.key('ArrowRight', true)`);
      await settled();
      expect(await run(drawnBox)).toBe("0,0,0,0");
      await save();
      expect(block(deck.dir, SHAPES, "zh", "tri")).toMatchObject({ path: "M0,40 L40,0 L80,40 Z", bbox: [610, 60, 80, 40] });
      await fresh(() => chrome.call("Page.reload", {}, session));
      await run(`T.go('shapes', 'zh')`);
      await click(under);
      expect(await run(`T.picked()`)).toBe("zig");
    }, lang => ({ ...SHAPES_PAGE(lang), blocks: [
      ...SHAPES_PAGE(lang).blocks,
      { id: "zig", lines: "100,60 200,110 150,140", stroke: "#accent1", line_width: 2 },
      { id: "tri", path: "M600,100 L640,60 L680,100 Z", fill: "#accent2" },
    ] })));

  test("打字时按住字不挪；母版里的点了不选中、说为什么", () =>
    withPage(async deck => {
      await run(`T.go('summary', 'zh')`);
      const body = await at("c1-body", 0.3, 0.2);
      await mouse("mousePressed", body);
      await mouse("mouseReleased", body);
      await chrome.call("Input.dispatchMouseEvent", { type: "mousePressed", x: body[0], y: body[1], button: "left", buttons: 1, clickCount: 2 }, session);
      await chrome.call("Input.dispatchMouseEvent", { type: "mouseReleased", x: body[0], y: body[1], button: "left", buttons: 0, clickCount: 2 }, session);
      expect(await run(`!!window.DECK.ed.cur()`)).toBe(true);
      await drag(body, [body[0]! + 80, body[1]!]);
      expect(await run(`window.DECK.unsaved()`)).toBe(0);
      expect(block(deck.dir, SUMMARY, "zh", "c1-body").bbox).toEqual([76, 244, 232, 120]);
      await run(`window.DECK.ed.commit()`);
      const foot = (await run(`(() => { const r = document.querySelector('.slide.on [data-master] [data-id="foot"], .slide.on [data-master][data-id="foot"]').getBoundingClientRect(); return [r.left + 10, r.top + r.height / 2]; })()`)) as number[];
      await click(foot);
      expect(await run(`T.picked()`)).toBeNull();
      expect(await run(`document.querySelector('#sh-status .sh-tip').textContent`)).toContain("母版");
    }));
});
