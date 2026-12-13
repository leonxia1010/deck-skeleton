import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, hasChrome, REPO, tempDir, until } from "../harness.ts";

const TEMPLATE = join(REPO, "skill-forge", "template");
const HELPERS = `(() => {
  const D = window.DECK;
  const block = (page, id) => [...document.querySelectorAll('.slide[lang="' + D.current().lang + '"]')].find(s => s.dataset.page === page).querySelector('.b[data-id="' + id + '"]:not([data-master])');
  window.T = {
    go(page, lang) { const list = D.list(lang); D.show(list.findIndex(s => s.dataset.page === page), lang); },
    unit(page, id, cell) { const b = block(page, id); return cell ? b.querySelector('.cell[data-cell="' + cell + '"]') : b.querySelector(':scope > .tb'); },
    start(page, id, cell) { this.go(page, D.current().lang); const u = this.unit(page, id, cell); D.ed.start(u); return u; },
    pick(u, needle, collapse) {
      const w = document.createTreeWalker(u, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = w.nextNode())) {
        const at = n.data.indexOf(needle);
        if (at < 0) continue;
        const r = document.createRange();
        r.setStart(n, at);
        r.setEnd(n, at + needle.length);
        if (collapse === 'start') r.collapse(true);
        if (collapse === 'end') r.collapse(false);
        getSelection().removeAllRanges();
        getSelection().addRange(r);
        return true;
      }
      throw new Error('没找到 ' + needle);
    },
    all(u) { getSelection().selectAllChildren(u); },
    key(u, key, shift) { u.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey: !!shift, bubbles: true, cancelable: true })); },
    type(text) { document.execCommand('insertText', false, text); },
    toast() { return document.getElementById('toast').textContent; },
    dbl(page, id) {
      this.go(page, D.current().lang);
      const b = block(page, id) || [...D.current().el.querySelectorAll('.b[data-id="' + id + '"]')][0];
      const r = b.getBoundingClientRect();
      (b.querySelector('.tb') || b.querySelector('svg,img') || b).dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: r.left + 4, clientY: r.top + 4 }));
    },
  };
})()`;

let chrome: Chrome;
let session: string;
const run = (js: string) => evaluate(chrome, session, js);

type Deck = { dir: string; base: string; stop: () => void };

async function open(ip = "127.0.0.1", prep: (dir: string) => void = () => {}): Promise<Deck> {
  const dir = tempDir("forge-page-");
  cpSync(TEMPLATE, dir, { recursive: true });
  prep(dir);
  const service = new ForgeService(dir);
  await service.start();
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: req => service.handle(req, ip) });
  const base = `http://127.0.0.1:${server.port}/`;
  await chrome.call("Page.navigate", { url: base }, session);
  await chrome.wait("Page.loadEventFired", session);
  await until("页面拿到改稿状态", () => run(`!!window.DECK.ed && document.readyState === 'complete' && (document.body.classList.contains('sh') || ${ip !== "127.0.0.1"})`));
  await run(HELPERS);
  return { dir, base, stop: () => server.stop(true) };
}

async function withPage(body: (deck: Deck) => Promise<void>, ip?: string, prep?: (dir: string) => void): Promise<void> {
  const deck = await open(ip, prep);
  try {
    await body(deck);
  } finally {
    deck.stop();
  }
}

const raw = (dir: string, file: string) => JSON.parse(readFileSync(join(dir, file), "utf8"));
const block = (dir: string, file: string, lang: string, id: string) => raw(dir, file)[lang].blocks.find((b: { id: string }) => b.id === id);
const saved = (deck: Deck) => until("保存完", () => run(`!window.DECK.busy() && window.DECK.unsaved() === 0`));
const SUMMARY = "pages/02-summary.forge";

