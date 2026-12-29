import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, copyDemo, hasChrome, REPO, spawn, tempDir, until } from "../harness.ts";
import { editing, midReload, Ui } from "./ui.ts";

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
    key(u, key, shift, meta) { u.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey: !!shift, metaKey: !!meta, bubbles: true, cancelable: true })); },
    type(text) { document.execCommand('insertText', false, text); },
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
const ui = new Ui(run);

type Deck = { dir: string; base: string; stop: () => void };

async function open(ip = "127.0.0.1", prep: (dir: string) => void = () => {}): Promise<Deck> {
  const dir = tempDir("forge-page-");
  copyDemo(dir);
  prep(dir);
  const service = new ForgeService(dir);
  await service.start();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: req => service.handle(req, ip),
  });
  const base = `http://127.0.0.1:${server.port}/`;
  await fresh(
    () => chrome.call("Page.navigate", { url: base }, session),
    `${editing} || ${ip !== "127.0.0.1"}`,
  );
  return { dir, base, stop: () => server.stop(true) };
}

async function fresh(load: () => Promise<unknown>, ready = editing): Promise<void> {
  await run(`window.oldPage = true`);
  await load();
  await until("新页面拿到改稿状态", () =>
    run(
      `!window.oldPage && !!window.DECK && !!window.DECK.ed && document.readyState === 'complete' && (${ready})`,
    ).catch(midReload),
  );
  await run(HELPERS);
}

async function withPage(
  body: (deck: Deck) => Promise<void>,
  ip?: string,
  prep?: (dir: string) => void,
): Promise<void> {
  const deck = await open(ip, prep);
  try {
    await body(deck);
  } finally {
    deck.stop();
  }
}

const raw = (dir: string, file: string) => JSON.parse(readFileSync(join(dir, file), "utf8"));
const block = (dir: string, file: string, lang: string, id: string) =>
  raw(dir, file)[lang].blocks.find((b: { id: string }) => b.id === id);
const saved = () =>
  until("保存完", () => run(`!window.DECK.busy() && window.DECK.unsaved() === 0`));
