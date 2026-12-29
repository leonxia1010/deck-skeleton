import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { formatForge } from "../../src/forge/format.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, copyDemo, hasChrome, REPO, tempDir, until } from "../harness.ts";
import { editing, midReload, Ui } from "./ui.ts";

const PAGE = "02-summary.forge",
  LAST = "05-next.forge";
const META = 4,
  SHIFT = 8;
type Block = Record<string, any>;

let chrome: Chrome, session: string;
const run = (js: string) => evaluate(chrome, session, js);
const ui = new Ui(run);
const settled = () => until("画完", () => run(`!window.DECK.ed.waiting() && !window.DECK.busy()`));
const go = (page: string) =>
  run(`window.DECK.show(window.DECK.list().findIndex(s => s.dataset.page === '${page}'))`);
const node = (id: string) => `window.DECK.current().el.querySelector('.b[data-id="${id}"]')`;
const pick = (...ids: string[]) => run(`window.DECK.shell.select([${ids.map(node)}])`);
const drawn = (id: string) =>
  run(`(${node(id)} || {}).textContent ?? null`) as Promise<string | null>;
const spot = (id: string) =>
  run(`(() => {
  const page = window.DECK.current().el.getBoundingClientRect(), k = page.width / 960, whole = ${node(id)}, inside = [...whole.querySelectorAll('.b')], all = (inside.length ? inside : [whole]).map(n => n.getBoundingClientRect());
  const left = Math.min(...all.map(r => r.left)), top = Math.min(...all.map(r => r.top)), right = Math.max(...all.map(r => r.right)), bottom = Math.max(...all.map(r => r.bottom));
  return [left - page.left, top - page.top, right - left, bottom - top].map(v => Math.round(v / k));
})()`) as Promise<number[]>;
const top = () =>
  run(
    `[...window.DECK.current().el.querySelectorAll(':scope > .b[data-id]:not([data-master])')].map(n => n.dataset.id)`,
  ) as Promise<string[]>;
const outlined = () =>
  run(
    `(() => { const p = window.DECK.current().el.getBoundingClientRect(), k = p.width / 960; return [...document.querySelectorAll('#sh-marks > i')].map(n => n.getBoundingClientRect()).map(r => [r.left - p.left, r.top - p.top, r.width, r.height].map(v => Math.round(v / k))); })()`,
  ) as Promise<number[][]>;
const fire = (kind: string) =>
  run(`(() => {
  if ('${kind}' !== 'paste') window.clip = new DataTransfer();
  const e = new ClipboardEvent('${kind}', { bubbles: true, cancelable: true, clipboardData: window.clip });
  (document.activeElement || document.body).dispatchEvent(e);
  return e.defaultPrevented;
})()`) as Promise<boolean>;
const paste = async () => {
  const took = await fire("paste");
  await settled();
  return took;
};
async function key(k: string, modifiers = 0): Promise<void> {
  for (const type of ["rawKeyDown", "keyUp"])
    await chrome.call(
      "Input.dispatchKeyEvent",
      {
        type,
        key: k,
        code: k.length === 1 ? `Key${k.toUpperCase()}` : k,
        windowsVirtualKeyCode: k === "Escape" ? 27 : k.toUpperCase().charCodeAt(0),
        modifiers,
      },
      session,
    );
  await settled();
}
async function hitFoot(): Promise<void> {
  const [x, y] = (await run(
    `(() => { const r = ${node("foot")}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`,
  )) as [number, number];
  for (const type of ["mousePressed", "mouseReleased"])
    await chrome.call(
      "Input.dispatchMouseEvent",
      { type, x, y, button: "left", clickCount: 1 },
      session,
    );
}
async function save(): Promise<void> {
  await run(`window.DECK.ed.save()`);
  await until("保存完", () => run(`!window.DECK.busy() && window.DECK.unsaved() === 0`));
}