describe.skipIf(!hasChrome())("forge 版页面上改字（真浏览器）", () => {
  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-page-chrome-"));
    session = await openPage(chrome);
  });
  afterAll(async () => {
    await chrome?.close();
    cleanUp();
  });

  test("双击改字、保存：只改那一块，刷新还在；没保存前 ⌘Z 撤回页面上的改动", () =>
    withPage(async deck => {
      const before = readFileSync(join(deck.dir, SUMMARY), "utf8");
      await run(`(() => { const u = T.start('summary', 'c1-body'); T.all(u); T.type('先改一次'); window.DECK.ed.commit(); window.DECK.ed.undo(); })()`);
      expect(await run(`window.DECK.unsaved()`)).toBe(0);
      expect(await run(`T.unit('summary', 'c1-body').textContent`)).toContain("华东 8 家");
      await run(`(() => { const u = T.start('summary', 'c1-body'); T.all(u); T.type('华东 9 家'); window.DECK.ed.commit(); window.DECK.ed.save(); })()`);
      await saved(deck);
      expect(block(deck.dir, SUMMARY, "zh", "c1-body").tbox).toBe("华东 9 家");
      expect(block(deck.dir, SUMMARY, "en", "c1-body").tbox).toBe("8 in East China, 4 in South China. Shanghai and Shenzhen open first.");
      const after = readFileSync(join(deck.dir, SUMMARY), "utf8").split("\n");
      expect(after.filter((line, k) => line !== before.split("\n")[k])).toHaveLength(1);
      expect(await run(`T.unit('summary', 'c1-body').textContent`)).toBe("华东 9 家");
      await chrome.call("Page.reload", {}, session);
      await chrome.wait("Page.loadEventFired", session);
      await until("重新载入", () => run(`!!window.DECK.ed && document.body.classList.contains('sh')`));
      await run(HELPERS);
      expect(await run(`(T.go('summary', 'zh'), T.unit('summary', 'c1-body').textContent)`)).toBe("华东 9 家");
    }));

  test("两处没保存时外面改了其中一块：保存只存另一处，外面那块弹冲突，外面的改动留着", () =>
    withPage(async deck => {
      await run(`(() => { const u = T.start('summary', 'title'); T.all(u); T.type('页面上改的标题'); window.DECK.ed.commit(); })()`);
      await run(`(() => { const u = T.start('summary', 'sub'); T.all(u); T.type('页面上改的副标题'); window.DECK.ed.commit(); })()`);
      const file = join(deck.dir, SUMMARY);
      writeFileSync(file, readFileSync(file, "utf8").replace("今天要定的三件事", "外面改的副标题"));
      await run(`window.DECK.ed.save()`);
      await until("保存跑完", () => run(`!window.DECK.busy() && document.getElementById('ed-box').classList.contains('open')`));
      expect(block(deck.dir, SUMMARY, "zh", "title").tbox).toBe("页面上改的标题");
      expect(block(deck.dir, SUMMARY, "zh", "sub").tbox).toBe("外面改的副标题");
      expect(await run(`window.DECK.unsaved()`)).toBe(1);
    }));

  test("两页同名、一页隐藏：在哪页上改就写进哪页的文件", () => {
    const old = "pages/02-summary.forge", twin = "pages/06-summary.forge";
    return withPage(async deck => {
      await run(`(() => {
        const D = window.DECK, list = D.list('zh');
        D.show(list.findIndex(s => s.dataset.page === 'summary' && !s.hasAttribute('data-hidden')), 'zh');
        const u = D.current().el.querySelector('.b[data-id="title"]:not([data-master]) > .tb');
        D.ed.start(u); T.all(u); T.type('在新页上改的标题'); D.ed.commit(); D.ed.save();
      })()`);
      await saved(deck);
      expect(block(deck.dir, twin, "zh", "title").tbox).toBe("在新页上改的标题");
      expect(block(deck.dir, old, "zh", "title").tbox).toBe("2027 年开 12 家店，重心放在华东");
    }, undefined, dir => {
      const page = raw(dir, old);
      writeFileSync(join(dir, twin), JSON.stringify(page));
      writeFileSync(join(dir, old), JSON.stringify({ hidden: true, ...page }));
    });
  });

  test("加粗、上标、链接、换主题色写成 runs，网页重画出上标", () =>
    withPage(async deck => {
      await run(`(() => {
        const u = T.start('summary', 'c1-body');
        T.pick(u, '华东'); window.DECK.ed.bold();
        T.pick(u, '8'); window.DECK.ed.sup();
        T.pick(u, '上海'); document.execCommand('createLink', false, 'https://example.com');
        T.pick(u, '深圳'); window.DECK.ed.colour('accent2');
        window.DECK.ed.commit(); window.DECK.ed.save();
      })()`);
      await saved(deck);
      expect(block(deck.dir, SUMMARY, "zh", "c1-body").tbox).toEqual({
        runs: [
          { text: "华东", st: "bold" }, { text: " " }, { text: "8", baseline: 30 }, { text: " 家，华南 4 家。上半年先开" },
          { text: "上海", href: "https://example.com" }, { text: "和" }, { text: "深圳", st: "#accent2" }, { text: "。" },
        ],
      });
      expect(await run(`T.unit('summary', 'c1-body').querySelector('sup[data-b="30"]').textContent`)).toBe("8");
      await run(`(() => { const u = T.start('summary', 'c1-body'); T.pick(u, '8'); window.DECK.ed.sup(); T.pick(u, '华东'); window.DECK.ed.bold(); window.DECK.ed.commit(); window.DECK.ed.save(); })()`);
      await saved(deck);
      const runs = block(deck.dir, SUMMARY, "zh", "c1-body").tbox.runs;
      expect(runs[0]).toEqual({ text: "华东 8 家，华南 4 家。上半年先开" });
    }));

  test("回车加一段，⇧回车段里换行；列表里回车多一条", () =>
    withPage(async deck => {
      await run(`(() => {
        const u = T.start('summary', 'c2-body'); T.pick(u, '超出', 'start'); T.key(u, 'Enter');
        window.DECK.ed.commit();
        const v = T.start('summary', 'c3-body'); T.pick(v, '的平均', 'start'); T.key(v, 'Enter', true);
        window.DECK.ed.commit(); window.DECK.ed.save();
      })()`);
      await saved(deck);
      expect(block(deck.dir, SUMMARY, "zh", "c2-body").tbox).toBe("含装修、设备和前三个月租金。\n超出的店单独报批。");
      expect(block(deck.dir, SUMMARY, "zh", "c3-body").tbox).toEqual({ runs: [{ text: "按现有门店 2026 年\n的平均坪效估算。" }] });
      await run(`(() => { T.go('next', 'zh'); const u = T.start('next', 'steps'); T.pick(u, '开业后', 'start'); T.key(u, 'Enter'); T.type('再开一家'); window.DECK.ed.commit(); window.DECK.ed.save(); })()`);
      await saved(deck);
      const steps = block(deck.dir, "pages/05-next.forge", "zh", "steps").tbox;
      expect(steps).toHaveLength(4);
      expect(steps[2]).toEqual({ text: "三月上海第一家店开业，", list: "ol", space_after: 10 });
      expect(steps[3]).toEqual({ text: "再开一家开业后两周复盘", list: "ol", space_after: 10 });
    }));

  test("改表格一格；历史栏能看、能撤这一条", () =>
    withPage(async deck => {
      const file = "pages/03-stores.forge";
      await run(`(() => { T.go('stores', 'zh'); const u = T.start('stores', 'stores', '1,2'); T.all(u); T.type('2 月起'); window.DECK.ed.commit(); window.DECK.ed.save(); })()`);
      await saved(deck);
      expect(block(deck.dir, file, "zh", "stores").table[1].tr).toEqual(["上海", "4", "2 月起", "写字楼底商"]);
      await run(`(() => { const u = T.start('stores', 'stores', '2,0'); T.all(u); T.type('深圳市'); window.DECK.ed.commit(); window.DECK.ed.save(); })()`);
      await saved(deck);
      await run(`window.DECK.right.open('hi')`);
      const rows = await until("历史栏", () => run(`(() => { const q = [...document.querySelectorAll('#rv .rv-mark .rv-quote')].map(n => n.textContent); return q.length >= 2 && q; })()`));
      expect(rows).toEqual(["「深圳」→「深圳市」", "「3 月起」→「2 月起」"]);
      await run(`document.querySelectorAll('#rv .rv-mark')[1].querySelector('.rv-btn').click()`);
      await until("撤掉第一条", () => Promise.resolve(block(deck.dir, file, "zh", "stores").table[1].tr[2] === "3 月起"));
      expect(block(deck.dir, file, "zh", "stores").table[2].tr[0]).toBe("深圳市");
      await until("页面上跟着变", () => run(`T.unit('stores', 'stores', '1,2').textContent === '3 月起'`));
    }));

  test("全部替换：先看命中，再换，记成一批，整批撤掉", () =>
    withPage(async deck => {
      await run(`window.DECK.right.open('hi')`);
      await until("替换表单", () => run(`!!document.querySelector('#rv .ed-replace input')`));
      await run(`(() => { const [find, to] = document.querySelectorAll('#rv .ed-replace input'); find.value = '上海'; to.value = '沪'; document.querySelector('#rv .ed-replace .rv-btn').click(); })()`);
      const hits = await until("命中", () => run(`(() => { const b = document.querySelector('#rv .ed-replace .rv-main'); return b && b.textContent; })()`));
      expect(hits).toBe("换掉这 5 处");
      expect(block(deck.dir, "pages/03-stores.forge", "zh", "stores").table[1].tr[0]).toBe("上海");
      await run(`document.querySelector('#rv .ed-replace .rv-main').click()`);
      await until("换掉了", () => Promise.resolve(block(deck.dir, "pages/03-stores.forge", "zh", "stores").table[1].tr[0] === "沪"));
      expect(block(deck.dir, "pages/03-stores.forge", "en", "stores").table[1].tr[0]).toBe("Shanghai");
      await chrome.wait("Page.loadEventFired", session);
      await until("重新载入后开着历史", () => run(`!!document.querySelector('#rv .ed-batch .rv-btn')`));
      expect(await run(`document.querySelector('#rv .ed-batch span').textContent`)).toBe("全部替换：上海 → 沪，5 处");
      await run(`document.querySelector('#rv .ed-batch .rv-btn').click()`);
      await until("整批撤掉", () => Promise.resolve(block(deck.dir, "pages/03-stores.forge", "zh", "stores").table[1].tr[0] === "上海"));
      expect(block(deck.dir, SUMMARY, "zh", "c1-body").tbox).toBe("华东 8 家，华南 4 家。上半年先开上海和深圳。");
    }));

  test("放弃没保存的改动：页面回到文件里的样子，文件不动", () =>
    withPage(async deck => {
      const before = readFileSync(join(deck.dir, SUMMARY), "utf8");
      await run(`(() => { const u = T.start('summary', 'title'); T.all(u); T.type('不要了'); window.DECK.ed.commit(); })()`);
      expect(await run(`window.DECK.unsaved()`)).toBe(1);
      await run(`window.DECK.ed.discard()`);
      await until("放弃完", () => run(`T.unit('summary', 'title').textContent === '2027 年开 12 家店，重心放在华东'`));
      expect(await run(`window.DECK.unsaved()`)).toBe(0);
      expect(readFileSync(join(deck.dir, SUMMARY), "utf8")).toBe(before);
    }));

  test("母版、图表、图片双击不进去打字，说为什么", () =>
    withPage(async () => {
      await run(`T.dbl('summary', 'foot')`);
      expect(await run(`T.toast()`)).toBe("母版里的字在页面上改不了，写成一条意见让 AI 改");
      await run(`T.dbl('sales', 'chart')`);
      expect(await run(`T.toast()`)).toBe("图表里的字在页面上改不了，写成一条意见让 AI 改");
      expect(await run(`!!window.DECK.ed.cur()`)).toBe(false);
    }));

  test("外面同时改了同一块：保存时说清楚，能选用文件里的", () =>
    withPage(async deck => {
      await run(`(() => { const u = T.start('summary', 'sub'); T.all(u); T.type('页面上改的'); window.DECK.ed.commit(); })()`);
      const r = raw(deck.dir, SUMMARY);
      r.zh.blocks.find((b: { id: string }) => b.id === "sub").tbox = "AI 改的";
      writeFileSync(join(deck.dir, SUMMARY), JSON.stringify(r, null, 1));
      await run(`window.DECK.ed.save()`);
      const box = await until("冲突框", () => run(`(() => { const b = document.getElementById('ed-box'); return b.classList.contains('open') && b.textContent; })()`));
      expect(box).toContain("在外面改过了");
      expect(box).toContain("文件里现在是：AI 改的");
      await run(`[...document.querySelectorAll('#ed-box button')].find(b => b.textContent === '用文件里的').click()`);
      await until("用文件里的", () => run(`T.unit('summary', 'sub').textContent === 'AI 改的'`));
      expect(block(deck.dir, SUMMARY, "zh", "sub").tbox).toBe("AI 改的");
    }));

  test("编辑视图：左边缩略图一页一张、点了翻页；总览盖在编辑视图上面；放映和回来；还没做的按钮不出现", () =>
    withPage(async () => {
      expect(await run(`document.querySelectorAll('#sh-left .sh-th').length`)).toBe(5);
      await run(`document.querySelectorAll('#sh-left .sh-th')[2].dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
      expect(await run(`window.DECK.current().name`)).toBe("stores");
      expect(await run(`document.querySelector('#sh-left .sh-th.cur i').textContent`)).toBe("3");
      expect(await run(`document.querySelector('#sh-status span').textContent`)).toBe("第 3 页，共 5 页");
      await run(`document.getElementById('ovb').click()`);
      expect(await run(`['sh-top', 'sh-left', 'sh-status'].map(id => { const r = document.getElementById(id).getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2).closest('#ov') !== null; })`)).toEqual([true, true, true]);
      await run(`document.getElementById('ovb').click()`);
      const labels = await run(`[...document.querySelectorAll('#sh-top .sh-tabs button')].flatMap(t => { t.click(); return [...document.querySelectorAll('#sh-top .sh-cmd')].map(b => b.textContent); })`);
      for (const later of ["新建页", "复制页", "隐藏页", "换图", "加一行", "删一行", "加一条", "填充 ▾", "对齐 ▾", "母版"]) expect(labels).not.toContain(later);
      expect(labels).toContain("查找替换");
      await run(`window.DECK.shell.set('show')`);
      expect(await run(`document.body.classList.contains('sh') || getComputedStyle(document.getElementById('sh-left')).display !== 'none'`)).toBe(false);
      await run(`document.getElementById('shb').click()`);
      expect(await run(`document.body.classList.contains('sh')`)).toBe(true);
    }));

  test("别的电脑打开：没有编辑条，双击不进去，能写批注", () =>
    withPage(async () => {
      expect(await run(`!!document.getElementById('sh-top') || document.body.classList.contains('sh')`)).toBe(false);
      await run(`T.dbl('summary', 'title')`);
      expect(await run(`!!window.DECK.ed.cur()`)).toBe(false);
      expect(await run(`!!document.getElementById('rvb')`)).toBe(true);
    }, "192.168.1.20"));
});