const SUMMARY = "pages/02-summary.forge";
const NEXT = "pages/05-next.forge";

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
      await run(
        `(() => { const u = T.start('summary', 'c1-body'); T.all(u); T.type('先改一次'); window.DECK.ed.commit(); window.DECK.ed.undo(); })()`,
      );
      expect(await run(`window.DECK.unsaved()`)).toBe(0);
      expect(await run(`T.unit('summary', 'c1-body').textContent`)).toContain("华东 8 家");
      await run(
        `(() => { const u = T.start('summary', 'c1-body'); T.all(u); T.type('华东 9 家'); window.DECK.ed.commit(); window.DECK.ed.save(); })()`,
      );
      await saved();
      expect(block(deck.dir, SUMMARY, "zh", "c1-body").tbox).toBe("华东 9 家");
      expect(block(deck.dir, SUMMARY, "en", "c1-body").tbox).toBe(
        "8 in East China, 4 in South China. Shanghai and Shenzhen open first.",
      );
      const after = readFileSync(join(deck.dir, SUMMARY), "utf8").split("\n");
      expect(after.filter((line, k) => line !== before.split("\n")[k])).toHaveLength(1);
      expect(await run(`T.unit('summary', 'c1-body').textContent`)).toBe("华东 9 家");
      await fresh(() => chrome.call("Page.reload", {}, session));
      expect(await run(`(T.go('summary', 'zh'), T.unit('summary', 'c1-body').textContent)`)).toBe(
        "华东 9 家",
      );
    }));

  test("两处没保存时外面改了其中一块：保存只存另一处，外面那块弹冲突，外面的改动留着", () =>
    withPage(async deck => {
      await run(
        `(() => { const u = T.start('summary', 'title'); T.all(u); T.type('页面上改的标题'); window.DECK.ed.commit(); })()`,
      );
      await run(
        `(() => { const u = T.start('summary', 'sub'); T.all(u); T.type('页面上改的副标题'); window.DECK.ed.commit(); })()`,
      );
      const file = join(deck.dir, SUMMARY);
      writeFileSync(file, readFileSync(file, "utf8").replace("今天要定的三件事", "外面改的副标题"));
      await run(`window.DECK.ed.save()`);
      await until(
        "保存跑完",
        async () => (await run(`!window.DECK.busy()`)) && (await ui.clashShown()),
      );
      expect(block(deck.dir, SUMMARY, "zh", "title").tbox).toBe("页面上改的标题");
      expect(block(deck.dir, SUMMARY, "zh", "sub").tbox).toBe("外面改的副标题");
      expect(await run(`window.DECK.unsaved()`)).toBe(1);
    }));

  test("两页同名、一页隐藏：在哪页上改就写进哪页的文件", () => {
    const old = "pages/02-summary.forge",
      twin = "pages/06-summary.forge";
    return withPage(
      async deck => {
        await run(`(() => {
        const D = window.DECK, list = D.list('zh');
        D.show(list.findIndex(s => s.dataset.page === 'summary' && !s.hasAttribute('data-hidden')), 'zh');
        const u = D.current().el.querySelector('.b[data-id="title"]:not([data-master]) > .tb');
        D.ed.start(u); T.all(u); T.type('在新页上改的标题'); D.ed.commit(); D.ed.save();
      })()`);
        await saved();
        expect(block(deck.dir, twin, "zh", "title").tbox).toBe("在新页上改的标题");
        expect(block(deck.dir, old, "zh", "title").tbox).toBe("2027 年开 12 家店，重心放在华东");
      },
      undefined,
      dir => {
        const page = raw(dir, old);
        writeFileSync(join(dir, twin), JSON.stringify(page));
        writeFileSync(join(dir, old), JSON.stringify({ hidden: true, ...page }));
      },
    );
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
      await saved();
      expect(block(deck.dir, SUMMARY, "zh", "c1-body").tbox).toEqual({
        runs: [
          { text: "华东", st: "bold" },
          { text: " " },
          { text: "8", baseline: 30 },
          { text: " 家，华南 4 家。上半年先开" },
          { text: "上海", href: "https://example.com" },
          { text: "和" },
          { text: "深圳", st: "#accent2" },
          { text: "。" },
        ],
      });
      expect(
        await run(`T.unit('summary', 'c1-body').querySelector('sup[data-b="30"]').textContent`),
      ).toBe("8");
      await run(
        `(() => { const u = T.start('summary', 'c1-body'); T.pick(u, '8'); window.DECK.ed.sup(); T.pick(u, '华东'); window.DECK.ed.bold(); window.DECK.ed.commit(); window.DECK.ed.save(); })()`,
      );
      await saved();
      const runs = block(deck.dir, SUMMARY, "zh", "c1-body").tbox.runs;
      expect(runs[0]).toEqual({ text: "华东 8 家，华南 4 家。上半年先开" });
    }));

  test("块上、样式名里和字上都写了加粗斜体下划线：页面上取消，保存刷新后还是取消的，PPTX 里也是；块上没写的只删字上的记号", () =>
    withPage(
      async deck => {
        const look = `JSON.stringify(['全都有', '后面', '样式名', '斜的'].map(word => { const u = window.DECK.current().el; const w = document.createTreeWalker(u, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) if (n.data.startsWith(word)) { const s = getComputedStyle(n.parentElement); let line = false; for (let x = n.parentElement; x && !x.classList.contains('b'); x = x.parentElement) line = line || getComputedStyle(x).textDecorationLine.includes('underline'); return word + (+s.fontWeight >= 600 ? '粗' : '') + (s.fontStyle === 'italic' ? '斜' : '') + (line ? '线' : ''); } return word + '没找到'; }))`;
        await run(`(() => {
        const E = window.DECK.ed;
        let u = T.start('summary', 'fx1'); T.pick(u, '全都有'); E.bold(); E.italic(); E.underline(); E.commit();
        u = T.start('summary', 'fx2'); T.pick(u, '样式名'); E.bold(); E.italic(); E.underline(); E.commit();
        u = T.start('summary', 'fx3'); T.pick(u, '斜的'); E.italic(); E.commit();
      })()`);
        const shown = await run(look);
        expect(JSON.parse(shown)).toEqual(["全都有", "后面粗斜线", "样式名", "斜的"]);
        await run(`window.DECK.ed.save()`);
        await saved();
        expect(JSON.stringify(block(deck.dir, SUMMARY, "zh", "fx3").tbox)).not.toContain("italic");
        await fresh(() => chrome.call("Page.reload", {}, session));
        await run(`T.go('summary', 'zh')`);
        expect(await run(look)).toBe(shown);
        const out = join(deck.dir, "zh.pptx");
        expect(
          spawn(
            [
              process.execPath,
              join(REPO, "src", "forge", "cli.ts"),
              "pptx",
              deck.dir,
              "--lang",
              "zh",
              "-o",
              out,
            ],
            deck.dir,
          ).code,
        ).toBe(0);
        const xml = strFromU8(unzipSync(readFileSync(out))["ppt/slides/slide2.xml"]!);
        const rPr = (word: string) =>
          new RegExp(`<a:r><a:rPr([^>]*)>(?:(?!</a:r>).)*<a:t>${word}`).exec(xml)?.[1] ?? "没找到";
        expect(["全都有", "样式名", "斜的"].map(rPr).join(" ")).not.toMatch(
          / b="1"| i="1"| u="sng"|没找到/,
        );
        expect(rPr("后面")).toMatch(/ b="1".* i="1".* u="sng"/);
      },
      undefined,
      dir => {
        const deckFile = raw(dir, "deck.forge");
        deckFile.styles.em = "bold, italic, underline";
        writeFileSync(join(dir, "deck.forge"), JSON.stringify(deckFile));
        const page = raw(dir, SUMMARY);
        for (const lang of ["zh", "en"])
          page[lang].blocks.push(
            {
              id: "fx1",
              tbox: { runs: [{ text: "全都有", st: "bold, italic, underline" }, { text: "后面" }] },
              st: "bold, italic, underline",
              bbox: [380, 440, 200, 20],
            },
            {
              id: "fx2",
              tbox: { runs: [{ text: "样式名", st: "bold, italic, underline" }, { text: "收尾" }] },
              st: "@em",
              bbox: [380, 460, 200, 20],
            },
            {
              id: "fx3",
              tbox: { runs: [{ text: "斜的", st: "italic" }, { text: "正的" }] },
              bbox: [380, 480, 200, 20],
            },
          );
        writeFileSync(join(dir, SUMMARY), JSON.stringify(page));
      },
    ));

  test("回车加一段，⇧回车段里换行；列表里回车多一条", () =>
    withPage(async deck => {
      await run(`(() => {
        const u = T.start('summary', 'c2-body'); T.pick(u, '超出', 'start'); T.key(u, 'Enter');
        window.DECK.ed.commit();
        const v = T.start('summary', 'c3-body'); T.pick(v, '的平均', 'start'); T.key(v, 'Enter', true);
        window.DECK.ed.commit(); window.DECK.ed.save();
      })()`);
      await saved();
      expect(block(deck.dir, SUMMARY, "zh", "c2-body").tbox).toBe(
        "含装修、设备和前三个月租金。\n超出的店单独报批。",
      );
      expect(block(deck.dir, SUMMARY, "zh", "c3-body").tbox).toEqual({
        runs: [{ text: "按现有门店 2026 年\n的平均坪效估算。" }],
      });
      await run(
        `(() => { T.go('next', 'zh'); const u = T.start('next', 'steps'); T.pick(u, '开业后', 'start'); T.key(u, 'Enter'); T.type('再开一家'); window.DECK.ed.commit(); window.DECK.ed.save(); })()`,
      );
      await saved();
      const steps = block(deck.dir, "pages/05-next.forge", "zh", "steps").tbox;
      expect(steps).toHaveLength(4);
      expect(steps[2]).toEqual({ text: "三月上海第一家店开业，", list: "ol", space_after: 10 });
      expect(steps[3]).toEqual({ text: "再开一家开业后两周复盘", list: "ol", space_after: 10 });
    }));

  test("打字时加一条、删这一条、回车拆段、退格并段：⌘Z 一步步撤回，⇧⌘Z 重做，撤完没有没保存的改动", () =>
    withPage(async deck => {
      const before = readFileSync(join(deck.dir, NEXT), "utf8");
      const key = async (key: string, code: string, vk: number, modifiers = 0) => {
        await chrome.call(
          "Input.dispatchKeyEvent",
          {
            type: "keyDown",
            key,
            code,
            modifiers,
            windowsVirtualKeyCode: vk,
            commands: code === "KeyZ" ? [modifiers & 8 ? "redo" : "undo"] : undefined,
          },
          session,
        );
        await chrome.call(
          "Input.dispatchKeyEvent",
          { type: "keyUp", key, code, modifiers, windowsVirtualKeyCode: vk },
          session,
        );
      };
      const undo = () => key("z", "KeyZ", 90, 4);
      const redo = () => key("z", "KeyZ", 90, 12);
      const lines = () =>
        run(
          `[...T.unit('next', 'steps').querySelectorAll('.p')].map(p => p.textContent.replace(/^\\d+\\./, '')).join('|')`,
        ) as Promise<string>;
      const caret = (k: number, at: "start" | "end") =>
        run(
          `(() => { const p = T.unit('next', 'steps').querySelectorAll('.p')[${k}]; const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT); let n, last = null; while ((n = w.nextNode())) if (!n.parentElement.closest('.bu')) { last = n; if (${JSON.stringify(at)} === 'start') break; } const r = document.createRange(); r.setStart(last, ${JSON.stringify(at)} === 'start' ? 0 : last.data.length); r.collapse(true); getSelection().removeAllRanges(); getSelection().addRange(r); })()`,
        );
      await run(`T.start('next', 'steps')`);
      const start = await lines();
      await caret(1, "start");
      await chrome.call("Input.insertText", { text: "X" }, session);
      const typed = await lines();
      await ui.command("text-del-paragraph-button");
      const dropped = await lines();
      expect(dropped.split("|")).toHaveLength(2);
      await undo();
      expect(await lines()).toBe(typed);
      await undo();
      expect(await lines()).toBe(start);
      await redo();
      await redo();
      expect(await lines()).toBe(dropped);
      await undo();
      await undo();
      await caret(0, "end");
      await ui.command("text-add-paragraph-button");
      expect((await lines()).split("|")).toHaveLength(4);
      await undo();
      expect(await lines()).toBe(start);
      await caret(0, "end");
      await key("Enter", "Enter", 13);
      expect((await lines()).split("|")).toHaveLength(4);
      await undo();
      expect(await lines()).toBe(start);
      await caret(1, "start");
      await key("Backspace", "Backspace", 8);
      expect((await lines()).split("|")).toHaveLength(2);
      await undo();
      expect(await lines()).toBe(start);
      expect(await run(`!!window.DECK.ed.cur()`)).toBe(true);
      await run(`window.DECK.ed.commit()`);
      expect(await run(`window.DECK.unsaved()`)).toBe(0);
      expect(readFileSync(join(deck.dir, NEXT), "utf8")).toBe(before);
    }));

  test("选中的字全在链接里：U 不能点，点了、按 ⌘U 都不改字；选到链接外面的字 U 又能点", () =>
    withPage(
      async deck => {
        const before = readFileSync(join(deck.dir, SUMMARY), "utf8");
        const state = async () => {
          await Bun.sleep(50);
          const { on, off } = await ui.revealed("text-underline");
          return (off ? "不能点" : "能点") + (on ? "亮" : "");
        };
        await ui.reveal("text-underline");
        await run(`(() => { const u = T.start('summary', 'ln'); T.pick(u, '链接字'); })()`);
        expect(await state()).toBe("不能点");
        await ui.command("text-underline");
        await run(`T.key(T.unit('summary', 'ln'), 'u', false, true)`);
        await run(`T.pick(T.unit('summary', 'ln'), '开头')`);
        expect(await state()).toBe("能点");
        await run(`window.DECK.ed.commit()`);
        expect(await run(`window.DECK.unsaved()`)).toBe(0);
        expect(readFileSync(join(deck.dir, SUMMARY), "utf8")).toBe(before);
      },
      undefined,
      dir => {
        const page = raw(dir, SUMMARY);
        for (const lang of ["zh", "en"])
          page[lang].blocks.push({
            id: "ln",
            tbox: { runs: [{ text: "开头" }, { text: "链接字", href: "https://example.com" }] },
            bbox: [380, 440, 200, 20],
          });
        writeFileSync(join(dir, SUMMARY), JSON.stringify(page));
      },
    ));

  test("编辑视图里什么都没选时按回车、退格，页面不翻", () =>
    withPage(async () => {
      await run(`T.go('summary')`);
      for (const [key, vk] of [
        ["Enter", 13],
        ["Backspace", 8],
      ] as const) {
        for (const type of ["rawKeyDown", "keyUp"])
          await chrome.call(
            "Input.dispatchKeyEvent",
            { type, key, code: key, windowsVirtualKeyCode: vk },
            session,
          );
        expect([key, await run(`window.DECK.current().name`)]).toEqual([key, "summary"]);
      }
      expect(await ui.thumbCount()).toBe(5);
    }));

  test("编辑视图里点一段带链接的字：只选中这一块，不跳走；放映时点照常跳", () =>
    withPage(
      async () => {
        await run(`T.go('next')`);
        const press = async () => {
          await Bun.sleep(150);
          const [x, y] = await run(
            `(() => { const r = T.unit('next', 'contact').querySelector('a').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`,
          );
          for (const type of ["mousePressed", "mouseReleased"])
            await chrome.call(
              "Input.dispatchMouseEvent",
              { type, x, y, button: "left", clickCount: 1 },
              session,
            );
          await Bun.sleep(100);
        };
        await press();
        expect([await ui.picked(), await run(`window.DECK.current().name`)]).toEqual([
          "contact",
          "next",
        ]);
        await ui.setView("show");
        await press();
        expect(await run(`window.DECK.current().name`)).toBe("cover");
      },
      undefined,
      dir => {
        const page = readFileSync(join(dir, NEXT), "utf8");
        writeFileSync(join(dir, NEXT), page.replaceAll("mailto:expansion@example.com", "#1"));
      },
    ));

  test("输入法拼字拼到一半时按回车、Esc、退格，都不当命令：还在打字，字不变", () =>
    withPage(async () => {
      await run(`(() => { const u = T.start('next', 'steps'); T.pick(u, '三月', 'start'); })()`);
      const before = await run(`T.unit('next', 'steps').innerHTML`);
      for (const key of ["Enter", "Escape", "Backspace"]) {
        await run(
          `T.unit('next', 'steps').dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, isComposing: true, bubbles: true, cancelable: true }))`,
        );
        expect([
          key,
          await run(`!!window.DECK.ed.cur()`),
          await run(`T.unit('next', 'steps').innerHTML`),
        ]).toEqual([key, true, before]);
      }
    }));

  test("改表格一格；历史栏能看、能撤这一条", () =>
    withPage(async deck => {
      const file = "pages/03-stores.forge";
      await run(
        `(() => { T.go('stores', 'zh'); const u = T.start('stores', 'stores', '1,2'); T.all(u); T.type('2 月起'); window.DECK.ed.commit(); window.DECK.ed.save(); })()`,
      );
      await saved();
      expect(block(deck.dir, file, "zh", "stores").table[1].tr).toEqual([
        "上海",
        "4",
        "2 月起",
        "写字楼底商",
      ]);
      await run(
        `(() => { const u = T.start('stores', 'stores', '2,0'); T.all(u); T.type('深圳市'); window.DECK.ed.commit(); window.DECK.ed.save(); })()`,
      );
      await saved();
      await ui.openPanel("history");
      const rows = await until("历史栏", async () => {
        const texts = await ui.historyTexts();
        return texts.length >= 2 && texts;
      });
      expect(rows).toEqual(["「深圳」→「深圳市」", "「3 月起」→「2 月起」"]);
      await ui.command("history-undo-one", 1);
      await until("撤掉第一条", () =>
        Promise.resolve(block(deck.dir, file, "zh", "stores").table[1].tr[2] === "3 月起"),
      );
      expect(block(deck.dir, file, "zh", "stores").table[2].tr[0]).toBe("深圳市");
      await until("页面上跟着变", () =>
        run(`T.unit('stores', 'stores', '1,2').textContent === '3 月起'`),
      );
    }));

  test("全部替换：先看命中，再换，存了记成一批，整批撤掉", () =>
    withPage(async deck => {
      await ui.command("find-open");
      await until("查找替换", () => ui.findShown());
      await ui.fillFind("上海", "沪");
      const hits = await until("命中", () => ui.replaceAllLabel());
      expect(hits).toBe("换掉这 8 处");
      expect(block(deck.dir, "pages/03-stores.forge", "zh", "stores").table[1].tr[0]).toBe("上海");
      await ui.command("find-replace-all");
      await until("页面上换好", () =>
        run(`T.unit('stores', 'stores', '1,0').textContent === '沪'`),
      );
      expect(block(deck.dir, "pages/03-stores.forge", "zh", "stores").table[1].tr[0]).toBe("上海");
      await run(`window.DECK.ed.save()`);
      await saved();
      expect(block(deck.dir, "pages/03-stores.forge", "zh", "stores").table[1].tr[0]).toBe("沪");
      expect(block(deck.dir, "pages/03-stores.forge", "en", "stores").table[1].tr[0]).toBe(
        "Shanghai",
      );
      await ui.openPanel("history");
      expect(await until("记成一批", () => ui.historyBatch())).toBe("把「上海」换成「沪」，7 处");
      await ui.command("history-undo-batch");
      await until("整批撤掉", () =>
        Promise.resolve(
          block(deck.dir, "pages/03-stores.forge", "zh", "stores").table[1].tr[0] === "上海",
        ),
      );
      expect(block(deck.dir, SUMMARY, "zh", "c1-body").tbox).toBe(
        "华东 8 家，华南 4 家。上半年先开上海和深圳。",
      );
    }));

  test("放弃没保存的改动：页面回到文件里的样子，文件不动", () =>
    withPage(async deck => {
      const before = readFileSync(join(deck.dir, SUMMARY), "utf8");
      await run(
        `(() => { const u = T.start('summary', 'title'); T.all(u); T.type('不要了'); window.DECK.ed.commit(); })()`,
      );
      expect(await run(`window.DECK.unsaved()`)).toBe(1);
      await run(`window.DECK.ed.discard()`);
      await until("放弃完", () =>
        run(`T.unit('summary', 'title').textContent === '2027 年开 12 家店，重心放在华东'`),
      );
      expect(await run(`window.DECK.unsaved()`)).toBe(0);
      expect(readFileSync(join(deck.dir, SUMMARY), "utf8")).toBe(before);
    }));

  test("双击母版、图表不进去打字：母版说为什么，图表打开右边的属性", () =>
    withPage(async () => {
      await run(`T.dbl('summary', 'foot')`);
      expect(await ui.toast()).toBe("这是母版里的，按 M 到母版视图里改");
      await run(`T.dbl('sales', 'chart')`);
      expect([await ui.tabOn(), await ui.picked()]).toEqual(["属性", "chart"]);
      expect(await run(`!!window.DECK.ed.cur()`)).toBe(false);
    }));

  test("外面同时改了同一块：保存时说清楚，能选用文件里的", () =>
    withPage(async deck => {
      await run(
        `(() => { const u = T.start('summary', 'sub'); T.all(u); T.type('页面上改的'); window.DECK.ed.commit(); })()`,
      );
      const r = raw(deck.dir, SUMMARY);
      r.zh.blocks.find((b: { id: string }) => b.id === "sub").tbox = "AI 改的";
      writeFileSync(join(deck.dir, SUMMARY), JSON.stringify(r, null, 1));
      await run(`window.DECK.ed.save()`);
      const box = await until("冲突框", () => ui.clashText());
      expect(box).toContain("别处也改了同一块字");
      expect(box).toContain("文件里的AI 改的");
      await ui.command("clash-theirs");
      await until("用文件里的", () => run(`T.unit('summary', 'sub').textContent === 'AI 改的'`));
      expect(block(deck.dir, SUMMARY, "zh", "sub").tbox).toBe("AI 改的");
    }));

  test("编辑视图：左边缩略图一页一张、点了翻页；总览盖在编辑视图上面；放映和回来；该有的按钮都有", () =>
    withPage(async () => {
      expect(await ui.thumbCount()).toBe(5);
      await ui.pressThumb(2);
      await run(`document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))`);
      expect(await run(`window.DECK.current().name`)).toBe("stores");
      expect(await ui.currentThumbNumber()).toBe("3");
      expect(await ui.status()).toBe("第 3 页，共 5 页");
      await ui.command("show-bar-overview");
      expect(await ui.overviewCovers()).toEqual([true, true, false, false, false]);
      await ui.closeOverview();
      const commands = await ui.commands();
      for (const done of ["page-new-dialog", "page-duplicate", "page-hide"] as const)
        expect(commands).toContain(done);
      const beside = {
        stores: ["stores", ["table-row-add-typing", "table-row-del-typing", "align-menu"]],
        next: ["steps", ["text-add-paragraph-button", "fill-menu", "align-menu"]],
        cover: ["mark", ["image-replace-button", "align-menu"]],
      } as const;
      for (const [page, [id, ids]] of Object.entries(beside)) {
        await run(`T.go('${page}', 'zh')`);
        await ui.pickLayer(id);
        for (const done of ids) expect([done, await ui.reaches(done)]).toEqual([done, true]);
        await run(`window.DECK.shell.select(null)`);
      }
      expect(commands).toContain("find-open");
      await ui.setView("show");
      expect((await ui.editing()) || (await ui.railShown())).toBe(false);
      await ui.command("show-exit");
      expect(await ui.editing()).toBe(true);
    }));

  test("别的电脑打开：没有编辑条，双击不进去，能写批注", () =>
    withPage(async () => {
      expect((await ui.hasToolbar()) || (await ui.editing())).toBe(false);
      await run(`T.dbl('summary', 'title')`);
      expect(await run(`!!window.DECK.ed.cur()`)).toBe(false);
      expect(await ui.canComment()).toBe(true);
    }, "192.168.1.20"));
});