const read = (dir: string, file: string) => readFileSync(join(dir, file), "utf8");
const source = (dir: string, file = PAGE) => read(dir, join("pages", file));
const blocks = (dir: string, file = PAGE, lang = "zh"): Block[] =>
  JSON.parse(source(dir, file))[lang].blocks;
const idsOf = (list: Block[]): string[] => list.flatMap(b => [b.id, ...idsOf(b.group ?? [])]);
const bare = ({ id: _, group, ...rest }: Block): Block =>
  group ? { ...rest, group: group.map(bare) } : rest;
const card = (words: string): Block => ({
  id: "card",
  group: [
    { id: "card-bg", rect: "", bbox: [600, 300, 200, 90], fill: "#bg2" },
    { id: "card-t", tbox: words, bbox: [610, 310, 180, 20], st: "@body" },
  ],
});

const SORTS: Block[] = [
  { line: "100,100->433.333,250", stroke: "#tx1", line_width: 2 },
  { line: "400,300->200,300", stroke: "#tx1", line_width: 6, line_ends: ["none", "triangle"] },
  { line: "0,0->300,0", bbox: [300, 400, 0, 0], stroke: "#tx1", line_width: 1 },
  { rect: "", bbox: [500, 60, 120, 40.567], fill: "#accent1", rotation: 30 },
  { chevron: "", bbox: [650, 60, 80, 40], fill: "#accent1", stroke: "#tx1", line_width: 8 },
  { path: "M 20 420 L 80 460 L 20 480 Z", fill: "#accent2" },
  {
    table: [
      ["一", "二"],
      ["三", "四"],
    ],
    bbox: [60, 400, 240, 60],
  },
  { image: "assets/logo.svg", bbox: [700, 420, 60, 60] },
  {
    tbox: "写不下的一长段字写不下的一长段字写不下的一长段字",
    bbox: [860, 400, 60, 12],
    st: "@body",
  },
  {
    group: [
      { rect: "", bbox: [10, 10, 50, 50], fill: "#accent2" },
      { tbox: "里面", bbox: [10, 10, 50, 20] },
    ],
    bbox: [800, 100, 60, 60],
    local_coord: true,
  },
];
function rewrite(dir: string, file: string, change: (raw: Record<string, any>) => void): void {
  const raw = JSON.parse(read(dir, file));
  change(raw);
  writeFileSync(join(dir, file), formatForge(raw));
}
function withCard(dir: string): void {
  rewrite(dir, `pages/${PAGE}`, raw => {
    raw.zh.blocks.push(card("卡片"));
    raw.en.blocks.push(card("Card"));
  });
}
async function visit(at: string): Promise<void> {
  await run(`window.oldPage = true`);
  await chrome.call("Page.navigate", { url: at }, session);
  await until("页面开好", () =>
    run(
      `!window.oldPage && !!window.DECK && !!window.DECK.ed && document.readyState === 'complete' && ${editing}`,
    ).catch(midReload),
  );
  await go("summary");
}
async function open(dir: string): Promise<{ at: string; stop: () => void }> {
  const service = new ForgeService(dir);
  await service.start();
  const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: req => service.handle(req, "127.0.0.1"),
    }),
    at = `http://127.0.0.1:${server.port}/`;
  await visit(at);
  return { at, stop: () => server.stop(true) };
}
async function withDeck(
  body: (dir: string) => Promise<void>,
  prep: (dir: string) => void = withCard,
): Promise<void> {
  const dir = tempDir("forge-clipboard-");
  copyDemo(dir);
  prep(dir);
  const { stop } = await open(dir);
  try {
    await body(dir);
  } finally {
    await run(`window.DECK.ed.discard()`);
    stop();
  }
}

describe.skipIf(!hasChrome())("forge 版复制和粘贴（真浏览器）", () => {
  const browser = process.env.CHROME;
  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-clipboard-chrome-"));
    session = await openPage(chrome);
    await chrome.call(
      "Emulation.setDeviceMetricsOverride",
      { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
      session,
    );
    process.env.CHROME = join(REPO, "tests", "fake-browser.ts");
  });
  afterAll(async () => {
    if (browser === undefined) delete process.env.CHROME;
    else process.env.CHROME = browser;
    await chrome?.close();
    cleanUp();
  });

  test("第 2 页的卡片粘到第 5 页：位置、样子和编号都一样，两种语言都有；只写第 5 页，撤销一个字节不差", () =>
    withDeck(async dir => {
      const [from, to, deck] = [source(dir), source(dir, LAST), read(dir, "deck.forge")];
      await pick("card");
      const was = await spot("card");
      expect(was).toEqual([600, 300, 200, 90]);
      expect(await fire("copy")).toBe(true);
      expect(await run(`window.clip.getData('text/plain')`)).toBe("卡片");
      await go("next");
      expect(await paste()).toBe(true);
      const id = await ui.picked();
      expect([await spot(id!), await drawn(id!)]).toEqual([was, "卡片"]);
      await save();
      const [zh, en] = ["zh", "en"].map(lang => blocks(dir, LAST, lang));
      expect([zh!.at(-1)!, en!.at(-1)!].map(bare)).toEqual([
        bare(card("卡片")),
        bare(card("Card")),
      ]);
      expect([id, idsOf([zh!.at(-1)!]), idsOf([en!.at(-1)!])]).toEqual([
        "card",
        ["card", "card-bg", "card-t"],
        ["card", "card-bg", "card-t"],
      ]);
      expect([source(dir), read(dir, "deck.forge")]).toEqual([from, deck]);
      await ui.command("history-open");
      await until("历史列出来", () => ui.historyHas("粘贴 1 样"));
      await ui.command("history-undo-one", "粘贴 1 样");
      await until("撤完", async () => (await ui.toast()) === "撤掉了 1 处");
      expect(source(dir, LAST)).toBe(to);
    }));

  test("在原来那页连粘两次：各往右下挪一步，三份都不叠着；⌘Z 一下撤一份", () =>
    withDeck(async dir => {
      await pick("card");
      await fire("copy");
      await fire("paste");
      await paste();
      await save();
      const at = blocks(dir)
        .filter(b => b.group)
        .map(b => b.group[0].bbox);
      expect(at).toEqual([
        [600, 300, 200, 90],
        [612, 312, 200, 90],
        [624, 324, 200, 90],
      ]);
      await pick("card");
      await key("d", META);
      const id = await ui.picked();
      expect((await spot(id!)).slice(0, 2)).toEqual([636, 336]);
      await key("z", META);
      expect([await drawn(id!), await run(`window.DECK.unsaved()`)]).toEqual([null, 0]);
    }));

  test("各种块都原样过去：线、箭头、弧、转过的、表格、图，位置和写法一个字不改", () =>
    withDeck(
      async dir => {
        const was = blocks(dir).map(bare);
        await run(
          `window.DECK.shell.select([...window.DECK.current().el.querySelectorAll(':scope > .b[data-id]:not([data-master])')])`,
        );
        await fire("copy");
        await go("next");
        await paste();
        await save();
        expect(blocks(dir, LAST).slice(-was.length).map(bare)).toEqual(was);
        expect(blocks(dir, LAST, "en").slice(-was.length).map(bare)).toEqual(
          blocks(dir, PAGE, "en").map(bare),
        );
      },
      dir => {
        withCard(dir);
        rewrite(dir, `pages/${PAGE}`, raw =>
          ["zh", "en"].forEach(lang =>
            raw[lang].blocks.push(...SORTS.map((b, k) => ({ id: `sort-${k}`, ...b }))),
          ),
        );
      },
    ));

  test("⌘D 再来一份：几块一起，彼此的位置不变，选中的换成新的；剪贴板里的不变", () =>
    withDeck(async dir => {
      await pick("title");
      await fire("copy");
      const held = await run(`window.clip.getData('text/plain')`);
      await pick("c1", "card");
      const was = [await spot("c1"), await spot("card")];
      await key("d", META);
      const made = (await top()).slice(-2);
      expect([await spot(made[0]!), await spot(made[1]!)]).toEqual(
        was.map(([x, y, w, h]) => [x! + 12, y! + 12, w!, h!]),
      );
      expect(await outlined()).toEqual([await spot(made[0]!), await spot(made[1]!)]);
      expect([
        await run(`window.clip.getData('text/plain')`),
        await run(`window.DECK.unsaved()`),
      ]).toEqual([held, 1]);
      await key("z", META);
      await key("z", META | SHIFT);
      expect([(await top()).slice(-2), (await outlined()).length]).toEqual([made, 2]);
      await save();
      expect(
        blocks(dir)
          .slice(-2)
          .map(b => b.id),
      ).toEqual(made);
    }));

  test("还没保存的改动一起带走", () =>
    withDeck(async dir => {
      await pick("card");
      await key("d", META);
      const id = await ui.picked();
      await run(`window.DECK.shell.select(${node(id!)})`);
      await fire("copy");
      await go("next");
      await paste();
      await save();
      expect(blocks(dir, LAST).at(-1)!.group[0].bbox).toEqual([612, 312, 200, 90]);
    }));

  test("页面上母版的东西也能复制，粘出来是页面上普通的一块", () =>
    withDeck(async dir => {
      const deck = read(dir, "deck.forge"),
        feet = ["zh", "en"].map(lang =>
          JSON.parse(deck).master[lang].find((b: Block) => b.id === "foot"),
        );
      await hitFoot();
      expect(await fire("copy")).toBe(true);
      await go("cover");
      await paste();
      await save();
      const made = ["zh", "en"].map(lang => blocks(dir, "01-cover.forge", lang).at(-1)!);
      expect(made.map(bare)).toEqual(feet.map(bare));
      expect([made[0]!.id === "foot", read(dir, "deck.forge")]).toEqual([false, deck]);
    }));

  test("在母版视图里粘，加到母版上", () =>
    withDeck(async dir => {
      await pick("card");
      await fire("copy");
      await key("m");
      expect(await ui.inMaster()).toBe(true);
      await paste();
      await save();
      const { master } = JSON.parse(read(dir, "deck.forge"));
      expect([master.zh.at(-1), master.en.at(-1)].map(bare)).toEqual([
        bare(card("卡片")),
        bare(card("Card")),
      ]);
      await key("m");
    }));

  test("组里挑出一块来复制：粘出来是单独一块，位置一样；组只给一部分人看，它也一样", () =>
    withDeck(
      async dir => {
        await pick("card-t");
        const was = await spot("card-t");
        await fire("copy");
        await go("next");
        await paste();
        const id = await ui.picked();
        expect(await spot(id!)).toEqual(was);
        await save();
        expect(bare(blocks(dir, LAST).at(-1)!)).toEqual({
          ...bare(card("卡片").group[1]),
          for: ["internal"],
        });
      },
      dir => {
        withCard(dir);
        rewrite(dir, `pages/${PAGE}`, raw =>
          ["zh", "en"].forEach(lang => (raw[lang].blocks.at(-1).for = ["internal"])),
        );
      },
    ));

  test("剪切再粘到别的页：原来那页没了，新的页上有；撤两下，一样一样回来，两份文件一个字节不差", () =>
    withDeck(async dir => {
      const [from, to] = [source(dir), source(dir, LAST)];
      await pick("card");
      expect(await fire("cut")).toBe(true);
      await settled();
      expect([await drawn("card"), await ui.toast()]).toEqual([null, "删掉了 1 样，⌘Z 能撤销"]);
      await go("next");
      await paste();
      expect(await run(`window.DECK.unsaved()`)).toBe(2);
      await key("z", META);
      expect(await run(`window.DECK.unsaved()`)).toBe(1);
      await key("z", META | SHIFT);
      await save();
      expect([bare(blocks(dir, LAST).at(-1)!), blocks(dir).some(b => b.id === "card")]).toEqual([
        bare(card("卡片")),
        false,
      ]);
      await ui.command("history-open");
      for (const what of ["粘贴 1 样", "删一样"]) {
        await until("历史列出来", () => ui.historyHas(what));
        await ui.command("history-undo-one", what);
        await until("写回去", async () =>
          what === "删一样" ? source(dir) === from : source(dir, LAST) === to,
        );
      }
    }));

  test("剪切之后粘回同一页，还在原来的位置", () =>
    withDeck(async dir => {
      await pick("card");
      await fire("cut");
      await settled();
      await paste();
      await save();
      expect(
        blocks(dir)
          .filter(b => b.group)
          .map(bare),
      ).toEqual([bare(card("卡片"))]);
    }));

  test("页面上的母版不能在这里剪，说清楚，剪贴板和母版都不动", () =>
    withDeck(async () => {
      await hitFoot();
      expect([
        await fire("cut"),
        await run(`window.clip.types.length`),
        await run(`window.DECK.unsaved()`),
      ]).toEqual([false, 0, 0]);
      expect(await ui.toast()).toContain("母版");
    }));

  test("剪贴板里是一张图：加一个图片块，图存进 assets/；剪贴板里也有字时先用图", () =>
    withDeck(async dir => {
      await run(`(() => {
        window.clip = new DataTransfer();
        window.clip.items.add(new File(['<svg xmlns="http://www.w3.org/2000/svg" width="90" height="60"></svg>'], '截图.svg', { type: 'image/svg+xml' }));
        window.clip.setData('text/plain', '旁边的字');
      })()`);
      expect(await fire("paste")).toBe(true);
      await until("图加进来", async () => (await ui.picked()) !== null);
      await settled();
      const id = (await ui.picked())!;
      await save();
      for (const lang of ["zh", "en"])
        expect(blocks(dir, PAGE, lang).at(-1)).toEqual({
          id,
          image: "assets/截图.svg",
          bbox: [330, 170, 300, 200],
        });
      expect(read(dir, "assets/截图.svg")).toContain('width="90"');
    }));

  test("剪贴板里只有字：加一个文字框，字多就长到装得下，换行留着；一条改动", () =>
    withDeck(async dir => {
      const words = `第一行\n${"很长的一段字".repeat(20)}`;
      const put = (text: string) =>
        run(
          `window.clip = new DataTransfer(); window.clip.setData('text/plain', ${JSON.stringify(text)})`,
        );
      await put(words + "\r\n");
      expect(await paste()).toBe(true);
      const id = (await ui.picked())!;
      expect(
        await run(
          `(() => { const t = ${node(id)}.querySelector('.tb'); return t.scrollHeight <= t.offsetHeight + 1; })()`,
        ),
      ).toBe(true);
      expect(await run(`window.DECK.unsaved()`)).toBe(1);
      await save();
      const [zh, en] = ["zh", "en"].map(lang => blocks(dir, PAGE, lang).at(-1)!);
      expect([zh!.tbox, en!]).toEqual([words, zh!]);
      const [x, y, w, h] = zh!.bbox;
      expect([x, w, h > 60, Math.abs(y + h / 2 - 270) < 1]).toEqual([330, 300, true, true]);
      await put("短的");
      await paste();
      await save();
      expect(blocks(dir).at(-1)).toMatchObject({ tbox: "短的", bbox: [330, 255, 300, 30] });
      await put("  \n");
      const had = blocks(dir).length;
      expect([await fire("paste"), await run(`window.DECK.unsaved()`), blocks(dir).length]).toEqual(
        [false, 0, had],
      );
    }));

  test("引的图在稿子里找不到：不粘，说清为什么，页面不动", () =>
    withDeck(async () => {
      await pick("card");
      await fire("copy");
      const were = await top();
      await run(`(() => {
        const held = JSON.parse(window.clip.getData('application/x-deck-forge'));
        for (const list of Object.values(held.blocks)) list[0] = { id: 'gone', image: 'assets/gone.png', bbox: [600, 300, 200, 90] };
        window.clip.setData('application/x-deck-forge', JSON.stringify(held));
      })()`);
      await paste();
      expect([await ui.toast(), await top(), await run(`window.DECK.unsaved()`)]).toEqual([
        expect.stringContaining("assets/gone.png"),
        were,
        0,
      ]);
    }));

  test("原件不能复制，说清楚，剪贴板不动", () =>
    withDeck(async () => {
      await run(`${node("card")}.dataset.kind = 'keep'`);
      await pick("card");
      expect([await fire("copy"), await ui.toast()]).toEqual([
        false,
        expect.stringContaining("原件"),
      ]);
      await key("d", META);
      expect(await run(`window.DECK.unsaved()`)).toBe(0);
    }));

  test("⌘C、⌘X、⌘V 按下去不拦，留给浏览器发复制、剪切和粘贴；⌘D 拦下，不去收藏网页", () =>
    withDeck(async () => {
      await pick("card");
      const kept = (k: string) =>
        run(
          `document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '${k}', metaKey: true, bubbles: true, cancelable: true }))`,
        );
      expect([await kept("c"), await kept("x"), await kept("v"), await kept("d")]).toEqual([
        true,
        true,
        true,
        false,
      ]);
      await settled();
    }));

  test("正在打字、在面板的格子里、在页面外标着字时，复制、剪切和粘贴归浏览器管，块不动", () =>
    withDeck(async () => {
      const [x, y] = (await run(
        `(() => { const r = ${node("title")}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`,
      )) as [number, number];
      await pick("card");
      await fire("copy");
      const held = await run(`window.clip.getData('application/x-deck-forge')`);
      for (const clickCount of [1, 2])
        for (const type of ["mousePressed", "mouseReleased"])
          await chrome.call(
            "Input.dispatchMouseEvent",
            { type, x, y, button: "left", clickCount },
            session,
          );
      const were = await top();
      await until("进到字里", () => run(`!!document.querySelector('.ed-cur')`));
      for (const kind of ["copy", "cut"])
        expect([await fire(kind), await run(`window.clip.types.length`)]).toEqual([false, 0]);
      await run(
        `window.clip.setData('application/x-deck-forge', ${JSON.stringify(held)}); window.clip.setData('text/plain', '贴的字')`,
      );
      await fire("paste");
      expect(
        await run(
          `[!!document.querySelector('.ed-cur'), document.querySelector('.ed-cur').textContent.includes('贴的字')]`,
        ),
      ).toEqual([true, true]);
      await key("Escape");
      expect(await top()).toEqual(were);
      await pick("card");
      await ui.openPanel("format");
      await run(`document.querySelector('#rv input').focus()`);
      expect([await fire("copy"), await fire("cut"), await fire("paste")]).toEqual([
        false,
        false,
        false,
      ]);
      await run(
        `document.activeElement.blur(); getSelection().selectAllChildren(document.querySelector('#rv'))`,
      );
      expect([await run(`getSelection().isCollapsed`), await fire("copy")]).toEqual([false, false]);
    }));

  test("粘到另一份稿子：图和网页跟过去，名字撞了就另存；颜色和同名样式用那边的，那边没有的样式写开；页面小就整组挪回页面里；两份稿子互不影响", async () => {
    const [here, there] = [tempDir("forge-clipboard-from-"), tempDir("forge-clipboard-to-")];
    [here, there].forEach(copyDemo);
    const file = (dir: string, path: string, words: string) => {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), words);
    };
    const picture = (w: number) =>
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="60"></svg>`;
    file(here, "assets/pic.svg", picture(90));
    file(there, "assets/pic.svg", picture(10));
    file(
      here,
      "assets/web/live.html",
      `<!doctype html><p>活的</p><script src="js/run.js"></script>`,
    );
    file(here, "assets/web/js/run.js", "document.body.dataset.ran = 1");
    rewrite(here, "deck.forge", raw => (raw.styles.shout = "40pt, bold, #accent2"));
    rewrite(there, "deck.forge", raw => Object.assign(raw, { width: 720, height: 405 }));
    rewrite(here, `pages/${PAGE}`, raw =>
      ["zh", "en"].forEach(lang =>
        raw[lang].blocks.push({
          id: "kit",
          group: [
            { id: "kit-pic", image: "assets/pic.svg", bbox: [700, 400, 90, 60] },
            { id: "kit-web", html: "assets/web/live.html", bbox: [800, 400, 100, 60] },
            { id: "kit-a", tbox: "喊", bbox: [700, 470, 100, 20], st: "@shout, 20pt" },
            { id: "kit-b", tbox: "说", bbox: [800, 470, 100, 20], st: "@body" },
          ],
        }),
      ),
    );
    const from = await open(here),
      was = source(here);
    try {
      await pick("kit");
      expect(await fire("copy")).toBe(true);
      const held = (await run(`window.clip.getData('application/x-deck-forge')`)) as string;
      const to = await open(there),
        hold = () =>
          run(
            `window.clip = new DataTransfer(); window.clip.setData('application/x-deck-forge', ${JSON.stringify(held)})`,
          );
      try {
        await go("next");
        await hold();
        expect(await fire("paste")).toBe(true);
        await until("粘进来", async () => (await ui.picked()) !== null);
        await settled();
        const first = (await ui.picked())!;
        await fire("paste");
        await until("又粘一份", async () => (await ui.picked()) !== first);
        await settled();
        expect(await run(`window.DECK.web['assets/web/live.html'].includes('活的')`)).toBe(true);
        await run(`window.oldPage = true; window.DECK.ed.save()`);
        await until("存完", () => run(`window.DECK.unsaved() === 0 && !window.DECK.busy()`));
        await Bun.sleep(2500);
        expect([await run(`window.oldPage`), await ui.shownToast()]).toEqual([
          true,
          expect.stringContaining("assets/来源.md"),
        ]);
        const [one, two] = blocks(there, LAST).slice(-2);
        expect(bare(one!)).toEqual({
          group: [
            { image: "assets/pic-2.svg", bbox: [520, 315, 90, 60] },
            { html: "assets/web/live.html", bbox: [620, 315, 100, 60] },
            { tbox: "喊", bbox: [520, 385, 100, 20], st: "40pt, bold, #accent2, 20pt" },
            { tbox: "说", bbox: [620, 385, 100, 20], st: "@body" },
          ],
        });
        expect(two!.group[0].bbox).toEqual([532, 327, 90, 60]);
        expect(bare(blocks(there, LAST, "en").at(-1)!)).toEqual(bare(two!));
        expect([
          read(there, "assets/pic.svg"),
          read(there, "assets/pic-2.svg"),
          read(there, "assets/web/js/run.js"),
        ]).toEqual([picture(10), picture(90), "document.body.dataset.ran = 1"]);
        expect([existsSync(join(there, "assets/pic-3.svg")), source(here)]).toEqual([false, was]);
        from.stop();
        await hold();
        await fire("paste");
        await until("说清楚", async () => (await ui.toast()).includes("本地服务没开着"));
        expect(await run(`window.DECK.unsaved()`)).toBe(0);
      } finally {
        await run(`window.DECK.ed.discard()`);
        to.stop();
      }
    } finally {
      from.stop();
    }
  });
});
